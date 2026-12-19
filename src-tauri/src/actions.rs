use std::collections::HashSet;

use serde_json::Value;

use crate::model::{
    DayMeta, DaylogError, DaylogStore, LogEntry, PeriodKey, TodoItem, TodoRecurrence,
    WorkoutSession, WorkoutSplit,
};
use crate::utils::{
    create_empty_store, extract_tags, is_calendar_date, is_valid_daylog_item, is_valid_workout_item,
    make_id, now_iso, today_date_key, trim_limit, validate_and_parse_backup_store,
    validate_settings, ItemKind,
};

pub struct ActionOutcome {
    pub next: DaylogStore,
    pub touched_months: HashSet<String>,
    pub sync_all_months: bool,
    pub is_import: bool,
}

fn require_text<'a>(value: Option<&'a Value>) -> Result<&'a str, DaylogError> {
    match value.and_then(Value::as_str) {
        Some(s) if !s.trim().is_empty() => Ok(s),
        _ => Err(DaylogError::Validation("缺少有效的内容或标识符".to_string())),
    }
}

fn clean_texts(value: Option<&Value>) -> Result<Vec<String>, DaylogError> {
    let Some(arr) = value.and_then(Value::as_array) else {
        return Err(DaylogError::Validation("请提供要保存的内容列表".to_string()));
    };
    if arr.is_empty() {
        return Err(DaylogError::Validation("请提供要保存的内容列表".to_string()));
    }
    let mut cleaned = Vec::with_capacity(arr.len());
    for item in arr {
        let text = require_text(Some(item))?;
        cleaned.push(trim_limit(text, 500));
    }
    Ok(cleaned)
}

fn require_date_and_period(
    date_val: Option<&Value>,
    period_val: Option<&Value>,
    err_msg: &str,
) -> Result<(String, PeriodKey), DaylogError> {
    let date = date_val
        .and_then(Value::as_str)
        .filter(|s| is_calendar_date(s))
        .ok_or_else(|| DaylogError::Validation(err_msg.to_string()))?;
    let period = period_val
        .and_then(Value::as_str)
        .and_then(PeriodKey::parse)
        .ok_or_else(|| DaylogError::Validation(err_msg.to_string()))?;
    Ok((date.to_string(), period))
}

fn month_key(date: &str) -> String {
    date.chars().take(7).collect()
}

