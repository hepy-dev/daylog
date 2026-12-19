use std::collections::{BTreeMap, HashSet};
use std::sync::OnceLock;

use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, SecondsFormat, Utc};
use regex::Regex;
use serde_json::{Map, Value};

use crate::model::{
    DayMeta, DaylogError, DaylogSettings, DaylogStore, LogEntry, PeriodKey, TodoItem,
    TodoRecurrence, WorkoutSession, WorkoutSplit,
};

const WEEKDAYS: [&str; 7] = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

pub fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn today_date_key() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

pub fn make_id(prefix: &str) -> String {
    let millis = Utc::now().timestamp_millis().max(0) as u64;
    let base36 = encode_base36(millis);
    let mut bytes = [0u8; 4];
    if getrandom::getrandom(&mut bytes).is_err() {
        let fallback = (millis ^ (std::process::id() as u64)).to_be_bytes();
        bytes.copy_from_slice(&fallback[4..8]);
    }
    format!(
        "{}_{}_{:02x}{:02x}{:02x}{:02x}",
        prefix, base36, bytes[0], bytes[1], bytes[2], bytes[3]
    )
}

pub fn encode_base36(mut value: u64) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value == 0 {
        return "0".to_string();
    }
    let mut chars = Vec::new();
    while value > 0 {
        chars.push(DIGITS[(value % 36) as usize] as char);
        value /= 36;
    }
    chars.into_iter().rev().collect()
}

pub fn trim_limit(input: &str, max_chars: usize) -> String {
    input.trim().chars().take(max_chars).collect()
}

pub fn create_empty_store(timestamp: Option<String>) -> DaylogStore {
    DaylogStore {
        schema_version: 1,
        updated_at: timestamp.unwrap_or_else(now_iso),
        settings: DaylogSettings::default(),
        todos: Vec::new(),
        entries: Vec::new(),
        days: BTreeMap::new(),
        workouts: Vec::new(),
    }
}

pub fn is_valid_date_key(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[0..4].iter().all(|b| b.is_ascii_digit())
        && bytes[5..7].iter().all(|b| b.is_ascii_digit())
        && bytes[8..10].iter().all(|b| b.is_ascii_digit())
}

pub fn parse_calendar_date(value: &str) -> Option<NaiveDate> {
    if !is_valid_date_key(value) {
        return None;
    }
    NaiveDate::parse_from_str(value, "%Y-%m-%d").ok()
}

pub fn is_calendar_date(value: &str) -> bool {
    parse_calendar_date(value).is_some()
}

pub fn weekday_label(date_key: &str) -> &'static str {
    parse_calendar_date(date_key)
        .map(|d| WEEKDAYS[d.weekday().num_days_from_sunday() as usize])
        .unwrap_or("")
}

pub fn get_recent_week_keys(anchor_date_key: &str) -> Vec<String> {
    let Some(anchor) = parse_calendar_date(anchor_date_key) else {
        return Vec::new();
    };
    (0..7)
        .map(|offset| (anchor - Duration::days(offset)).format("%Y-%m-%d").to_string())
        .collect()
}

pub fn is_valid_timestamp(value: &str) -> bool {
    if value.trim().is_empty() {
        return false;
    }
    DateTime::parse_from_rfc3339(value).is_ok()
        || DateTime::parse_from_rfc2822(value).is_ok()
        || NaiveDateTime::parse_from_str(value, "%Y-%m-%dT%H:%M:%S%.f").is_ok()
        || NaiveDateTime::parse_from_str(value, "%Y-%m-%d %H:%M:%S%.f").is_ok()
        || parse_calendar_date(value).is_some()
}

pub fn extract_tags(text: &str) -> Vec<String> {
    static TAG_REGEX: OnceLock<Regex> = OnceLock::new();
    let regex = TAG_REGEX.get_or_init(|| {
        Regex::new(r"(?:^|\s)#([\p{L}\p{N}_\-/]{1,24})").expect("valid tag regex")
    });
    let mut seen = HashSet::new();
    let mut tags = Vec::new();
    for cap in regex.captures_iter(text) {
        if let Some(m) = cap.get(1) {
            let tag = m.as_str().trim();
            if !tag.is_empty() && seen.insert(tag.to_string()) {
                tags.push(tag.to_string());
            }
        }
    }
    tags
}

