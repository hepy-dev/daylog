import type {
  DaylogSettings,
  DaylogStore,
  LogEntry,
  PeriodKey,
  TodoItem,
  TodoRecurrence,
  WorkoutSession,
  WorkoutSplit,
} from "./types"

export const PERIOD_ORDER: PeriodKey[] = ["morning", "afternoon", "evening"]

export const PERIOD_LABELS: Record<PeriodKey, string> = {
  morning: "早上",
  afternoon: "下午",
  evening: "晚上",
}

export const WORKOUT_SPLIT_ORDER: WorkoutSplit[] = ["chest", "back", "legs"]

export const WORKOUT_SPLIT_LABELS: Record<WorkoutSplit, string> = {
  chest: "胸",
  back: "背",
  legs: "腿",
}

export const DEFAULT_SETTINGS: DaylogSettings = {
  afternoonStartHour: 12,
  eveningStartHour: 18,
  autoMirrorMarkdown: true,
  showReflection: true,
  promptLogOnTodoDone: true,
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

export function createEmptyStore(nowIso = new Date().toISOString()): DaylogStore {
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    settings: { ...DEFAULT_SETTINGS },
    todos: [],
    entries: [],
    days: {},
    workouts: [],
  }
}

export function isValidDateKey(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

export function isValidPeriod(value: unknown): value is PeriodKey {
  return value === "morning" || value === "afternoon" || value === "evening"
}

export function isValidTodoRecurrence(value: unknown): value is TodoRecurrence {
  return value === "daily"
}

export function isValidWorkoutSplit(value: unknown): value is WorkoutSplit {
  return value === "chest" || value === "back" || value === "legs"
}

export function getWorkoutByDate(
  workouts: WorkoutSession[] | undefined,
  dateKey: string
): WorkoutSession | null {
  if (!workouts) return null
  return workouts.find((item) => item.date === dateKey) ?? null
}

export function moveItemInOrder(
  ids: string[],
  activeId: string,
  overId: string,
  position: "before" | "after"
): string[] {
  if (activeId === overId) return ids
  const activeIdx = ids.indexOf(activeId)
  const overIdx = ids.indexOf(overId)
  if (activeIdx < 0 || overIdx < 0) return ids
  const remaining = ids.filter((id) => id !== activeId)
  const targetIdx = remaining.indexOf(overId)
  const insertAt = position === "after" ? targetIdx + 1 : targetIdx
  remaining.splice(insertAt, 0, activeId)
  return remaining
}

export interface WorkoutHeatmapCell {
  date: string
  split: WorkoutSplit | null
  isToday: boolean
  isFuture: boolean
}

export interface WorkoutStats {
  totalCount: number
  thisWeekCount: number
  thisMonthCount: number
  last30DaysCount: number
  allSplitCounts: Record<WorkoutSplit, number>
  last30SplitCounts: Record<WorkoutSplit, number>
  daysSinceSplit: Record<WorkoutSplit, { date: string; daysAgo: number } | null>
  heatmapCells: WorkoutHeatmapCell[]
}

export function computeWorkoutStats(
  workouts: WorkoutSession[] | undefined,
  todayKey: string
): WorkoutStats {
  const list = workouts ?? []
  const byDate = new Map<string, WorkoutSession>()
  for (const session of list) {
    byDate.set(session.date, session)
  }

  const todayDate = parseDateKey(todayKey)
  // Monday-based offset: Mon = 0 ... Sun = 6
  const mondayOffset = (todayDate.getDay() + 6) % 7
  const weekStartKey = shiftDateKey(todayKey, -mondayOffset)
  const weekEndKey = shiftDateKey(weekStartKey, 6)
  const monthPrefix = todayKey.slice(0, 7)
  const last30StartKey = shiftDateKey(todayKey, -29)

  const allSplitCounts: Record<WorkoutSplit, number> = {
    chest: 0,
    back: 0,
    legs: 0,
  }
  const last30SplitCounts: Record<WorkoutSplit, number> = {
    chest: 0,
    back: 0,
    legs: 0,
  }
  const latestSplitDate: Record<WorkoutSplit, string | null> = {
    chest: null,
    back: null,
    legs: null,
  }

  let thisWeekCount = 0
  let thisMonthCount = 0
  let last30DaysCount = 0

  for (const session of list) {
    allSplitCounts[session.split] += 1
    if (session.date >= weekStartKey && session.date <= weekEndKey) {
      thisWeekCount += 1
    }
    if (session.date.startsWith(monthPrefix)) {
      thisMonthCount += 1
    }
    if (session.date >= last30StartKey && session.date <= todayKey) {
      last30DaysCount += 1
      last30SplitCounts[session.split] += 1
    }
    if (session.date <= todayKey) {
      const prev = latestSplitDate[session.split]
      if (!prev || session.date > prev) {
        latestSplitDate[session.split] = session.date
      }
    }
  }

  const daysSinceSplit: WorkoutStats["daysSinceSplit"] = {
    chest: latestSplitDate.chest
      ? {
          date: latestSplitDate.chest,
          daysAgo: diffDateKeys(todayKey, latestSplitDate.chest),
        }
      : null,
    back: latestSplitDate.back
      ? {
          date: latestSplitDate.back,
          daysAgo: diffDateKeys(todayKey, latestSplitDate.back),
        }
      : null,
    legs: latestSplitDate.legs
      ? {
          date: latestSplitDate.legs,
          daysAgo: diffDateKeys(todayKey, latestSplitDate.legs),
        }
      : null,
  }

  const gridStartKey = shiftDateKey(weekStartKey, -11 * 7)
  const heatmapCells: WorkoutHeatmapCell[] = []
  for (let i = 0; i < 84; i++) {
    const date = shiftDateKey(gridStartKey, i)
    heatmapCells.push({
      date,
      split: byDate.get(date)?.split ?? null,
      isToday: date === todayKey,
      isFuture: date > todayKey,
    })
  }

  return {
    totalCount: list.length,
    thisWeekCount,
    thisMonthCount,
    last30DaysCount,
    allSplitCounts,
    last30SplitCounts,
    daysSinceSplit,
    heatmapCells,
  }
}

export function isDailyTodo(todo: Pick<TodoItem, "recurrence">): boolean {
  return todo.recurrence === "daily"
}

export function isTodoDoneOnDate(
  todo: Pick<TodoItem, "done" | "recurrence" | "lastCompletedDate">,
  dateKey: string
): boolean {
  if (todo.recurrence === "daily") {
    return todo.lastCompletedDate === dateKey
  }
  return todo.done
}

export function formatDateKey(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function parseDateKey(dateKey: string): Date {
  const [year, month, day] = dateKey.split("-").map(Number)
  return new Date(year, (month || 1) - 1, day || 1, 12, 0, 0, 0)
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const d = parseDateKey(dateKey)
  d.setDate(d.getDate() + deltaDays)
  return formatDateKey(d)
}

export function diffDateKeys(a: string, b: string): number {
  const msPerDay = 24 * 60 * 60 * 1000
  return Math.round(
    (parseDateKey(a).getTime() - parseDateKey(b).getTime()) / msPerDay
  )
}

export function formatShortDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-").map(Number)
  return `${m}.${d}`
}

export function formatHeadingDate(dateKey: string): string {
  const [, m, d] = dateKey.split("-").map(Number)
  const weekday = WEEKDAYS[parseDateKey(dateKey).getDay()] ?? ""
  return `${m} 月 ${d} 日 ${weekday}`
}

export function getRelativeDateLabel(
  dateKey: string,
  todayKey: string
): string {
  const diff = diffDateKeys(dateKey, todayKey)
  if (diff === 0) return "今天"
  if (diff === -1) return "昨天"
  if (diff === -2) return "前天"
  if (diff === 1) return "明天"
  return ""
}

export function getCurrentPeriod(
  now: Date = new Date(),
  settings: DaylogSettings = DEFAULT_SETTINGS
): PeriodKey {
  const hour = now.getHours()
  if (hour < settings.afternoonStartHour) return "morning"
  if (hour < settings.eveningStartHour) return "afternoon"
  return "evening"
}

export function getNextPeriodTarget(
  dateKey: string,
  period: PeriodKey
): { date: string; period: PeriodKey; label: string } {
  if (period === "morning") {
    return { date: dateKey, period: "afternoon", label: "下午" }
  }
  if (period === "afternoon") {
    return { date: dateKey, period: "evening", label: "晚上" }
  }
  return {
    date: shiftDateKey(dateKey, 1),
    period: "morning",
    label: "次日早上",
  }
}

export function extractTags(text: string): string[] {
  const found = new Set<string>()
  const regex = /(?:^|\s)#([\p{L}\p{N}_\-/]{1,24})/gu
  for (const match of text.matchAll(regex)) {
    const tag = match[1]?.trim()
    if (tag) found.add(tag)
  }
  return [...found]
}

export function parsePastedLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:\d+\s*[.、)）]\s*|[-*•·]\s+|\[[ xX]\]\s+)/, "")
        .trim()
    )
    .filter((line) => line.length > 0 && !/^[—–\-_]+$/.test(line))
}

