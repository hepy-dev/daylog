use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PeriodKey {
    Morning,
    Afternoon,
    Evening,
}

impl PeriodKey {
    pub const ORDER: [PeriodKey; 3] = [PeriodKey::Morning, PeriodKey::Afternoon, PeriodKey::Evening];

    pub fn label(self) -> &'static str {
        match self {
            PeriodKey::Morning => "早上",
            PeriodKey::Afternoon => "下午",
            PeriodKey::Evening => "晚上",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "morning" => Some(PeriodKey::Morning),
            "afternoon" => Some(PeriodKey::Afternoon),
            "evening" => Some(PeriodKey::Evening),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TodoRecurrence {
    Daily,
}

impl TodoRecurrence {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "daily" => Some(TodoRecurrence::Daily),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkoutSplit {
    Chest,
    Back,
    Legs,
}

impl WorkoutSplit {
    pub fn label(self) -> &'static str {
        match self {
            WorkoutSplit::Chest => "胸",
            WorkoutSplit::Back => "背",
            WorkoutSplit::Legs => "腿",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "chest" => Some(WorkoutSplit::Chest),
            "back" => Some(WorkoutSplit::Back),
            "legs" => Some(WorkoutSplit::Legs),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkoutSession {
    pub id: String,
    pub date: String,
    pub split: WorkoutSplit,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaylogSettings {
    pub afternoon_start_hour: i32,
    pub evening_start_hour: i32,
    pub auto_mirror_markdown: bool,
    pub show_reflection: bool,
    pub prompt_log_on_todo_done: bool,
}

impl Default for DaylogSettings {
    fn default() -> Self {
        Self {
            afternoon_start_hour: 12,
            evening_start_hour: 18,
            auto_mirror_markdown: true,
            show_reflection: true,
            prompt_log_on_todo_done: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub logged_count: u64,
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recurrence: Option<TodoRecurrence>,
    /// None = omit key (normal todo); Some(None) = null (daily todo not yet completed); Some(Some(date)) = date string.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_completed_date: Option<Option<String>>,
}

impl TodoItem {
    pub fn is_daily(&self) -> bool {
        self.recurrence == Some(TodoRecurrence::Daily)
    }

    pub fn last_completed_str(&self) -> Option<&str> {
        self.last_completed_date.as_ref().and_then(|inner| inner.as_deref())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: String,
    pub date: String,
    pub period: PeriodKey,
    pub text: String,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub continued_from_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub continuation_count: Option<u64>,
    #[serde(default)]
    pub source_todo_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayMeta {
    pub reflection: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaylogStore {
    pub schema_version: u32,
    pub updated_at: String,
    pub settings: DaylogSettings,
    pub todos: Vec<TodoItem>,
    pub entries: Vec<LogEntry>,
    pub days: BTreeMap<String, DayMeta>,
    #[serde(default)]
    pub workouts: Vec<WorkoutSession>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaylogPayload {
    pub store: DaylogStore,
    pub data_dir: String,
    pub default_data_dir: String,
    pub is_custom_data_dir: bool,
    pub storage_path: String,
    pub markdown_dir: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_created: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    pub filename: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaylogError {
    Validation(String),
    Io(String),
}

impl std::fmt::Display for DaylogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DaylogError::Validation(msg) | DaylogError::Io(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for DaylogError {}