pub fn normalize_settings(input: Option<&Map<String, Value>>) -> DaylogSettings {
    let defaults = DaylogSettings::default();
    let Some(obj) = input else {
        return defaults;
    };

    let raw_afternoon = obj.get("afternoonStartHour").and_then(value_to_exact_i32);
    let afternoon_start_hour = match raw_afternoon {
        Some(h) if (9..=15).contains(&h) => h,
        _ => defaults.afternoon_start_hour,
    };

    let raw_evening = obj.get("eveningStartHour").and_then(value_to_exact_i32);
    let min_evening = 15.max(afternoon_start_hour + 2);
    let evening_start_hour = match raw_evening {
        Some(h) if (min_evening..=23).contains(&h) => h,
        _ => min_evening.max(defaults.evening_start_hour),
    };

    DaylogSettings {
        afternoon_start_hour,
        evening_start_hour,
        auto_mirror_markdown: obj
            .get("autoMirrorMarkdown")
            .and_then(Value::as_bool)
            .unwrap_or(defaults.auto_mirror_markdown),
        show_reflection: obj
            .get("showReflection")
            .and_then(Value::as_bool)
            .unwrap_or(defaults.show_reflection),
        prompt_log_on_todo_done: obj
            .get("promptLogOnTodoDone")
            .and_then(Value::as_bool)
            .unwrap_or(defaults.prompt_log_on_todo_done),
    }
}

fn value_to_exact_i32(value: &Value) -> Option<i32> {
    if let Some(n) = value.as_i64() {
        i32::try_from(n).ok()
    } else if let Some(n) = value.as_u64() {
        i32::try_from(n).ok()
    } else if let Some(f) = value.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= (i32::MIN as f64) && f <= (i32::MAX as f64) {
            Some(f as i32)
        } else {
            None
        }
    } else {
        None
    }
}

fn value_to_valid_count(value: &Value, min: u64) -> Option<u64> {
    const MAX_SAFE_INT: u64 = 9_007_199_254_740_991;
    if let Some(n) = value.as_u64() {
        (n >= min && n <= MAX_SAFE_INT).then_some(n)
    } else if let Some(n) = value.as_i64() {
        if n >= 0 {
            let u = n as u64;
            (u >= min && u <= MAX_SAFE_INT).then_some(u)
        } else {
            None
        }
    } else if let Some(f) = value.as_f64() {
        if f.is_finite() && f.fract() == 0.0 && f >= (min as f64) && f <= (MAX_SAFE_INT as f64) {
            Some(f as u64)
        } else {
            None
        }
    } else {
        None
    }
}

