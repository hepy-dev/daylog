mod actions;
mod config;
mod markdown;
mod model;
mod storage;
mod utils;

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::Value;
use tauri::menu::{MenuBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

use crate::config::{resolve_active_data_dir, save_custom_data_dir};
use crate::markdown::build_export_content;
use crate::model::{DaylogError, DaylogPayload, ExportResult};
use crate::storage::{atomic_write_bytes, mutate_store, read_store, reject_icloud_path, reject_symlink};

struct StorageState {
    lock: Mutex<()>,
}

fn app_config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| format!("无法获取应用数据目录：{e}"))
}

fn map_err(err: DaylogError) -> String {
    err.to_string()
}

#[tauri::command]
fn get_daylog_state(
    app: AppHandle,
    state: State<'_, StorageState>,
) -> Result<DaylogPayload, String> {
    let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
    let cfg_dir = app_config_dir(&app)?;
    let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
    read_store(&resolved.data_dir, &resolved.default_data_dir, resolved.is_custom).map_err(map_err)
}

#[tauri::command]
fn dispatch_daylog_action(
    app: AppHandle,
    state: State<'_, StorageState>,
    action: Value,
) -> Result<DaylogPayload, String> {
    let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
    let cfg_dir = app_config_dir(&app)?;
    let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
    mutate_store(
        &action,
        &resolved.data_dir,
        &resolved.default_data_dir,
        resolved.is_custom,
    )
    .map_err(map_err)
}

#[tauri::command]
async fn export_daylog_file(
    app: AppHandle,
    state: State<'_, StorageState>,
    format: String,
    date: Option<String>,
) -> Result<ExportResult, String> {
    let (filename, content) = {
        let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
        let cfg_dir = app_config_dir(&app)?;
        let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
        let payload =
            read_store(&resolved.data_dir, &resolved.default_data_dir, resolved.is_custom)
                .map_err(map_err)?;
        build_export_content(&payload.store, &format, date.as_deref())
    };

    let is_json = filename.ends_with(".json");
    let app_clone = app.clone();
    let filename_clone = filename.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_clone.dialog().file().set_file_name(&filename_clone);
        builder = if is_json {
            builder.add_filter("JSON 备份", &["json"])
        } else {
            builder.add_filter("Markdown 文档", &["md"])
        };
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| format!("打开保存对话框失败：{e}"))?;

    let Some(file_path) = selected else {
        return Ok(ExportResult {
            saved: false,
            path: None,
            filename,
        });
    };

    let target_path = match file_path {
        FilePath::Path(p) => p,
        FilePath::Url(url) => url
            .to_file_path()
            .map_err(|_| "无法解析导出目标文件路径".to_string())?,
    };

    reject_icloud_path(&target_path).map_err(map_err)?;
    reject_symlink(&target_path).map_err(map_err)?;
    atomic_write_bytes(&target_path, content.as_bytes()).map_err(map_err)?;

    Ok(ExportResult {
        saved: true,
        path: Some(target_path.to_string_lossy().to_string()),
        filename,
    })
}

#[tauri::command]
fn set_window_title(app: AppHandle, title: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_title(&title)
            .map_err(|e| format!("更新窗口标题失败：{e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn open_data_dir(app: AppHandle, state: State<'_, StorageState>) -> Result<(), String> {
    let dir = {
        let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
        let cfg_dir = app_config_dir(&app)?;
        let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
        reject_symlink(&resolved.data_dir).map_err(map_err)?;
        fs::create_dir_all(&resolved.data_dir)
            .map_err(|e| format!("无法准备数据目录：{e}"))?;
        resolved.data_dir
    };

    app.opener()
        .open_path(dir.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| format!("在 Finder 中打开目录失败：{e}"))
}

#[tauri::command]
async fn pick_data_dir(
    app: AppHandle,
    state: State<'_, StorageState>,
) -> Result<Option<DaylogPayload>, String> {
    let initial_dir = {
        let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
        let cfg_dir = app_config_dir(&app)?;
        resolve_active_data_dir(&cfg_dir)
            .map(|r| r.data_dir)
            .ok()
    };

    let app_clone = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app_clone.dialog().file().set_title("选择 Daylog 数据目录");
        if let Some(dir) = initial_dir {
            if dir.exists() {
                builder = builder.set_directory(dir);
            }
        }
        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("打开目录选择器失败：{e}"))?;

    let Some(picked) = selected else {
        return Ok(None);
    };

    let dir_path = match picked {
        FilePath::Path(p) => p,
        FilePath::Url(url) => url
            .to_file_path()
            .map_err(|_| "无法解析所选目录路径".to_string())?,
    };

    let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
    let cfg_dir = app_config_dir(&app)?;
    save_custom_data_dir(&cfg_dir, Some(&dir_path)).map_err(map_err)?;
    let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
    let payload =
        read_store(&resolved.data_dir, &resolved.default_data_dir, resolved.is_custom)
            .map_err(map_err)?;
    Ok(Some(payload))
}

#[tauri::command]
fn reset_data_dir(app: AppHandle, state: State<'_, StorageState>) -> Result<DaylogPayload, String> {
    let _guard = state.lock.lock().map_err(|_| "内部读写锁异常".to_string())?;
    let cfg_dir = app_config_dir(&app)?;
    save_custom_data_dir(&cfg_dir, None).map_err(map_err)?;
    let resolved = resolve_active_data_dir(&cfg_dir).map_err(map_err)?;
    read_store(&resolved.data_dir, &resolved.default_data_dir, resolved.is_custom).map_err(map_err)
}

#[cfg(target_os = "macos")]
fn build_macos_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    let app_submenu = SubmenuBuilder::new(app, "Daylog")
        .item(&PredefinedMenuItem::about(app, Some("关于 Daylog"), None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, Some("隐藏 Daylog"))?)
        .item(&PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?)
        .item(&PredefinedMenuItem::show_all(app, Some("全部显示"))?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("退出 Daylog"))?)
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "编辑")
        .item(&PredefinedMenuItem::undo(app, Some("撤销"))?)
        .item(&PredefinedMenuItem::redo(app, Some("重做"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("剪切"))?)
        .item(&PredefinedMenuItem::copy(app, Some("拷贝"))?)
        .item(&PredefinedMenuItem::paste(app, Some("粘贴"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("全选"))?)
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "窗口")
        .item(&PredefinedMenuItem::minimize(app, Some("最小化"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("缩放"))?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, Some("关闭窗口"))?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
        .item(&window_submenu)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(StorageState {
            lock: Mutex::new(()),
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                let menu = build_macos_menu(app.handle())?;
                app.set_menu(menu)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_daylog_state,
            dispatch_daylog_action,
            export_daylog_file,
            set_window_title,
            open_data_dir,
            pick_data_dir,
            reset_data_dir,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daylog desktop application");
}