export function formatPeriodRangeHint(
  period: PeriodKey,
  settings: DaylogSettings
): string {
  const pad = (h: number) => `${String(h).padStart(2, "0")}:00`
  if (period === "morning") return `00:00 – ${pad(settings.afternoonStartHour)}`
  if (period === "afternoon") {
    return `${pad(settings.afternoonStartHour)} – ${pad(settings.eveningStartHour)}`
  }
  return `${pad(settings.eveningStartHour)} – 24:00`
}

export function formatDayMarkdown(
  dateKey: string,
  entries: LogEntry[],
  reflection = "",
  workout: WorkoutSession | null = null
): string {
  const dayEntries = entries.filter((item) => item.date === dateKey)
  const weekday = WEEKDAYS[parseDateKey(dateKey).getDay()] ?? ""
  const lines: string[] = [`## ${dateKey}（${weekday}）`, ""]

  for (const period of PERIOD_ORDER) {
    lines.push(`### ${PERIOD_LABELS[period]}`)
    const list = dayEntries.filter((item) => item.period === period)
    if (list.length === 0) {
      lines.push("—")
    } else {
      list.forEach((item, index) => {
        const suffix =
          item.continuationCount && item.continuationCount > 1
            ? `（延续第 ${item.continuationCount} 次）`
            : ""
        lines.push(`${index + 1}. ${item.text}${suffix}`)
      })
    }
    lines.push("")
  }

  if (workout) {
    const note = workout.note?.trim()
    const detail = note
      ? `${WORKOUT_SPLIT_LABELS[workout.split]}（${note}）`
      : WORKOUT_SPLIT_LABELS[workout.split]
    lines.push(`> 今日训练：${detail}`, "")
  }

  const trimmed = reflection.trim()
  if (trimmed) {
    lines.push(`> 今日一句：${trimmed}`, "")
  }

  return lines.join("\n").trimEnd()
}