pub fn validate_settings(
    value: &Value,
    current: &DaylogSettings,
) -> Result<DaylogSettings, DaylogError> {
    let Some(obj) = value.as_object() else {
        return Err(DaylogError::Validation("设置格式无效".to_string()));
    };

    let mut merged = current.clone();
    for (key, setting) in obj {
        match key.as_str() {
            "afternoonStartHour" => {
                if !setting.is_number() {
                    return Err(DaylogError::Validation("设置项或类型无效".to_string()));
                }
                let Some(h) = value_to_exact_i32(setting) else {
                    return Err(DaylogError::Validation("时段分界无效".to_string()));
                };
                merged.afternoon_start_hour = h;
            }
            "eveningStartHour" => {
                if !setting.is_number() {
                    return Err(DaylogError::Validation("设置项或类型无效".to_string()));
                }
                let Some(h) = value_to_exact_i32(setting) else {
                    return Err(DaylogError::Validation("时段分界无效".to_string()));
                };
                merged.evening_start_hour = h;
            }
            "autoMirrorMarkdown" => {
                let Some(b) = setting.as_bool() else {
                    return Err(DaylogError::Validation("设置项或类型无效".to_string()));
                };
                merged.auto_mirror_markdown = b;
            }
            "showReflection" => {
                let Some(b) = setting.as_bool() else {
                    return Err(DaylogError::Validation("设置项或类型无效".to_string()));
                };
                merged.show_reflection = b;
            }
            "promptLogOnTodoDone" => {
                let Some(b) = setting.as_bool() else {
                    return Err(DaylogError::Validation("设置项或类型无效".to_string()));
                };
                merged.prompt_log_on_todo_done = b;
            }
            _ => {
                return Err(DaylogError::Validation("设置项或类型无效".to_string()));
            }
        }
    }

    let min_evening = 15.max(merged.afternoon_start_hour + 2);
    if !(9..=15).contains(&merged.afternoon_start_hour)
        || !(min_evening..=23).contains(&merged.evening_start_hour)
    {
        return Err(DaylogError::Validation("时段分界无效".to_string()));
    }

    Ok(merged)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItemKind {
    Entries,
    Todos,
}

pub fn is_valid_daylog_item(item: &Value, kind: ItemKind) -> bool {
    let Some(obj) = item.as_object() else {
        return false;
    };
    let valid_id = obj
        .get("id")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty());
    let valid_text = obj.get("text").and_then(Value::as_str).is_some_and(|s| {
        let t = s.trim();
        !t.is_empty() && t.chars().count() <= 500
    });
    if !valid_id || !valid_text {
        return false;
    }

    if let Some(created_at) = obj.get("createdAt") {
        if !created_at.as_str().is_some_and(is_valid_timestamp) {
            return false;
        }
    }

    if let Some(tags) = obj.get("tags") {
        let Some(arr) = tags.as_array() else {
            return false;
        };
        if arr.iter().any(|tag| !tag.is_string()) {
            return false;
        }
    }

    match kind {
        ItemKind::Todos => {
            if let Some(done) = obj.get("done") {
                if !done.is_boolean() {
                    return false;
                }
            }
            if let Some(completed_at) = obj.get("completedAt") {
                if !completed_at.is_null() && !completed_at.as_str().is_some_and(is_valid_timestamp)
                {
                    return false;
                }
            }
            if let Some(logged_count) = obj.get("loggedCount") {
                if value_to_valid_count(logged_count, 0).is_none() {
                    return false;
                }
            }
            if let Some(recurrence) = obj.get("recurrence") {
                if !recurrence.is_null()
                    && !recurrence
                        .as_str()
                        .and_then(TodoRecurrence::parse)
                        .is_some()
                {
                    return false;
                }
            }
            if let Some(last_date) = obj.get("lastCompletedDate") {
                if !last_date.is_null() && !last_date.as_str().is_some_and(is_calendar_date) {
                    return false;
                }
            }
            true
        }
        ItemKind::Entries => {
            let valid_date = obj
                .get("date")
                .and_then(Value::as_str)
                .is_some_and(is_calendar_date);
            let valid_period = obj
                .get("period")
                .and_then(Value::as_str)
                .and_then(PeriodKey::parse)
                .is_some();
            if !valid_date || !valid_period {
                return false;
            }
            if let Some(updated_at) = obj.get("updatedAt") {
                if !updated_at.as_str().is_some_and(is_valid_timestamp) {
                    return false;
                }
            }
            if let Some(continued_from) = obj.get("continuedFromId") {
                if !continued_from.is_null() && !continued_from.is_string() {
                    return false;
                }
            }
            if let Some(source_todo) = obj.get("sourceTodoId") {
                if !source_todo.is_null() && !source_todo.is_string() {
                    return false;
                }
            }
            if let Some(count) = obj.get("continuationCount") {
                if value_to_valid_count(count, 1).is_none() {
                    return false;
                }
            }
            true
        }
    }
}

pub fn is_valid_workout_item(item: &Value) -> bool {
    let Some(obj) = item.as_object() else {
        return false;
    };
    let valid_id = obj
        .get("id")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty());
    let valid_date = obj
        .get("date")
        .and_then(Value::as_str)
        .is_some_and(is_calendar_date);
    let valid_split = obj
        .get("split")
        .and_then(Value::as_str)
        .and_then(WorkoutSplit::parse)
        .is_some();
    if !valid_id || !valid_date || !valid_split {
        return false;
    }
    if let Some(note) = obj.get("note") {
        if !note.is_null() {
            let ok = note
                .as_str()
                .is_some_and(|s| s.trim().chars().count() <= 300);
            if !ok {
                return false;
            }
        }
    }
    for key in ["createdAt", "updatedAt"] {
        if let Some(val) = obj.get(key) {
            if !val.as_str().is_some_and(is_valid_timestamp) {
                return false;
            }
        }
    }
    true
}

