use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

use regex::Regex;
use serde_json::Value;

use crate::actions::apply_daylog_action;
use crate::markdown::format_range_markdown;
use crate::model::{DaylogError, DaylogPayload, DaylogStore};
use crate::utils::{create_empty_store, sanitize_imported_store};

#[derive(Debug, Clone)]
pub struct DataPaths {
    pub data_dir: PathBuf,
    pub storage_path: PathBuf,
    pub markdown_dir: PathBuf,
}

pub fn reject_icloud_path(path: &Path) -> Result<(), DaylogError> {
    let raw = path.to_string_lossy();
    let lower = raw.to_ascii_lowercase();
    if lower.contains("/library/mobile documents/") || lower.contains("com~apple~clouddocs") {
        return Err(DaylogError::Validation("禁止将数据目录配置到 iCloud 路径".to_string()));
    }

    // Also inspect canonical path of the nearest existing ancestor to catch symlinks pointing into iCloud.
    let mut probe = Some(path);
    while let Some(curr) = probe {
        if let Ok(canon) = fs::canonicalize(curr) {
            let canon_lower = canon.to_string_lossy().to_ascii_lowercase();
            if canon_lower.contains("/library/mobile documents/")
                || canon_lower.contains("com~apple~clouddocs")
            {
                return Err(DaylogError::Validation(
                    "禁止将数据目录配置到 iCloud 路径".to_string(),
                ));
            }
            break;
        }
        probe = curr.parent();
    }

    Ok(())
}

pub fn reject_symlink(path: &Path) -> Result<Option<fs::Metadata>, DaylogError> {
    match fs::symlink_metadata(path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(DaylogError::Validation(
                    "数据文件或目录不能使用符号链接".to_string(),
                ));
            }
            Ok(Some(meta))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(DaylogError::Io(format!("检查文件状态失败：{err}"))),
    }
}

pub fn resolve_data_paths(data_dir: &Path) -> Result<DataPaths, DaylogError> {
    let abs = if data_dir.is_absolute() {
        data_dir.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|e| DaylogError::Io(format!("无法获取当前目录：{e}")))?
            .join(data_dir)
    };
    reject_icloud_path(&abs)?;
    Ok(DataPaths {
        storage_path: abs.join("daylog.json"),
        markdown_dir: abs.join("markdown"),
        data_dir: abs,
    })
}

pub fn atomic_write_bytes(file_path: &Path, content: &[u8]) -> Result<(), DaylogError> {
    let dir = file_path
        .parent()
        .ok_or_else(|| DaylogError::Io("目标文件路径无效".to_string()))?;
    fs::create_dir_all(dir).map_err(|e| DaylogError::Io(format!("创建目录失败：{e}")))?;

    let mut rand_bytes = [0u8; 4];
    let _ = getrandom::getrandom(&mut rand_bytes);
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let file_name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("daylog");
    let temp_name = format!(
        "{file_name}.tmp.{}.{ts}.{:02x}{:02x}{:02x}{:02x}",
        std::process::id(),
        rand_bytes[0],
        rand_bytes[1],
        rand_bytes[2],
        rand_bytes[3]
    );
    let temp_path = dir.join(temp_name);

    let write_res = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)?;
        file.write_all(content)?;
        file.sync_all()?;
        fs::rename(&temp_path, file_path)?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp_path);
        return Err(DaylogError::Io(format!("写入文件失败：{err}")));
    }

    Ok(())
}

fn backup_before_import(storage_path: &Path) -> Result<bool, DaylogError> {
    if reject_symlink(storage_path)?.is_none() {
        return Ok(false);
    }
    let original = fs::read(storage_path)
        .map_err(|e| DaylogError::Io(format!("读取待备份的原数据失败：{e}")))?;
    let backups_dir = storage_path
        .parent()
        .ok_or_else(|| DaylogError::Io("数据目录无效".to_string()))?
        .join("backups");
    reject_symlink(&backups_dir)?;

    let mut ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let target = loop {
        let candidate = backups_dir.join(format!("daylog-pre-import-{ts}.json"));
        ts += 1;
        if reject_symlink(&candidate)?.is_none() {
            break candidate;
        }
    };
    atomic_write_bytes(&target, &original)?;
    Ok(true)
}