export function formatRangeMarkdown(
  dateKeys: string[],
  store: DaylogStore,
  heading?: string
): string {
  const workouts = store.workouts ?? []
  const blocks = dateKeys
    .filter((dateKey) => {
      const hasEntries = store.entries.some((item) => item.date === dateKey)
      const hasReflection = Boolean(store.days[dateKey]?.reflection?.trim())
      const hasWorkout = workouts.some((item) => item.date === dateKey)
      return hasEntries || hasReflection || hasWorkout
    })
    .map((dateKey) =>
      formatDayMarkdown(
        dateKey,
        store.entries,
        store.days[dateKey]?.reflection ?? "",
        getWorkoutByDate(workouts, dateKey)
      )
    )

  if (blocks.length === 0) {
    return heading ? `# ${heading}\n\n暂无记录` : "暂无记录"
  }

  return heading ? `# ${heading}\n\n${blocks.join("\n\n---\n\n")}` : blocks.join("\n\n---\n\n")
}

export function getRecentWeekKeys(anchorDateKey: string): string[] {
  const keys: string[] = []
  for (let i = 0; i < 7; i++) {
    keys.push(shiftDateKey(anchorDateKey, -i))
  }
  return keys
}

export function getDateRailBuckets(
  store: Pick<DaylogStore, "entries" | "days"> & {
    workouts?: WorkoutSession[]
  },
  todayKey: string,
  selectedDate: string
): { recentDates: string[]; olderDates: string[] } {
  const workouts = store.workouts ?? []
  const futureSet = new Set<string>()
  for (const entry of store.entries) {
    if (entry.date > todayKey) futureSet.add(entry.date)
  }
  for (const [dateKey, meta] of Object.entries(store.days)) {
    if (meta.reflection.trim() && dateKey > todayKey) {
      futureSet.add(dateKey)
    }
  }
  for (const workout of workouts) {
    if (workout.date > todayKey) futureSet.add(workout.date)
  }
  if (selectedDate > todayKey) {
    futureSet.add(selectedDate)
  }

  const futureDates = [...futureSet].sort((a, b) => b.localeCompare(a))
  const recentDates = [...futureDates, ...getRecentWeekKeys(todayKey)]
  const recentSet = new Set(recentDates)

  const olderSet = new Set<string>()
  for (const entry of store.entries) {
    if (!recentSet.has(entry.date)) olderSet.add(entry.date)
  }
  for (const [dateKey, meta] of Object.entries(store.days)) {
    if (meta.reflection.trim() && !recentSet.has(dateKey)) {
      olderSet.add(dateKey)
    }
  }
  for (const workout of workouts) {
    if (!recentSet.has(workout.date)) olderSet.add(workout.date)
  }
  if (!recentSet.has(selectedDate)) {
    olderSet.add(selectedDate)
  }

  return {
    recentDates,
    olderDates: [...olderSet].sort((a, b) => b.localeCompare(a)),
  }
}