pub fn validate_and_parse_backup_store(raw: &Value) -> Result<DaylogStore, DaylogError> {
    let Some(obj) = raw.as_object() else {
        return Err(DaylogError::Validation(
            "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
        ));
    };

    let version_ok = obj
        .get("schemaVersion")
        .and_then(value_to_exact_i32)
        .is_some_and(|v| v == 1);
    let Some(raw_entries) = obj.get("entries").and_then(Value::as_array) else {
        return Err(DaylogError::Validation(
            "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
        ));
    };
    let Some(raw_todos) = obj.get("todos").and_then(Value::as_array) else {
        return Err(DaylogError::Validation(
            "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
        ));
    };
    let Some(raw_days) = obj.get("days").and_then(Value::as_object) else {
        return Err(DaylogError::Validation(
            "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
        ));
    };
    if !version_ok {
        return Err(DaylogError::Validation(
            "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
        ));
    }
    if let Some(updated_at) = obj.get("updatedAt") {
        if !updated_at.as_str().is_some_and(is_valid_timestamp) {
            return Err(DaylogError::Validation(
                "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
            ));
        }
    }

    if let Some(settings) = obj.get("settings") {
        validate_settings(settings, &DaylogSettings::default())?;
    }

    for (idx, item) in raw_entries.iter().enumerate() {
        if !is_valid_daylog_item(item, ItemKind::Entries) {
            return Err(DaylogError::Validation(format!(
                "备份中第 {} 条记录无效",
                idx + 1
            )));
        }
    }

    for (idx, item) in raw_todos.iter().enumerate() {
        if !is_valid_daylog_item(item, ItemKind::Todos) {
            return Err(DaylogError::Validation(format!(
                "备份中第 {} 项待办无效",
                idx + 1
            )));
        }
    }

    for (date, meta) in raw_days {
        let Some(meta_obj) = meta.as_object() else {
            return Err(DaylogError::Validation("备份中的日期或今日一句无效".to_string()));
        };
        let valid_reflection = meta_obj.get("reflection").and_then(Value::as_str).is_some_and(|s| {
            let trimmed = s.trim();
            !trimmed.is_empty() && trimmed.chars().count() <= 600
        });
        let valid_updated = match meta_obj.get("updatedAt") {
            Some(v) => v.as_str().is_some_and(is_valid_timestamp),
            None => true,
        };
        if !is_calendar_date(date) || !valid_reflection || !valid_updated {
            return Err(DaylogError::Validation("备份中的日期或今日一句无效".to_string()));
        }
    }

    let raw_workouts = match obj.get("workouts") {
        None => None,
        Some(v) => {
            let Some(arr) = v.as_array() else {
                return Err(DaylogError::Validation(
                    "请选择结构完整的 Daylog v1 JSON 备份".to_string(),
                ));
            };
            for (idx, item) in arr.iter().enumerate() {
                if !is_valid_workout_item(item) {
                    return Err(DaylogError::Validation(format!(
                        "备份中第 {} 条训练记录无效",
                        idx + 1
                    )));
                }
            }
            Some(arr)
        }
    };

    let store = sanitize_imported_store(raw)?;
    if store.entries.len() != raw_entries.len() || store.todos.len() != raw_todos.len() {
        return Err(DaylogError::Validation(
            "备份中存在重复的记录或待办 ID".to_string(),
        ));
    }
    if let Some(arr) = raw_workouts {
        if store.workouts.len() != arr.len() {
            return Err(DaylogError::Validation(
                "备份中存在重复的训练记录 ID 或日期".to_string(),
            ));
        }
    }

    Ok(store)
}