fn is_monthly_mirror_filename(name: &str) -> bool {
    static MONTH_FILE_RE: OnceLock<Regex> = OnceLock::new();
    let re = MONTH_FILE_RE
        .get_or_init(|| Regex::new(r"^\d{4}-(0[1-9]|1[0-2])\.md$").expect("valid month regex"));
    re.is_match(name)
}

fn is_valid_month_key(month: &str) -> bool {
    static MONTH_KEY_RE: OnceLock<Regex> = OnceLock::new();
    let re = MONTH_KEY_RE.get_or_init(|| Regex::new(r"^\d{4}-\d{2}$").expect("valid regex"));
    re.is_match(month)
}

fn sync_markdown_mirrors(
    store: &DaylogStore,
    markdown_dir: &Path,
    touched_months: Option<&HashSet<String>>,
) -> Result<(), DaylogError> {
    if !store.settings.auto_mirror_markdown {
        return Ok(());
    }

    let mut months: BTreeSet<String> = touched_months
        .map(|set| set.iter().cloned().collect())
        .unwrap_or_default();
    let mut dates_by_month: BTreeMap<String, BTreeSet<String>> = BTreeMap::new();

    for entry in &store.entries {
        let month: String = entry.date.chars().take(7).collect();
        dates_by_month
            .entry(month.clone())
            .or_default()
            .insert(entry.date.clone());
        if touched_months.is_none() {
            months.insert(month);
        }
    }

    for (date_key, meta) in &store.days {
        if meta.reflection.trim().is_empty() {
            continue;
        }
        let month: String = date_key.chars().take(7).collect();
        dates_by_month
            .entry(month.clone())
            .or_default()
            .insert(date_key.clone());
        if touched_months.is_none() {
            months.insert(month);
        }
    }

    for workout in &store.workouts {
        let month: String = workout.date.chars().take(7).collect();
        dates_by_month
            .entry(month.clone())
            .or_default()
            .insert(workout.date.clone());
        if touched_months.is_none() {
            months.insert(month);
        }
    }

    reject_symlink(markdown_dir)?;
    fs::create_dir_all(markdown_dir)
        .map_err(|e| DaylogError::Io(format!("创建 Markdown 目录失败：{e}")))?;

    if touched_months.is_none() {
        let entries = fs::read_dir(markdown_dir)
            .map_err(|e| DaylogError::Io(format!("读取 Markdown 目录失败：{e}")))?;
        for entry in entries {
            let entry =
                entry.map_err(|e| DaylogError::Io(format!("遍历 Markdown 目录失败：{e}")))?;
            let ft = entry
                .file_type()
                .map_err(|e| DaylogError::Io(format!("读取文件类型失败：{e}")))?;
            if ft.is_file() {
                if let Some(name) = entry.file_name().to_str() {
                    if is_monthly_mirror_filename(name) {
                        months.insert(name[0..7].to_string());
                    }
                }
            }
        }
    }

    for month in months {
        if !is_valid_month_key(&month) {
            continue;
        }
        let file_path = markdown_dir.join(format!("{month}.md"));
        match dates_by_month.get(&month) {
            None => {
                if file_path.exists() {
                    fs::remove_file(&file_path)
                        .map_err(|e| DaylogError::Io(format!("清理空月份镜像失败：{e}")))?;
                }
            }
            Some(date_set) if date_set.is_empty() => {
                if file_path.exists() {
                    fs::remove_file(&file_path)
                        .map_err(|e| DaylogError::Io(format!("清理空月份镜像失败：{e}")))?;
                }
            }
            Some(date_set) => {
                let sorted_dates: Vec<String> = date_set.iter().rev().cloned().collect();
                let heading = format!("{month} 工作手账");
                let md = format_range_markdown(&sorted_dates, store, Some(&heading));
                atomic_write_bytes(&file_path, format!("{md}\n").as_bytes())?;
            }
        }
    }

    Ok(())
}

