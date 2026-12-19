export type PeriodKey = "morning" | "afternoon" | "evening"
export type TodoRecurrence = "daily"
export type TodoSortGroup = "daily" | "normal"
export type WorkoutSplit = "chest" | "back" | "legs"

export interface WorkoutSession {
  id: string
  date: string
  split: WorkoutSplit
  note?: string | null
  createdAt: string
  updatedAt: string
}

export interface DaylogSettings {
  afternoonStartHour: number
  eveningStartHour: number
  autoMirrorMarkdown: boolean
  showReflection: boolean
  promptLogOnTodoDone: boolean
}

export interface TodoItem {
  id: string
  text: string
  done: boolean
  createdAt: string
  completedAt: string | null
  loggedCount: number
  tags: string[]
  recurrence?: TodoRecurrence
  lastCompletedDate?: string | null
}

export interface LogEntry {
  id: string
  date: string
  period: PeriodKey
  text: string
  tags: string[]
  createdAt: string
  updatedAt: string
  continuedFromId?: string | null
  continuationCount?: number
  sourceTodoId?: string | null
}

export interface DayMeta {
  reflection: string
  updatedAt: string
}

export interface DaylogStore {
  schemaVersion: 1
  updatedAt: string
  settings: DaylogSettings
  todos: TodoItem[]
  entries: LogEntry[]
  days: Record<string, DayMeta>
  workouts: WorkoutSession[]
}

export interface DaylogPayload {
  store: DaylogStore
  dataDir: string
  defaultDataDir: string
  isCustomDataDir: boolean
  storagePath: string
  markdownDir: string
  backupCreated?: boolean
  warning?: string
}

export type DaylogExportFormat =
  | "json"
  | "markdown-day"
  | "markdown-week"
  | "markdown-all"

export interface DaylogExportResult {
  saved: boolean
  path?: string
  filename: string
}

export type DaylogAction =
  | {
      type: "addEntries"
      date: string
      period: PeriodKey
      texts: string[]
      sourceTodoId?: string | null
    }
  | {
      type: "updateEntry"
      id: string
      text: string
    }
  | {
      type: "moveEntry"
      id: string
      date: string
      period: PeriodKey
    }
  | {
      type: "continueEntry"
      id: string
      targetDate: string
      targetPeriod: PeriodKey
    }
  | {
      type: "deleteEntry"
      id: string
    }
  | {
      type: "restoreEntry"
      entry: LogEntry
    }
  | {
      type: "setReflection"
      date: string
      reflection: string
    }
  | {
      type: "addTodo"
      texts: string[]
      recurrence?: TodoRecurrence
    }
  | {
      type: "updateTodo"
      id: string
      text: string
    }
  | {
      type: "setTodoRecurrence"
      id: string
      recurrence: TodoRecurrence | null
    }
  | {
      type: "toggleTodo"
      id: string
      done?: boolean
      date?: string
    }
  | {
      type: "deleteTodo"
      id: string
    }
  | {
      type: "restoreTodo"
      todo: TodoItem
    }
  | {
      type: "clearCompletedTodos"
    }
  | {
      type: "reorderTodos"
      group: TodoSortGroup
      orderedIds: string[]
    }
  | {
      type: "setWorkout"
      date: string
      split: WorkoutSplit
      note?: string | null
    }
  | {
      type: "deleteWorkout"
      date: string
    }
  | {
      type: "restoreWorkout"
      workout: WorkoutSession
    }
  | {
      type: "logTodoToPeriod"
      todoId: string
      date: string
      period: PeriodKey
      markDone?: boolean
    }
  | {
      type: "updateSettings"
      settings: Partial<DaylogSettings>
    }
  | {
      type: "importStore"
      store: unknown
    }
  | {
      type: "resetStore"
    }