pub fn apply_daylog_action(
    current: &DaylogStore,
    action: &Value,
) -> Result<ActionOutcome, DaylogError> {
    let Some(obj) = action.as_object() else {
        return Err(DaylogError::Validation("无效的操作请求".to_string()));
    };
    let Some(action_type) = obj.get("type").and_then(Value::as_str) else {
        return Err(DaylogError::Validation("无效的操作请求".to_string()));
    };

    let now = now_iso();
    let mut touched_months = HashSet::new();
    let mut sync_all_months = false;

    match action_type {
        "updateEntry" | "moveEntry" | "continueEntry" | "deleteEntry" | "updateTodo"
        | "setTodoRecurrence" | "toggleTodo" | "deleteTodo" => {
            require_text(obj.get("id"))?;
        }
        _ => {}
    }

    match action_type {
        "addEntries" => {
            let (date, period) =
                require_date_and_period(obj.get("date"), obj.get("period"), "无效的日期或时段")?;
            let source_todo_id = match obj.get("sourceTodoId") {
                None | Some(Value::Null) => None,
                other => Some(require_text(other)?.to_string()),
            };
            let cleaned = clean_texts(obj.get("texts"))?;
            let created: Vec<LogEntry> = cleaned
                .into_iter()
                .map(|text| {
                    let tags = extract_tags(&text);
                    LogEntry {
                        id: make_id("log"),
                        date: date.clone(),
                        period,
                        text,
                        tags,
                        created_at: now.clone(),
                        updated_at: now.clone(),
                        continued_from_id: None,
                        continuation_count: None,
                        source_todo_id: source_todo_id.clone(),
                    }
                })
                .collect();

            touched_months.insert(month_key(&date));
            let mut next = current.clone();
            next.updated_at = now;
            next.entries.extend(created);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "updateEntry" => {
            let id = require_text(obj.get("id"))?;
            let text = trim_limit(require_text(obj.get("text"))?, 500);
            let tags = extract_tags(&text);
            let mut next = current.clone();
            let mut changed = false;
            for entry in &mut next.entries {
                if entry.id == id {
                    changed = true;
                    touched_months.insert(month_key(&entry.date));
                    entry.text = text.clone();
                    entry.tags = tags.clone();
                    entry.updated_at = now.clone();
                }
            }
            if !changed {
                return Err(DaylogError::Validation("未找到要编辑的记录".to_string()));
            }
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "moveEntry" => {
            let id = require_text(obj.get("id"))?;
            let (date, period) = require_date_and_period(
                obj.get("date"),
                obj.get("period"),
                "无效的目标日期或时段",
            )?;
            let mut next = current.clone();
            let mut changed = false;
            for entry in &mut next.entries {
                if entry.id == id {
                    changed = true;
                    touched_months.insert(month_key(&entry.date));
                    touched_months.insert(month_key(&date));
                    entry.date = date.clone();
                    entry.period = period;
                    entry.updated_at = now.clone();
                }
            }
            if !changed {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "continueEntry" => {
            let id = require_text(obj.get("id"))?;
            let (target_date, target_period) = require_date_and_period(
                obj.get("targetDate"),
                obj.get("targetPeriod"),
                "无效的续记日期或时段",
            )?;
            let source = current
                .entries
                .iter()
                .find(|item| item.id == id)
                .ok_or_else(|| DaylogError::Validation("未找到要续记的记录".to_string()))?;
            let next_count = source.continuation_count.unwrap_or(1) + 1;
            let duplicated = LogEntry {
                id: make_id("log"),
                date: target_date.clone(),
                period: target_period,
                text: source.text.clone(),
                tags: source.tags.clone(),
                created_at: now.clone(),
                updated_at: now.clone(),
                continued_from_id: Some(source.id.clone()),
                continuation_count: Some(next_count),
                source_todo_id: source.source_todo_id.clone(),
            };
            touched_months.insert(month_key(&target_date));
            let mut next = current.clone();
            next.updated_at = now;
            next.entries.push(duplicated);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "deleteEntry" => {
            let id = require_text(obj.get("id"))?;
            let Some(target) = current.entries.iter().find(|item| item.id == id) else {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            };
            touched_months.insert(month_key(&target.date));
            let mut next = current.clone();
            next.updated_at = now;
            next.entries.retain(|item| item.id != id);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "restoreEntry" => {
            let Some(entry_val) = obj.get("entry") else {
                return Err(DaylogError::Validation("无法恢复无效记录".to_string()));
            };
            if !is_valid_daylog_item(entry_val, ItemKind::Entries) {
                return Err(DaylogError::Validation("无法恢复无效记录".to_string()));
            }
            let rec = entry_val.as_object().expect("validated object");
            let id = rec.get("id").and_then(Value::as_str).unwrap().to_string();
            if current.entries.iter().any(|item| item.id == id) {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            let date = rec.get("date").and_then(Value::as_str).unwrap().to_string();
            let period = PeriodKey::parse(rec.get("period").and_then(Value::as_str).unwrap())
                .expect("validated period");
            let raw_text = rec.get("text").and_then(Value::as_str).unwrap();
            let text = trim_limit(raw_text, 500);
            let tags = extract_tags(raw_text);
            let created_at = rec
                .get("createdAt")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let updated_at = rec
                .get("updatedAt")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let continued_from_id = rec
                .get("continuedFromId")
                .and_then(Value::as_str)
                .map(ToString::to_string);
            let continuation_count = rec
                .get("continuationCount")
                .and_then(Value::as_u64)
                .filter(|c| *c >= 1);
            let source_todo_id = rec
                .get("sourceTodoId")
                .and_then(Value::as_str)
                .map(ToString::to_string);

            touched_months.insert(month_key(&date));
            let mut next = current.clone();
            next.updated_at = now;
            next.entries.push(LogEntry {
                id,
                date,
                period,
                text,
                tags,
                created_at,
                updated_at,
                continued_from_id,
                continuation_count,
                source_todo_id,
            });
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "setReflection" => {
            let date = obj
                .get("date")
                .and_then(Value::as_str)
                .filter(|s| is_calendar_date(s))
                .ok_or_else(|| DaylogError::Validation("日期或今日一句无效".to_string()))?;
            let reflection_raw = obj
                .get("reflection")
                .and_then(Value::as_str)
                .ok_or_else(|| DaylogError::Validation("日期或今日一句无效".to_string()))?;
            let reflection = trim_limit(reflection_raw, 600);
            let mut next = current.clone();
            if reflection.is_empty() {
                next.days.remove(date);
            } else {
                next.days.insert(
                    date.to_string(),
                    DayMeta {
                        reflection,
                        updated_at: now.clone(),
                    },
                );
            }
            touched_months.insert(month_key(date));
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "addTodo" => {
            let recurrence = match obj.get("recurrence") {
                None => None,
                Some(v) => match v.as_str().and_then(TodoRecurrence::parse) {
                    Some(r) => Some(r),
                    None => {
                        return Err(DaylogError::Validation("无效的待办循环周期".to_string()));
                    }
                },
            };
            let cleaned = clean_texts(obj.get("texts"))?;
            let mut created: Vec<TodoItem> = cleaned
                .into_iter()
                .map(|text| {
                    let tags = extract_tags(&text);
                    TodoItem {
                        id: make_id("todo"),
                        text,
                        done: false,
                        created_at: now.clone(),
                        completed_at: None,
                        logged_count: 0,
                        tags,
                        recurrence,
                        last_completed_date: recurrence.map(|_| None),
                    }
                })
                .collect();
            let mut next = current.clone();
            next.updated_at = now;
            created.extend(next.todos);
            next.todos = created;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "updateTodo" => {
            let id = require_text(obj.get("id"))?;
            let text = trim_limit(require_text(obj.get("text"))?, 500);
            let tags = extract_tags(&text);
            let mut next = current.clone();
            let mut found = false;
            for item in &mut next.todos {
                if item.id == id {
                    found = true;
                    item.text = text.clone();
                    item.tags = tags.clone();
                }
            }
            if !found {
                return Err(DaylogError::Validation("未找到要编辑的待办".to_string()));
            }
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "setTodoRecurrence" => {
            let id = require_text(obj.get("id"))?;
            let recurrence = match obj.get("recurrence") {
                Some(Value::Null) => None,
                Some(v) => match v.as_str().and_then(TodoRecurrence::parse) {
                    Some(r) => Some(r),
                    None => {
                        return Err(DaylogError::Validation("无效的待办循环周期".to_string()));
                    }
                },
                None => {
                    return Err(DaylogError::Validation("无效的待办循环周期".to_string()));
                }
            };
            let mut next = current.clone();
            let mut found = false;
            for item in &mut next.todos {
                if item.id == id {
                    found = true;
                    item.done = false;
                    item.completed_at = None;
                    item.recurrence = recurrence;
                    item.last_completed_date = recurrence.map(|_| None);
                }
            }
            if !found {
                return Err(DaylogError::Validation("未找到要更新的待办".to_string()));
            }
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "toggleTodo" => {
            let id = require_text(obj.get("id"))?;
            let explicit_done = match obj.get("done") {
                None => None,
                Some(v) => match v.as_bool() {
                    Some(b) => Some(b),
                    None => return Err(DaylogError::Validation("无效的待办状态".to_string())),
                },
            };
            let target_date = match obj.get("date") {
                None => today_date_key(),
                Some(v) => match v.as_str().filter(|s| is_calendar_date(s)) {
                    Some(d) => d.to_string(),
                    None => return Err(DaylogError::Validation("无效的完成日期".to_string())),
                },
            };
            let mut next = current.clone();
            for item in &mut next.todos {
                if item.id != id {
                    continue;
                }
                if item.is_daily() {
                    let done_today = item.last_completed_str() == Some(target_date.as_str());
                    let next_done = explicit_done.unwrap_or(!done_today);
                    item.done = false;
                    item.last_completed_date =
                        Some(if next_done { Some(target_date.clone()) } else { None });
                    item.completed_at = if next_done { Some(now.clone()) } else { None };
                } else {
                    let next_done = explicit_done.unwrap_or(!item.done);
                    item.done = next_done;
                    item.completed_at = if next_done { Some(now.clone()) } else { None };
                }
            }
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "deleteTodo" => {
            let id = require_text(obj.get("id"))?;
            let mut next = current.clone();
            next.updated_at = now;
            next.todos.retain(|item| item.id != id);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "restoreTodo" => {
            let Some(todo_val) = obj.get("todo") else {
                return Err(DaylogError::Validation("无法恢复无效待办".to_string()));
            };
            if !is_valid_daylog_item(todo_val, ItemKind::Todos) {
                return Err(DaylogError::Validation("无法恢复无效待办".to_string()));
            }
            let rec = todo_val.as_object().expect("validated object");
            let id = rec.get("id").and_then(Value::as_str).unwrap().to_string();
            if current.todos.iter().any(|item| item.id == id) {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            let raw_text = rec.get("text").and_then(Value::as_str).unwrap();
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
            let restored = TodoItem {
                id,
                text: trim_limit(raw_text, 500),
                done: if recurrence.is_some() {
                    false
                } else {
                    rec.get("done").and_then(Value::as_bool).unwrap_or(false)
                },
                created_at: rec
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .map(ToString::to_string)
                    .unwrap_or_else(|| now.clone()),
                completed_at: rec
                    .get("completedAt")
                    .and_then(Value::as_str)
                    .map(ToString::to_string),
                logged_count: rec.get("loggedCount").and_then(Value::as_u64).unwrap_or(0),
                tags: extract_tags(raw_text),
                recurrence,
                last_completed_date: recurrence.map(|_| last_completed_date_val),
            };
            let mut next = current.clone();
            next.updated_at = now;
            next.todos.insert(0, restored);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "clearCompletedTodos" => {
            let mut next = current.clone();
            next.updated_at = now;
            next.todos.retain(|item| item.is_daily() || !item.done);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "reorderTodos" => {
            let group = match obj.get("group").and_then(Value::as_str) {
                Some("daily") => "daily",
                Some("normal") => "normal",
                _ => return Err(DaylogError::Validation("无效的待办排序分组".to_string())),
            };
            let Some(raw_ids) = obj.get("orderedIds").and_then(Value::as_array) else {
                return Err(DaylogError::Validation("缺少有效的待办排序列表".to_string()));
            };
            if raw_ids.is_empty() {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            let mut ordered_ids: Vec<String> = Vec::with_capacity(raw_ids.len());
            let mut seen = HashSet::new();
            for item in raw_ids {
                let id = require_text(Some(item))?.trim().to_string();
                if !seen.insert(id.clone()) {
                    return Err(DaylogError::Validation("待办排序列表存在重复 ID".to_string()));
                }
                ordered_ids.push(id);
            }

            let mut positions: Vec<usize> = Vec::with_capacity(ordered_ids.len());
            let mut item_by_id: std::collections::HashMap<String, TodoItem> =
                std::collections::HashMap::with_capacity(ordered_ids.len());
            for (idx, todo) in current.todos.iter().enumerate() {
                if !seen.contains(&todo.id) {
                    continue;
                }
                let in_group = if group == "daily" {
                    todo.is_daily()
                } else {
                    !todo.is_daily() && !todo.done
                };
                if !in_group {
                    return Err(DaylogError::Validation("不支持跨分组拖拽排序".to_string()));
                }
                positions.push(idx);
                item_by_id.insert(todo.id.clone(), todo.clone());
            }
            if positions.len() != ordered_ids.len() {
                return Err(DaylogError::Validation("待办排序列表包含无效条目".to_string()));
            }

            let mut next = current.clone();
            let mut changed = false;
            for (slot, id) in positions.into_iter().zip(ordered_ids.into_iter()) {
                if next.todos[slot].id != id {
                    changed = true;
                }
                next.todos[slot] = item_by_id.remove(&id).expect("validated id");
            }
            if changed {
                next.updated_at = now;
            }
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "setWorkout" => {
            let date = obj
                .get("date")
                .and_then(Value::as_str)
                .filter(|s| is_calendar_date(s))
                .ok_or_else(|| DaylogError::Validation("无效的训练日期".to_string()))?
                .to_string();
            let split = obj
                .get("split")
                .and_then(Value::as_str)
                .and_then(WorkoutSplit::parse)
                .ok_or_else(|| DaylogError::Validation("无效的训练主项".to_string()))?;
            let note_override: Option<Option<String>> = match obj.get("note") {
                None => None,
                Some(Value::Null) => Some(None),
                Some(Value::String(raw)) => {
                    let trimmed = trim_limit(raw, 300);
                    Some((!trimmed.is_empty()).then_some(trimmed))
                }
                Some(_) => return Err(DaylogError::Validation("训练备注格式无效".to_string())),
            };

            let mut next = current.clone();
            if let Some(existing) = next.workouts.iter_mut().find(|item| item.date == date) {
                existing.split = split;
                if let Some(next_note) = note_override {
                    existing.note = next_note;
                }
                existing.updated_at = now.clone();
            } else {
                next.workouts.push(WorkoutSession {
                    id: make_id("workout"),
                    date: date.clone(),
                    split,
                    note: note_override.flatten(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                });
            }
            next.workouts.sort_by(|a, b| b.date.cmp(&a.date));
            touched_months.insert(month_key(&date));
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "deleteWorkout" => {
            let date = obj
                .get("date")
                .and_then(Value::as_str)
                .filter(|s| is_calendar_date(s))
                .ok_or_else(|| DaylogError::Validation("无效的训练日期".to_string()))?;
            let before = current.workouts.len();
            let mut next = current.clone();
            next.workouts.retain(|item| item.date != date);
            if next.workouts.len() == before {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            touched_months.insert(month_key(date));
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "restoreWorkout" => {
            let Some(workout_val) = obj.get("workout") else {
                return Err(DaylogError::Validation("无法恢复无效训练记录".to_string()));
            };
            if !is_valid_workout_item(workout_val) {
                return Err(DaylogError::Validation("无法恢复无效训练记录".to_string()));
            }
            let rec = workout_val.as_object().expect("validated object");
            let id = rec
                .get("id")
                .and_then(Value::as_str)
                .unwrap()
                .trim()
                .to_string();
            let date = rec.get("date").and_then(Value::as_str).unwrap().to_string();
            if current.workouts.iter().any(|item| item.id == id) {
                return Ok(ActionOutcome {
                    next: current.clone(),
                    touched_months,
                    sync_all_months,
                    is_import: false,
                });
            }
            if current.workouts.iter().any(|item| item.date == date) {
                return Err(DaylogError::Validation("该日期已有其他训练记录".to_string()));
            }
            let split = WorkoutSplit::parse(rec.get("split").and_then(Value::as_str).unwrap())
                .expect("validated split");
            let note = rec
                .get("note")
                .and_then(Value::as_str)
                .map(|s| trim_limit(s, 300))
                .filter(|s| !s.is_empty());
            let created_at = rec
                .get("createdAt")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());
            let updated_at = rec
                .get("updatedAt")
                .and_then(Value::as_str)
                .map(ToString::to_string)
                .unwrap_or_else(|| now.clone());

            touched_months.insert(month_key(&date));
            let mut next = current.clone();
            next.workouts.push(WorkoutSession {
                id,
                date,
                split,
                note,
                created_at,
                updated_at,
            });
            next.workouts.sort_by(|a, b| b.date.cmp(&a.date));
            next.updated_at = now;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "logTodoToPeriod" => {
            let todo_id = require_text(obj.get("todoId"))?;
            let mark_done = match obj.get("markDone") {
                None => false,
                Some(v) => match v.as_bool() {
                    Some(b) => b,
                    None => return Err(DaylogError::Validation("无效的完成标记".to_string())),
                },
            };
            let (date, period) = require_date_and_period(
                obj.get("date"),
                obj.get("period"),
                "无效的记录日期或时段",
            )?;
            let target = current
                .todos
                .iter()
                .find(|item| item.id == todo_id)
                .ok_or_else(|| DaylogError::Validation("未找到对应待办".to_string()))?;
            let is_daily = target.is_daily();
            let next_count = target.logged_count + 1;
            let entry = LogEntry {
                id: make_id("log"),
                date: date.clone(),
                period,
                text: target.text.clone(),
                tags: target.tags.clone(),
                created_at: now.clone(),
                updated_at: now.clone(),
                continued_from_id: None,
                continuation_count: (!is_daily && next_count > 1).then_some(next_count),
                source_todo_id: Some(target.id.clone()),
            };

            let mut next = current.clone();
            for item in &mut next.todos {
                if item.id != todo_id {
                    continue;
                }
                item.logged_count = next_count;
                if is_daily {
                    let should_advance = mark_done
                        && item
                            .last_completed_str()
                            .is_none_or(|prev| prev < date.as_str());
                    item.done = false;
                    if should_advance {
                        item.last_completed_date = Some(Some(date.clone()));
                        item.completed_at = Some(now.clone());
                    } else if item.last_completed_date.is_none() {
                        item.last_completed_date = Some(None);
                    }
                } else {
                    let next_done = if mark_done { true } else { item.done };
                    item.done = next_done;
                    item.completed_at = if next_done {
                        item.completed_at.clone().or_else(|| Some(now.clone()))
                    } else {
                        None
                    };
                }
            }
            touched_months.insert(month_key(&date));
            next.updated_at = now;
            next.entries.push(entry);
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "updateSettings" => {
            let settings_val = obj.get("settings").unwrap_or(&Value::Null);
            let next_settings = validate_settings(settings_val, &current.settings)?;
            sync_all_months =
                next_settings.auto_mirror_markdown && !current.settings.auto_mirror_markdown;
            let mut next = current.clone();
            next.updated_at = now;
            next.settings = next_settings;
            Ok(ActionOutcome {
                next,
                touched_months,
                sync_all_months,
                is_import: false,
            })
        }

        "importStore" => {
            let raw_store = obj.get("store").unwrap_or(&Value::Null);
            let imported = validate_and_parse_backup_store(raw_store)?;
            Ok(ActionOutcome {
                next: imported,
                touched_months,
                sync_all_months: true,
                is_import: true,
            })
        }

        "resetStore" => {
            let mut empty = create_empty_store(Some(now));
            empty.settings = current.settings.clone();
            Ok(ActionOutcome {
                next: empty,
                touched_months,
                sync_all_months: true,
                is_import: false,
            })
        }

        _ => Err(DaylogError::Validation("不支持的操作类型".to_string())),
    }
}