pub fn sanitize_imported_store(raw: &Value) -> Result<DaylogStore, DaylogError> {
    let Some(obj) = raw.as_object() else {
        return Err(DaylogError::Validation(
            "备份文件格式无效，需要 JSON 对象".to_string(),
        ));
    };

    let now = now_iso();
    let settings = normalize_settings(obj.get("settings").and_then(Value::as_object));

    let mut todos = Vec::new();
    let mut seen_todo_ids = HashSet::new();
    if let Some(raw_todos) = obj.get("todos").and_then(Value::as_array) {
        for item in raw_todos {
            let Some(rec) = item.as_object() else {
                continue;
            };
            let text = rec
                .get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let id = rec
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            if text.is_empty() || id.is_empty() || !seen_todo_ids.insert(id.to_string()) {
                continue;
            }
            let recurrence = rec
                .get("recurrence")
                .and_then(Value::as_str)
                .and_then(TodoRecurrence::parse);
            let last_completed_date_val = if recurrence.is_some() {
                rec.get("lastCompletedDate")
                    .and_then(Value::as_str)
                    .filter(|s| is_calendar_date(s))
                    .map(ToString::to_string)
            } else {
                None
            };
            let done = if recurrence.is_some() {
                false
            } else {
                rec.get("done").and_then(Value::as_bool).unwrap_or(false)
            };
            let has_completed = if recurrence.is_some() {
                last_completed_date_val.is_some()
            } else {
                done
            };
            let completed_at = if has_completed {
                rec.get("completedAt")
                    .and_then(Value::as_str)
                    .map(ToString::to_string)
            } else {
                None
            };
            let created_at = rec
                .get("createdAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let logged_count = rec
                .get("loggedCount")
                .and_then(|v| {
                    v.as_u64()
                        .or_else(|| v.as_f64().filter(|f| f.is_finite() && *f >= 0.0).map(|f| f.floor() as u64))
                })
                .unwrap_or(0);

            todos.push(TodoItem {
                id: id.to_string(),
                text: trim_limit(text, 500),
                done,
                created_at,
                completed_at,
                logged_count,
                tags: extract_tags(text),
                recurrence,
                last_completed_date: recurrence.map(|_| last_completed_date_val),
            });
        }
    }

    let mut entries = Vec::new();
    let mut seen_entry_ids = HashSet::new();
    if let Some(raw_entries) = obj.get("entries").and_then(Value::as_array) {
        for item in raw_entries {
            let Some(rec) = item.as_object() else {
                continue;
            };
            let text = rec
                .get("text")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let id = rec
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let Some(date) = rec
                .get("date")
                .and_then(Value::as_str)
                .filter(|s| is_valid_date_key(s))
            else {
                continue;
            };
            let Some(period) = rec
                .get("period")
                .and_then(Value::as_str)
                .and_then(PeriodKey::parse)
            else {
                continue;
            };
            if text.is_empty() || id.is_empty() || !seen_entry_ids.insert(id.to_string()) {
                continue;
            }
            let created_at = rec
                .get("createdAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let updated_at = rec
                .get("updatedAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let continued_from_id = rec
                .get("continuedFromId")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let continuation_count = rec.get("continuationCount").and_then(|v| {
                let n = v.as_u64().or_else(|| {
                    v.as_f64()
                        .filter(|f| f.is_finite() && *f > 1.0)
                        .map(|f| f.floor() as u64)
                })?;
                (n > 1).then_some(n)
            });
            let source_todo_id = rec
                .get("sourceTodoId")
                .and_then(Value::as_str)
                .map(ToString::to_string);

            entries.push(LogEntry {
                id: id.to_string(),
                date: date.to_string(),
                period,
                text: trim_limit(text, 500),
                tags: extract_tags(text),
                created_at,
                updated_at,
                continued_from_id,
                continuation_count,
                source_todo_id,
            });
        }
    }

    let mut days = BTreeMap::new();
    if let Some(raw_days) = obj.get("days").and_then(Value::as_object) {
        for (key, val) in raw_days {
            if !is_valid_date_key(key) {
                continue;
            }
            let Some(meta) = val.as_object() else {
                continue;
            };
            let reflection = meta
                .get("reflection")
                .and_then(Value::as_str)
                .map(|s| trim_limit(s, 600))
                .unwrap_or_default();
            if reflection.is_empty() {
                continue;
            }
            let updated_at = meta
                .get("updatedAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            days.insert(
                key.clone(),
                DayMeta {
                    reflection,
                    updated_at,
                },
            );
        }
    }

    let mut workouts = Vec::new();
    let mut seen_workout_ids = HashSet::new();
    let mut seen_workout_dates = HashSet::new();
    if let Some(raw_workouts) = obj.get("workouts").and_then(Value::as_array) {
        for item in raw_workouts {
            let Some(rec) = item.as_object() else {
                continue;
            };
            let id = rec
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            let Some(date) = rec
                .get("date")
                .and_then(Value::as_str)
                .filter(|s| is_calendar_date(s))
            else {
                continue;
            };
            let Some(split) = rec
                .get("split")
                .and_then(Value::as_str)
                .and_then(WorkoutSplit::parse)
            else {
                continue;
            };
            if id.is_empty()
                || !seen_workout_ids.insert(id.to_string())
                || !seen_workout_dates.insert(date.to_string())
            {
                continue;
            }
            let note = rec
                .get("note")
                .and_then(Value::as_str)
                .map(|s| trim_limit(s, 300))
                .filter(|s| !s.is_empty());
            let created_at = rec
                .get("createdAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let updated_at = rec
                .get("updatedAt")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            workouts.push(WorkoutSession {
                id: id.to_string(),
                date: date.to_string(),
                split,
                note,
                created_at,
                updated_at,
            });
        }
    }
    workouts.sort_by(|a, b| b.date.cmp(&a.date));

    Ok(DaylogStore {
        schema_version: 1,
        updated_at: now,
        settings,
        todos,
        entries,
        days,
        workouts,
    })
}
