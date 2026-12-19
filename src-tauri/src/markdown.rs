use std::collections::BTreeSet;

use crate::model::{DaylogStore, LogEntry, PeriodKey, WorkoutSession};
use crate::utils::{get_recent_week_keys, is_calendar_date, today_date_key, weekday_label};

pub fn format_day_markdown(
    date_key: &str,
    entries: &[LogEntry],
    reflection: &str,
    workout: Option<&WorkoutSession>,
) -> String {
    let day_entries: Vec<&LogEntry> = entries.iter().filter(|item| item.date == date_key).collect();
    let weekday = weekday_label(date_key);
    let mut lines = vec![format!("## {date_key}（{weekday}）"), String::new()];

    for period in PeriodKey::ORDER {
        lines.push(format!("### {}", period.label()));
        let list: Vec<&LogEntry> = day_entries
            .iter()
            .copied()
            .filter(|item| item.period == period)
            .collect();
        if list.is_empty() {
            lines.push("—".to_string());
        } else {
            for (index, item) in list.iter().enumerate() {
                let suffix = match item.continuation_count {
                    Some(count) if count > 1 => format!("（延续第 {count} 次）"),
                    _ => String::new(),
                };
                lines.push(format!("{}. {}{}", index + 1, item.text, suffix));
            }
        }
        lines.push(String::new());
    }

    if let Some(session) = workout {
        let note = session
            .note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let label = match note {
            Some(text) => format!("{}（{text}）", session.split.label()),
            None => session.split.label().to_string(),
        };
        lines.push(format!("> 今日训练：{label}"));
        lines.push(String::new());
    }

    let trimmed = reflection.trim();
    if !trimmed.is_empty() {
        lines.push(format!("> 今日一句：{trimmed}"));
        lines.push(String::new());
    }

    lines.join("\n").trim_end().to_string()
}

pub fn format_range_markdown(
    date_keys: &[String],
    store: &DaylogStore,
    heading: Option<&str>,
) -> String {
    let blocks: Vec<String> = date_keys
        .iter()
        .filter(|date_key| {
            let has_entries = store.entries.iter().any(|item| item.date == **date_key);
            let has_reflection = store
                .days
                .get(date_key.as_str())
                .is_some_and(|meta| !meta.reflection.trim().is_empty());
            let has_workout = store.workouts.iter().any(|item| item.date == **date_key);
            has_entries || has_reflection || has_workout
        })
        .map(|date_key| {
            let reflection = store
                .days
                .get(date_key.as_str())
                .map(|m| m.reflection.as_str())
                .unwrap_or("");
            let workout = store
                .workouts
                .iter()
                .find(|item| item.date == **date_key);
            format_day_markdown(date_key, &store.entries, reflection, workout)
        })
        .collect();

    if blocks.is_empty() {
        return match heading {
            Some(h) => format!("# {h}\n\n暂无记录"),
            None => "暂无记录".to_string(),
        };
    }

    let body = blocks.join("\n\n---\n\n");
    match heading {
        Some(h) => format!("# {h}\n\n{body}"),
        None => body,
    }
}

pub fn build_export_content(
    store: &DaylogStore,
    format: &str,
    date_param: Option<&str>,
) -> (String, String) {
    let date_key = date_param
        .filter(|d| is_calendar_date(d))
        .map(ToString::to_string)
        .unwrap_or_else(today_date_key);

    match format {
        "markdown-day" => {
            let reflection = store
                .days
                .get(&date_key)
                .map(|m| m.reflection.as_str())
                .unwrap_or("");
            let workout = store.workouts.iter().find(|item| item.date == date_key);
            let md = format_day_markdown(&date_key, &store.entries, reflection, workout);
            (format!("daylog-{date_key}.md"), format!("{md}\n"))
        }
        "markdown-week" => {
            let keys = get_recent_week_keys(&date_key);
            let heading = format!("近 7 日工作手账（截至 {date_key}）");
            let md = format_range_markdown(&keys, store, Some(&heading));
            (format!("daylog-week-{date_key}.md"), format!("{md}\n"))
        }
        "markdown-all" => {
            let mut date_set = BTreeSet::new();
            for item in &store.entries {
                date_set.insert(item.date.clone());
            }
            for (key, meta) in &store.days {
                if !meta.reflection.trim().is_empty() {
                    date_set.insert(key.clone());
                }
            }
            for workout in &store.workouts {
                date_set.insert(workout.date.clone());
            }
            let sorted: Vec<String> = date_set.into_iter().rev().collect();
            let md = format_range_markdown(&sorted, store, Some("Daylog 全部工作手账"));
            (format!("daylog-all-{date_key}.md"), format!("{md}\n"))
        }
        _ => {
            let json = serde_json::to_string_pretty(store).unwrap_or_else(|_| "{}".to_string());
            (format!("daylog-backup-{date_key}.json"), format!("{json}\n"))
        }
    }
}