export function normalizeSettings(input: Partial<DaylogSettings> | undefined): DaylogSettings {
  const rawAfternoon = Number(input?.afternoonStartHour)
  const afternoonStartHour =
    Number.isInteger(rawAfternoon) && rawAfternoon >= 9 && rawAfternoon <= 15
      ? rawAfternoon
      : DEFAULT_SETTINGS.afternoonStartHour

  const rawEvening = Number(input?.eveningStartHour)
  const minEvening = Math.max(15, afternoonStartHour + 2)
  const eveningStartHour =
    Number.isInteger(rawEvening) && rawEvening >= minEvening && rawEvening <= 23
      ? rawEvening
      : Math.max(minEvening, DEFAULT_SETTINGS.eveningStartHour)

  return {
    afternoonStartHour,
    eveningStartHour,
    autoMirrorMarkdown:
      typeof input?.autoMirrorMarkdown === "boolean"
        ? input.autoMirrorMarkdown
        : DEFAULT_SETTINGS.autoMirrorMarkdown,
    showReflection:
      typeof input?.showReflection === "boolean"
        ? input.showReflection
        : DEFAULT_SETTINGS.showReflection,
    promptLogOnTodoDone:
      typeof input?.promptLogOnTodoDone === "boolean"
        ? input.promptLogOnTodoDone
        : DEFAULT_SETTINGS.promptLogOnTodoDone,
  }
}

export class DaylogValidationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function isCalendarDate(value: unknown): value is string {
  return isValidDateKey(value) && formatDateKey(parseDateKey(value)) === value
}

export function validateSettings(value: unknown, current = DEFAULT_SETTINGS) {
  if (!isRecord(value)) throw new DaylogValidationError("设置格式无效")
  for (const [key, setting] of Object.entries(value)) {
    if (!Object.hasOwn(current, key) || typeof current[key as keyof DaylogSettings] !== typeof setting) {
      throw new DaylogValidationError("设置项或类型无效")
    }
  }
  const merged = { ...current, ...value }
  const normalized = normalizeSettings(merged)
  if (normalized.afternoonStartHour !== merged.afternoonStartHour ||
      normalized.eveningStartHour !== merged.eveningStartHour) {
    throw new DaylogValidationError("时段分界无效")
  }
  return normalized
}

function validTimestamp(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value))
}

function validCount(value: unknown, min: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min
}

export function isValidDaylogItem(item: unknown, kind: "entries" | "todos") {
  if (
    !isRecord(item) ||
    typeof item.id !== "string" || !item.id.trim() ||
    typeof item.text !== "string" || !item.text.trim() || item.text.trim().length > 500 ||
    (item.createdAt !== undefined && !validTimestamp(item.createdAt)) ||
    (item.tags !== undefined &&
      (!Array.isArray(item.tags) || item.tags.some((tag) => typeof tag !== "string")))
  ) {
    return false
  }
  if (kind === "todos") {
    return (
      (item.done === undefined || typeof item.done === "boolean") &&
      (item.completedAt == null || validTimestamp(item.completedAt)) &&
      (item.loggedCount === undefined || validCount(item.loggedCount, 0)) &&
      (item.recurrence == null || isValidTodoRecurrence(item.recurrence)) &&
      (item.lastCompletedDate == null || isCalendarDate(item.lastCompletedDate))
    )
  }
  return (
    isCalendarDate(item.date) && isValidPeriod(item.period) &&
    (item.updatedAt === undefined || validTimestamp(item.updatedAt)) &&
    (item.continuedFromId == null || typeof item.continuedFromId === "string") &&
    (item.sourceTodoId == null || typeof item.sourceTodoId === "string") &&
    (item.continuationCount === undefined || validCount(item.continuationCount, 1))
  )
}