pub fn read_store(
    data_dir: &Path,
    default_data_dir: &Path,
    is_custom_data_dir: bool,
) -> Result<DaylogPayload, DaylogError> {
    let paths = resolve_data_paths(data_dir)?;
    reject_symlink(&paths.data_dir)?;
    reject_symlink(&paths.storage_path)?;

    let store = match fs::read_to_string(&paths.storage_path) {
        Ok(raw) => {
            let parsed_json: Value = serde_json::from_str(&raw)
                .map_err(|e| DaylogError::Io(format!("解析 daylog.json 失败：{e}")))?;
            sanitize_imported_store(&parsed_json)?
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => create_empty_store(None),
        Err(err) => return Err(DaylogError::Io(format!("读取本地数据失败：{err}"))),
    };

    Ok(DaylogPayload {
        store,
        data_dir: paths.data_dir.to_string_lossy().to_string(),
        default_data_dir: default_data_dir.to_string_lossy().to_string(),
        is_custom_data_dir,
        storage_path: paths.storage_path.to_string_lossy().to_string(),
        markdown_dir: paths.markdown_dir.to_string_lossy().to_string(),
        backup_created: None,
        warning: None,
    })
}

pub fn mutate_store(
    action: &Value,
    data_dir: &Path,
    default_data_dir: &Path,
    is_custom_data_dir: bool,
) -> Result<DaylogPayload, DaylogError> {
    let current_payload = read_store(data_dir, default_data_dir, is_custom_data_dir)?;
    let paths = resolve_data_paths(data_dir)?;

    let outcome = apply_daylog_action(&current_payload.store, action)?;
    let backup_created = if outcome.is_import {
        Some(backup_before_import(&paths.storage_path)?)
    } else {
        None
    };

    let serialized = serde_json::to_string_pretty(&outcome.next)
        .map_err(|e| DaylogError::Io(format!("序列化数据失败：{e}")))?;
    atomic_write_bytes(&paths.storage_path, format!("{serialized}\n").as_bytes())?;

    let mut warning = None;
    if outcome.sync_all_months || !outcome.touched_months.is_empty() {
        let sync_res = sync_markdown_mirrors(
            &outcome.next,
            &paths.markdown_dir,
            if outcome.sync_all_months {
                None
            } else {
                Some(&outcome.touched_months)
            },
        );
        if sync_res.is_err() {
            warning = Some(
                "数据已保存，但 Markdown 镜像未同步。请检查镜像目录后重新开启同步，无需重复提交。"
                    .to_string(),
            );
        }
    }

    Ok(DaylogPayload {
        store: outcome.next,
        data_dir: paths.data_dir.to_string_lossy().to_string(),
        default_data_dir: default_data_dir.to_string_lossy().to_string(),
        is_custom_data_dir,
        storage_path: paths.storage_path.to_string_lossy().to_string(),
        markdown_dir: paths.markdown_dir.to_string_lossy().to_string(),
        backup_created,
        warning,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::markdown::{build_export_content, format_day_markdown};
    use crate::model::TodoRecurrence;
    use crate::utils::{extract_tags, validate_and_parse_backup_store};
    use serde_json::json;
    use tempfile::TempDir;

    fn run_mutate(action: Value, dir: &Path) -> Result<DaylogPayload, DaylogError> {
        mutate_store(&action, dir, dir, false)
    }

    fn run_read(dir: &Path) -> Result<DaylogPayload, DaylogError> {
        read_store(dir, dir, false)
    }

    #[test]
    fn extract_tags_handles_unicode_and_ignores_urls() {
        let tags = extract_tags(
            "推进 #Release 发布清单与 #周报整理 参考 https://example.com/a#hash 和 #design-system",
        );
        assert_eq!(tags, vec!["Release", "周报整理", "design-system"]);
    }

    #[test]
    fn storage_persists_atomically_mirrors_markdown_and_tracks_continuations() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();

        let initial = run_read(dir).unwrap();
        assert_eq!(initial.store.entries.len(), 0);
        assert_eq!(initial.store.todos.len(), 0);

        let added_todo = run_mutate(
            json!({ "type": "addTodo", "texts": ["完善 #Release 发布说明"] }),
            dir,
        )
        .unwrap();
        let todo_id = added_todo.store.todos[0].id.clone();
        assert!(!added_todo.store.todos[0].done);

        let logged = run_mutate(
            json!({
                "type": "logTodoToPeriod",
                "todoId": todo_id,
                "date": "2026-12-09",
                "period": "afternoon",
                "markDone": false
            }),
            dir,
        )
        .unwrap();
        assert!(!logged.store.todos[0].done);
        assert_eq!(logged.store.todos[0].logged_count, 1);
        assert_eq!(logged.store.entries.len(), 1);
        let entry_id = logged.store.entries[0].id.clone();

        let continued = run_mutate(
            json!({
                "type": "continueEntry",
                "id": entry_id,
                "targetDate": "2026-12-09",
                "targetPeriod": "evening"
            }),
            dir,
        )
        .unwrap();
        assert_eq!(continued.store.entries.len(), 2);
        assert_eq!(continued.store.entries[1].continuation_count, Some(2));
        assert_eq!(continued.store.entries[1].tags, vec!["Release"]);

        run_mutate(
            json!({
                "type": "setReflection",
                "date": "2026-12-09",
                "reflection": "今天节奏稳定，主线推进顺利。"
            }),
            dir,
        )
        .unwrap();

        let md_path = dir.join("markdown").join("2026-12.md");
        let md_content = fs::read_to_string(&md_path).unwrap();
        assert!(md_content.contains("## 2026-12-09（周三）"));
        assert!(md_content.contains("### 早上\n—"));
        assert!(md_content.contains("1. 完善 #Release 发布说明（延续第 2 次）"));
        assert!(md_content.contains("> 今日一句：今天节奏稳定，主线推进顺利。"));

        let day_md = format_day_markdown("2026-12-09", &continued.store.entries, "今天节奏稳定", None);
        assert!(day_md.contains("### 下午\n1. 完善 #Release 发布说明"));
    }

    #[test]
    fn reject_icloud_and_sanitize_bad_input() {
        let icloud = Path::new("/tmp/Library/Mobile Documents/com~apple~CloudDocs/daylog");
        let err = resolve_data_paths(icloud).unwrap_err();
        assert!(err.to_string().contains("iCloud"));

        let sanitized = sanitize_imported_store(&json!({
            "entries": [
                { "id": "ok", "date": "2026-12-09", "period": "evening", "text": "整理 #daylog" },
                { "id": "bad", "date": "invalid", "period": "evening", "text": "坏日期" }
            ],
            "todos": [{ "id": "t1", "text": "提交版本", "done": true }]
        }))
        .unwrap();
        assert_eq!(sanitized.entries.len(), 1);
        assert_eq!(sanitized.todos.len(), 1);
        assert!(sanitize_imported_store(&json!("not-an-object")).is_err());
    }

    #[test]
    fn invalid_imports_and_actions_leave_original_untouched() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seeded = run_mutate(
            json!({
                "type": "addEntries",
                "date": "2026-12-09",
                "period": "morning",
                "texts": ["保留原始记录"]
            }),
            dir,
        )
        .unwrap();
        let original = fs::read(&seeded.storage_path).unwrap();
        let entry = serde_json::to_value(&seeded.store.entries[0]).unwrap();
        let empty = json!({ "schemaVersion": 1, "entries": [], "todos": [], "days": {} });

        let invalid_backups = vec![
            json!({}),
            json!({ "name": "demo" }),
            json!({ "schemaVersion": 99 }),
            json!({ "schemaVersion": 99, "entries": [], "todos": [], "days": {} }),
            json!({ "schemaVersion": 1, "entries": {}, "todos": [], "days": {} }),
            json!({ "schemaVersion": 1, "entries": [], "todos": null, "days": {} }),
            json!({ "schemaVersion": 1, "entries": [], "todos": [], "days": {}, "settings": [] }),
            json!({ "schemaVersion": 1, "entries": [], "todos": [], "days": [] }),
            json!({ "schemaVersion": 1, "entries": [], "todos": [], "days": { "2026-12-09": { "reflection": 1 } } }),
            json!({ "schemaVersion": 1, "entries": [], "todos": [{ "id": "t", "text": "待办", "done": "false" }], "days": {} }),
            json!({ "schemaVersion": 1, "entries": [entry.clone(), null], "todos": [], "days": {} }),
            json!({ "schemaVersion": 1, "entries": [entry.clone(), entry.clone()], "todos": [], "days": {} }),
            json!({
                "schemaVersion": 1,
                "entries": [{
                    "id": "e1",
                    "date": "2026-02-30",
                    "period": "morning",
                    "text": "无效日期"
                }],
                "todos": [],
                "days": {}
            }),
        ];

        for backup in invalid_backups {
            let err = run_mutate(json!({ "type": "importStore", "store": backup }), dir);
            assert!(matches!(err, Err(DaylogError::Validation(_))));
        }

        assert!(matches!(
            run_mutate(json!({ "type": "unknown" }), dir),
            Err(DaylogError::Validation(_))
        ));
        assert!(matches!(
            run_mutate(json!({ "type": "addTodo", "texts": [42] }), dir),
            Err(DaylogError::Validation(_))
        ));
        assert_eq!(fs::read(&seeded.storage_path).unwrap(), original);
        assert!(!dir.join("backups").exists());
        let _ = empty;
    }

    #[test]
    fn import_backs_up_original_and_replaces_only_monthly_mirrors() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seeded = run_mutate(
            json!({
                "type": "addEntries",
                "date": "2026-12-09",
                "period": "morning",
                "texts": ["保留原始记录"]
            }),
            dir,
        )
        .unwrap();
        let original = fs::read(&seeded.storage_path).unwrap();
        fs::write(Path::new(&seeded.markdown_dir).join("notes.md"), "保留").unwrap();

        let imported = run_mutate(
            json!({
                "type": "importStore",
                "store": {
                    "schemaVersion": 1,
                    "entries": [],
                    "days": { "2027-01-01": { "reflection": "新年" } },
                    "todos": [{ "id": "t1", "text": "新待办" }]
                }
            }),
            dir,
        )
        .unwrap();

        assert_eq!(imported.backup_created, Some(true));
        assert_eq!(imported.warning, None);
        let backup_files: Vec<String> = fs::read_dir(dir.join("backups"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(backup_files.len(), 1);
        assert!(backup_files[0].starts_with("daylog-pre-import-"));
        assert_eq!(
            fs::read(dir.join("backups").join(&backup_files[0])).unwrap(),
            original
        );
        assert_eq!(run_read(dir).unwrap().store.todos[0].text, "新待办");

        let mut md_files: Vec<String> = fs::read_dir(&seeded.markdown_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        md_files.sort();
        assert_eq!(md_files, vec!["2027-01.md", "notes.md"]);

        run_mutate(json!({ "type": "resetStore" }), dir).unwrap();
        let after_reset: Vec<String> = fs::read_dir(&seeded.markdown_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(after_reset, vec!["notes.md"]);
    }

    #[test]
    fn first_import_needs_no_backup_and_failed_backup_blocks_replacement() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let first = run_mutate(
            json!({
                "type": "importStore",
                "store": {
                    "schemaVersion": 1,
                    "entries": [],
                    "todos": [{ "id": "a", "text": "原待办" }],
                    "days": {}
                }
            }),
            dir,
        )
        .unwrap();
        assert_eq!(first.backup_created, Some(false));
        let original = fs::read(&first.storage_path).unwrap();

        fs::write(dir.join("backups"), "占位").unwrap();
        let second = run_mutate(
            json!({
                "type": "importStore",
                "store": { "schemaVersion": 1, "entries": [], "todos": [], "days": {} }
            }),
            dir,
        );
        assert!(second.is_err());
        assert_eq!(fs::read(&first.storage_path).unwrap(), original);
    }

    #[test]
    fn re_enabling_mirrors_reconciles_deleted_months_and_mirror_failure_warns() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();
        let seeded = run_mutate(
            json!({
                "type": "addEntries",
                "date": "2026-12-09",
                "period": "morning",
                "texts": ["保留原始记录"]
            }),
            dir,
        )
        .unwrap();
        run_mutate(
            json!({ "type": "updateSettings", "settings": { "autoMirrorMarkdown": false } }),
            dir,
        )
        .unwrap();
        run_mutate(
            json!({ "type": "deleteEntry", "id": seeded.store.entries[0].id }),
            dir,
        )
        .unwrap();
        run_mutate(
            json!({
                "type": "addEntries",
                "date": "2027-02-01",
                "period": "morning",
                "texts": ["二月记录"]
            }),
            dir,
        )
        .unwrap();

        let before: Vec<String> = fs::read_dir(&seeded.markdown_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(before, vec!["2026-12.md"]);

        run_mutate(
            json!({ "type": "updateSettings", "settings": { "autoMirrorMarkdown": true } }),
            dir,
        )
        .unwrap();
        let after: Vec<String> = fs::read_dir(&seeded.markdown_dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(after, vec!["2027-02.md"]);

        // Mirror failure returns warning while JSON is preserved
        let tmp2 = TempDir::new().unwrap();
        let dir2 = tmp2.path();
        fs::write(dir2.join("markdown"), "占位").unwrap();
        let warned = run_mutate(
            json!({
                "type": "addEntries",
                "date": "2026-12-09",
                "period": "morning",
                "texts": ["写主文件成功"]
            }),
            dir2,
        )
        .unwrap();
        assert!(warned.warning.as_deref().unwrap().contains("Markdown"));
        assert_eq!(warned.store.entries.len(), 1);
        let on_disk: DaylogStore =
            serde_json::from_str(&fs::read_to_string(&warned.storage_path).unwrap()).unwrap();
        assert_eq!(on_disk, warned.store);
    }

    #[test]
    fn daily_recurring_todos_full_lifecycle() {
        let tmp = TempDir::new().unwrap();
        let dir = tmp.path();

        let added = run_mutate(
            json!({ "type": "addTodo", "texts": ["吃维生素 D", "晚间复盘"], "recurrence": "daily" }),
            dir,
        )
        .unwrap();
        let first_id = added.store.todos[0].id.clone();
        let second_id = added.store.todos[1].id.clone();
        assert_eq!(added.store.todos[0].recurrence, Some(TodoRecurrence::Daily));
        assert_eq!(added.store.todos[0].last_completed_date, Some(None));

        let with_normal = run_mutate(json!({ "type": "addTodo", "texts": ["整理周报"] }), dir).unwrap();
        let normal_id = with_normal
            .store
            .todos
            .iter()
            .find(|t| t.text == "整理周报")
            .unwrap()
            .id
            .clone();

        let done_today = run_mutate(
            json!({ "type": "toggleTodo", "id": first_id, "done": true, "date": "2026-12-15" }),
            dir,
        )
        .unwrap();
        let checked = done_today.store.todos.iter().find(|t| t.id == first_id).unwrap();
        assert!(!checked.done);
        assert_eq!(checked.last_completed_str(), Some("2026-12-15"));

        run_mutate(json!({ "type": "toggleTodo", "id": normal_id, "done": true }), dir).unwrap();
        let cleared = run_mutate(json!({ "type": "clearCompletedTodos" }), dir).unwrap();
        assert!(!cleared.store.todos.iter().any(|t| t.id == normal_id));
        assert!(cleared.store.todos.iter().any(|t| t.id == first_id));

        let first_log = run_mutate(
            json!({
                "type": "logTodoToPeriod",
                "todoId": second_id,
                "date": "2026-12-15",
                "period": "evening",
                "markDone": true
            }),
            dir,
        )
        .unwrap();
        assert_eq!(first_log.store.entries[0].continuation_count, None);
        assert_eq!(
            first_log
                .store
                .todos
                .iter()
                .find(|t| t.id == second_id)
                .unwrap()
                .last_completed_str(),
            Some("2026-12-15")
        );

        let back_log = run_mutate(
            json!({
                "type": "logTodoToPeriod",
                "todoId": second_id,
                "date": "2026-12-14",
                "period": "evening",
                "markDone": true
            }),
            dir,
        )
        .unwrap();
        assert_eq!(back_log.store.entries[1].continuation_count, None);
        assert_eq!(
            back_log
                .store
                .todos
                .iter()
                .find(|t| t.id == second_id)
                .unwrap()
                .last_completed_str(),
            Some("2026-12-15")
        );

        let snapshot = serde_json::to_value(
            back_log.store.todos.iter().find(|t| t.id == first_id).unwrap(),
        )
        .unwrap();
        run_mutate(json!({ "type": "deleteTodo", "id": first_id }), dir).unwrap();
        let restored = run_mutate(json!({ "type": "restoreTodo", "todo": snapshot }), dir).unwrap();
        let r_todo = restored.store.todos.iter().find(|t| t.id == first_id).unwrap();
        assert_eq!(r_todo.recurrence, Some(TodoRecurrence::Daily));
        assert_eq!(r_todo.last_completed_str(), Some("2026-12-15"));

        let converted = run_mutate(
            json!({ "type": "setTodoRecurrence", "id": first_id, "recurrence": null }),
            dir,
        )
        .unwrap();
        let normal_now = converted.store.todos.iter().find(|t| t.id == first_id).unwrap();
        assert_eq!(normal_now.recurrence, None);
        assert_eq!(normal_now.last_completed_date, None);

        let (fname, content) = build_export_content(&converted.store, "markdown-all", Some("2026-12-15"));
        assert_eq!(fname, "daylog-all-2026-12-15.md");
        assert!(content.contains("# Daylog 全部工作手账"));
    }

    #[test]
    fn real_data_parity_when_env_set() {
        let Ok(src_dir) = std::env::var("DAYLOG_PARITY_DATA_DIR") else {
            return;
        };
        let src_path = Path::new(&src_dir);
        let tmp = TempDir::new().unwrap();
        let copy_dir = tmp.path();
        fs::copy(src_path.join("daylog.json"), copy_dir.join("daylog.json")).unwrap();

        let original_raw: Value =
            serde_json::from_str(&fs::read_to_string(src_path.join("daylog.json")).unwrap())
                .unwrap();
        let loaded = run_read(copy_dir).unwrap();
        assert_eq!(
            loaded.store.entries.len(),
            original_raw["entries"].as_array().unwrap().len()
        );
        assert_eq!(
            loaded.store.todos.len(),
            original_raw["todos"].as_array().unwrap().len()
        );
        assert_eq!(
            loaded.store.days.len(),
            original_raw["days"].as_object().unwrap().len()
        );

        // Force full markdown mirror sync into copy_dir/markdown and compare with original markdown/*.md
        sync_markdown_mirrors(&loaded.store, &copy_dir.join("markdown"), None).unwrap();
        let orig_md_dir = src_path.join("markdown");
        for entry in fs::read_dir(&orig_md_dir).unwrap() {
            let entry = entry.unwrap();
            let name = entry.file_name().to_string_lossy().to_string();
            if !is_monthly_mirror_filename(&name) {
                continue;
            }
            let expected = fs::read_to_string(entry.path()).unwrap();
            let actual = fs::read_to_string(copy_dir.join("markdown").join(&name)).unwrap();
            assert_eq!(actual, expected, "Markdown mismatch for {name}");
        }
    }

    #[test]
    fn reorder_todos_within_group_and_reject_cross_group() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();

        run_mutate(
            json!({ "type": "addTodo", "texts": ["普通C", "普通B", "普通A"] }),
            dir,
        )
        .unwrap();
        let after_normal = run_mutate(
            json!({ "type": "addTodo", "texts": ["循环2", "循环1"], "recurrence": "daily" }),
            dir,
        )
        .unwrap();

        let daily_ids: Vec<String> = after_normal
            .store
            .todos
            .iter()
            .filter(|t| t.is_daily())
            .map(|t| t.id.clone())
            .collect();
        let normal_ids: Vec<String> = after_normal
            .store
            .todos
            .iter()
            .filter(|t| !t.is_daily())
            .map(|t| t.id.clone())
            .collect();

        // Mark one normal todo completed; reordering remaining active todos keeps it intact.
        let done_id = normal_ids[2].clone();
        run_mutate(
            json!({ "type": "toggleTodo", "id": done_id, "done": true }),
            dir,
        )
        .unwrap();

        let reordered = run_mutate(
            json!({
                "type": "reorderTodos",
                "group": "normal",
                "orderedIds": [normal_ids[1], normal_ids[0]]
            }),
            dir,
        )
        .unwrap();
        let active_after: Vec<&str> = reordered
            .store
            .todos
            .iter()
            .filter(|t| !t.is_daily() && !t.done)
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(active_after, vec!["普通B", "普通C"]);
        assert!(reordered.store.todos.iter().any(|t| t.id == done_id && t.done));

        let reordered_daily = run_mutate(
            json!({
                "type": "reorderTodos",
                "group": "daily",
                "orderedIds": [daily_ids[1], daily_ids[0]]
            }),
            dir,
        )
        .unwrap();
        let daily_after: Vec<&str> = reordered_daily
            .store
            .todos
            .iter()
            .filter(|t| t.is_daily())
            .map(|t| t.text.as_str())
            .collect();
        assert_eq!(daily_after, vec!["循环1", "循环2"]);

        let cross_err = run_mutate(
            json!({
                "type": "reorderTodos",
                "group": "daily",
                "orderedIds": [daily_ids[0], normal_ids[0]]
            }),
            dir,
        )
        .unwrap_err();
        assert!(cross_err.to_string().contains("跨分组"));

        let dup_err = run_mutate(
            json!({
                "type": "reorderTodos",
                "group": "daily",
                "orderedIds": [daily_ids[0], daily_ids[0]]
            }),
            dir,
        )
        .unwrap_err();
        assert!(dup_err.to_string().contains("重复"));
    }

    #[test]
    fn workout_crud_markdown_mirror_and_backup_validation() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();

        let created = run_mutate(
            json!({
                "type": "setWorkout",
                "date": "2026-11-05",
                "split": "chest",
                "note": "卧推状态不错"
            }),
            dir,
        )
        .unwrap();
        assert_eq!(created.store.workouts.len(), 1);
        let original = created.store.workouts[0].clone();

        // Switching split without sending note preserves the existing note.
        let switched = run_mutate(
            json!({
                "type": "setWorkout",
                "date": "2026-11-05",
                "split": "back"
            }),
            dir,
        )
        .unwrap();
        assert_eq!(switched.store.workouts.len(), 1);
        assert_eq!(switched.store.workouts[0].note.as_deref(), Some("卧推状态不错"));

        let md_path = dir.join("markdown").join("2026-11.md");
        let md_content = fs::read_to_string(&md_path).unwrap();
        assert!(md_content.contains("## 2026-11-05（周四）"));
        assert!(md_content.contains("> 今日训练：背（卧推状态不错）"));

        let (_name, all_md) = build_export_content(&switched.store, "markdown-all", Some("2026-11-05"));
        assert!(all_md.contains("> 今日训练：背（卧推状态不错）"));

        // Clearing note with empty string removes note field.
        let cleared_note = run_mutate(
            json!({
                "type": "setWorkout",
                "date": "2026-11-05",
                "split": "legs",
                "note": "   "
            }),
            dir,
        )
        .unwrap();
        assert_eq!(cleared_note.store.workouts[0].note, None);
        let md_no_note = fs::read_to_string(&md_path).unwrap();
        assert!(md_no_note.contains("> 今日训练：腿\n") || md_no_note.ends_with("> 今日训练：腿\n"));

        // Deleting workout removes empty month mirror; restore brings it back.
        let deleted = run_mutate(
            json!({ "type": "deleteWorkout", "date": "2026-11-05" }),
            dir,
        )
        .unwrap();
        assert!(deleted.store.workouts.is_empty());
        assert!(!md_path.exists());

        let restored = run_mutate(
            json!({ "type": "restoreWorkout", "workout": original }),
            dir,
        )
        .unwrap();
        assert_eq!(restored.store.workouts.len(), 1);
        assert!(md_path.exists());

        // Legacy backup without workouts remains valid; duplicate workout dates fail.
        let legacy_ok = validate_and_parse_backup_store(&json!({
            "schemaVersion": 1,
            "entries": [],
            "todos": [],
            "days": {}
        }));
        assert!(legacy_ok.is_ok());

        let dup_date_err = validate_and_parse_backup_store(&json!({
            "schemaVersion": 1,
            "entries": [],
            "todos": [],
            "days": {},
            "workouts": [
                { "id": "w1", "date": "2026-11-05", "split": "chest" },
                { "id": "w2", "date": "2026-11-05", "split": "back" }
            ]
        }));
        assert!(dup_date_err.is_err());

        let bad_split_err = validate_and_parse_backup_store(&json!({
            "schemaVersion": 1,
            "entries": [],
            "todos": [],
            "days": {},
            "workouts": [
                { "id": "w1", "date": "2026-11-05", "split": "arms" }
            ]
        }));
        assert!(bad_split_err.is_err());
    }
}
