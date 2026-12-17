use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::model::DaylogError;
use crate::storage::{atomic_write_bytes, reject_icloud_path, reject_symlink};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_data_dir: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedDataDir {
    pub data_dir: PathBuf,
    pub default_data_dir: PathBuf,
    pub is_custom: bool,
}

pub fn config_file_path(app_config_dir: &Path) -> PathBuf {
    app_config_dir.join("config.json")
}

pub fn default_data_dir_for(app_config_dir: &Path) -> PathBuf {
    app_config_dir.join("data")
}

pub fn load_app_config(app_config_dir: &Path) -> AppConfig {
    let path = config_file_path(app_config_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return AppConfig::default();
    };
    serde_json::from_str::<AppConfig>(&raw).unwrap_or_default()
}

pub fn save_custom_data_dir(
    app_config_dir: &Path,
    custom_dir: Option<&Path>,
) -> Result<(), DaylogError> {
    let custom_str = match custom_dir {
        Some(dir) => {
            let abs = normalize_path(dir)?;
            reject_icloud_path(&abs)?;
            reject_symlink(&abs)?;
            Some(abs.to_string_lossy().to_string())
        }
        None => None,
    };

    let cfg = AppConfig {
        custom_data_dir: custom_str,
    };
    let path = config_file_path(app_config_dir);
    reject_symlink(app_config_dir)?;
    reject_symlink(&path)?;
    let content = format!(
        "{}\n",
        serde_json::to_string_pretty(&cfg)
            .map_err(|e| DaylogError::Io(format!("序列化配置失败：{e}")))?
    );
    atomic_write_bytes(&path, content.as_bytes())
}

pub fn resolve_active_data_dir(app_config_dir: &Path) -> Result<ResolvedDataDir, DaylogError> {
    let default_data_dir = normalize_path(&default_data_dir_for(app_config_dir))?;

    if let Ok(env_dir) = std::env::var("DAYLOG_DATA_DIR") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            let abs = normalize_path(Path::new(trimmed))?;
            reject_icloud_path(&abs)?;
            let is_custom = abs != default_data_dir;
            return Ok(ResolvedDataDir {
                data_dir: abs,
                default_data_dir,
                is_custom,
            });
        }
    }

    let cfg = load_app_config(app_config_dir);
    if let Some(custom) = cfg.custom_data_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let abs = normalize_path(Path::new(custom))?;
        reject_icloud_path(&abs)?;
        let is_custom = abs != default_data_dir;
        return Ok(ResolvedDataDir {
            data_dir: abs,
            default_data_dir,
            is_custom,
        });
    }

    reject_icloud_path(&default_data_dir)?;
    Ok(ResolvedDataDir {
        data_dir: default_data_dir.clone(),
        default_data_dir,
        is_custom: false,
    })
}

pub fn normalize_path(path: &Path) -> Result<PathBuf, DaylogError> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        let cwd = std::env::current_dir()
            .map_err(|e| DaylogError::Io(format!("无法获取当前目录：{e}")))?;
        Ok(cwd.join(path))
    }
}