export function isValidWorkoutItem(item: unknown): boolean {
  if (
    !isRecord(item) ||
    typeof item.id !== "string" ||
    !item.id.trim() ||
    !isCalendarDate(item.date) ||
    !isValidWorkoutSplit(item.split) ||
    (item.note != null &&
      (typeof item.note !== "string" || item.note.trim().length > 300)) ||
    (item.createdAt !== undefined && !validTimestamp(item.createdAt)) ||
    (item.updatedAt !== undefined && !validTimestamp(item.updatedAt))
  ) {
    return false
  }
  return true
}

// 只有显式导入要求完整的 v1 结构，磁盘读取仍保留容错逻辑。
export function validateAndParseBackupStore(raw: unknown): DaylogStore {
  if (
    !isRecord(raw) || raw.schemaVersion !== 1 ||
    !Array.isArray(raw.entries) || !Array.isArray(raw.todos) || !isRecord(raw.days) ||
    (raw.updatedAt !== undefined && !validTimestamp(raw.updatedAt))
  ) {
    throw new DaylogValidationError("请选择结构完整的 Daylog v1 JSON 备份")
  }
  if (raw.settings !== undefined) validateSettings(raw.settings)
  const lists = { entries: raw.entries, todos: raw.todos }
  for (const kind of ["entries", "todos"] as const) {
    const invalid = lists[kind].findIndex((item) => !isValidDaylogItem(item, kind))
    if (invalid >= 0) {
      throw new DaylogValidationError(`备份中第 ${invalid + 1} ${kind === "entries" ? "条记录" : "项待办"}无效`)
    }
  }
  for (const [date, meta] of Object.entries(raw.days)) {
    if (
      !isCalendarDate(date) || !isRecord(meta) ||
      typeof meta.reflection !== "string" || !meta.reflection.trim() ||
      meta.reflection.trim().length > 600 ||
      (meta.updatedAt !== undefined && !validTimestamp(meta.updatedAt))
    ) {
      throw new DaylogValidationError("备份中的日期或今日一句无效")
    }
  }
  if (raw.workouts !== undefined) {
    if (!Array.isArray(raw.workouts)) {
      throw new DaylogValidationError("请选择结构完整的 Daylog v1 JSON 备份")
    }
    const invalidWorkout = raw.workouts.findIndex((item) => !isValidWorkoutItem(item))
    if (invalidWorkout >= 0) {
      throw new DaylogValidationError(`备份中第 ${invalidWorkout + 1} 条训练记录无效`)
    }
  }
  const store = sanitizeImportedStore(raw)
  if (store.entries.length !== raw.entries.length || store.todos.length !== raw.todos.length) {
    throw new DaylogValidationError("备份中存在重复的记录或待办 ID")
  }
  if (Array.isArray(raw.workouts) && store.workouts.length !== raw.workouts.length) {
    throw new DaylogValidationError("备份中存在重复的训练记录 ID 或日期")
  }
  return store
}

export function sanitizeImportedStore(raw: unknown): DaylogStore {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("备份文件格式无效，需要 JSON 对象")
  }
  const obj = raw as Record<string, unknown>
  const nowIso = new Date().toISOString()

  const settings = normalizeSettings(
    obj.settings && typeof obj.settings === "object"
      ? (obj.settings as Partial<DaylogSettings>)
      : undefined
  )

  const rawTodos = Array.isArray(obj.todos) ? obj.todos : []
  const todos: TodoItem[] = []
  const seenTodoIds = new Set<string>()
  for (const item of rawTodos) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const text = typeof rec.text === "string" ? rec.text.trim() : ""
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : ""
    if (!text || !id || seenTodoIds.has(id)) continue
    seenTodoIds.add(id)
    const recurrence = isValidTodoRecurrence(rec.recurrence)
      ? rec.recurrence
      : undefined
    const lastCompletedDate =
      recurrence && isCalendarDate(rec.lastCompletedDate)
        ? rec.lastCompletedDate
        : null
    const done = recurrence ? false : Boolean(rec.done)
    const normalized: TodoItem = {
      id,
      text: text.slice(0, 500),
      done,
      createdAt:
        typeof rec.createdAt === "string" && rec.createdAt ? rec.createdAt : nowIso,
      completedAt:
        (recurrence ? Boolean(lastCompletedDate) : done) &&
        typeof rec.completedAt === "string"
          ? rec.completedAt
          : null,
      loggedCount:
        typeof rec.loggedCount === "number" && rec.loggedCount >= 0
          ? Math.floor(rec.loggedCount)
          : 0,
      tags: extractTags(text),
    }
    if (recurrence) {
      normalized.recurrence = recurrence
      normalized.lastCompletedDate = lastCompletedDate
    }
    todos.push(normalized)
  }

  const rawEntries = Array.isArray(obj.entries) ? obj.entries : []
  const entries: LogEntry[] = []
  const seenEntryIds = new Set<string>()
  for (const item of rawEntries) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const text = typeof rec.text === "string" ? rec.text.trim() : ""
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : ""
    if (
      !text ||
      !id ||
      seenEntryIds.has(id) ||
      !isValidDateKey(rec.date) ||
      !isValidPeriod(rec.period)
    ) {
      continue
    }
    seenEntryIds.add(id)
    entries.push({
      id,
      date: rec.date,
      period: rec.period,
      text: text.slice(0, 500),
      tags: extractTags(text),
      createdAt:
        typeof rec.createdAt === "string" && rec.createdAt ? rec.createdAt : nowIso,
      updatedAt:
        typeof rec.updatedAt === "string" && rec.updatedAt ? rec.updatedAt : nowIso,
      continuedFromId:
        typeof rec.continuedFromId === "string" ? rec.continuedFromId : null,
      continuationCount:
        typeof rec.continuationCount === "number" && rec.continuationCount > 1
          ? Math.floor(rec.continuationCount)
          : undefined,
      sourceTodoId:
        typeof rec.sourceTodoId === "string" ? rec.sourceTodoId : null,
    })
  }

  const days: DaylogStore["days"] = {}
  if (obj.days && typeof obj.days === "object" && !Array.isArray(obj.days)) {
    for (const [key, val] of Object.entries(obj.days as Record<string, unknown>)) {
      if (!isValidDateKey(key) || !val || typeof val !== "object") continue
      const meta = val as Record<string, unknown>
      const reflection =
        typeof meta.reflection === "string" ? meta.reflection.trim().slice(0, 600) : ""
      if (reflection) {
        days[key] = {
          reflection,
          updatedAt:
            typeof meta.updatedAt === "string" && meta.updatedAt
              ? meta.updatedAt
              : nowIso,
        }
      }
    }
  }

  const rawWorkouts = Array.isArray(obj.workouts) ? obj.workouts : []
  const workouts: WorkoutSession[] = []
  const seenWorkoutIds = new Set<string>()
  const seenWorkoutDates = new Set<string>()
  for (const item of rawWorkouts) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === "string" ? rec.id.trim() : ""
    if (
      !id ||
      !isCalendarDate(rec.date) ||
      !isValidWorkoutSplit(rec.split) ||
      seenWorkoutIds.has(id) ||
      seenWorkoutDates.has(rec.date)
    ) {
      continue
    }
    seenWorkoutIds.add(id)
    seenWorkoutDates.add(rec.date)
    const note =
      typeof rec.note === "string" ? rec.note.trim().slice(0, 300) : ""
    const session: WorkoutSession = {
      id,
      date: rec.date,
      split: rec.split,
      createdAt:
        typeof rec.createdAt === "string" && rec.createdAt
          ? rec.createdAt
          : nowIso,
      updatedAt:
        typeof rec.updatedAt === "string" && rec.updatedAt
          ? rec.updatedAt
          : nowIso,
    }
    if (note) session.note = note
    workouts.push(session)
  }
  workouts.sort((a, b) => b.date.localeCompare(a.date))

  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    settings,
    todos,
    entries,
    days,
    workouts,
  }
}

export function collectAllTags(store: DaylogStore): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>()
  for (const entry of store.entries) {
    for (const tag of entry.tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"))
}
