import * as React from "react"
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Hash,
  Repeat,
  Search,
  Settings,
  X,
} from "lucide-react"

import { CopyMarkdownMenu } from "@/components/copy-markdown-menu"
import { DateRail } from "@/components/date-rail"
import { PeriodSection } from "@/components/period-section"
import { SearchDialog } from "@/components/search-dialog"
import { ThemeToggle } from "@/components/theme-toggle"
import { TodoPanel } from "@/components/todo-panel"
import { WorkoutStrip } from "@/components/workout-strip"
import { WorkoutView } from "@/components/workout-view"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { requestDaylogAction, syncWindowTitle } from "@/lib/daylog/client"
import type {
  DaylogAction,
  DaylogPayload,
  DaylogStore,
  LogEntry,
  PeriodKey,
  TodoItem,
  TodoRecurrence,
  TodoSortGroup,
  WorkoutSession,
  WorkoutSplit,
} from "@/lib/daylog/types"
import {
  collectAllTags,
  formatDateKey,
  formatHeadingDate,
  formatShortDate,
  getCurrentPeriod,
  getRelativeDateLabel,
  getWorkoutByDate,
  isDailyTodo,
  isTodoDoneOnDate,
  PERIOD_LABELS,
  PERIOD_ORDER,
  shiftDateKey,
  WORKOUT_SPLIT_LABELS,
} from "@/lib/daylog/utils"

interface ToastState {
  id: number
  message: string
  tone?: "default" | "error"
  actionLabel?: string
  onAction?: () => void
}

interface DaylogWorkspaceProps {
  payload: DaylogPayload
  initialTodayKey: string
  onPayloadChange: (next: DaylogPayload) => void
  onOpenSettings: () => void
}

export function DaylogWorkspace({
  payload,
  initialTodayKey,
  onPayloadChange,
  onOpenSettings,
}: DaylogWorkspaceProps) {
  const store = payload.store
  const [todayKey, setTodayKey] = React.useState<string>(initialTodayKey)
  const [selectedDate, setSelectedDate] = React.useState<string>(initialTodayKey)
  const [currentPeriod, setCurrentPeriod] = React.useState<PeriodKey>(() =>
    getCurrentPeriod(new Date(), payload.store.settings)
  )
  const [activeTag, setActiveTag] = React.useState<string | null>(null)
  const [viewMode, setViewMode] = React.useState<"journal" | "workouts">(
    "journal"
  )
  const [mobileTab, setMobileTab] = React.useState<"journal" | "todos">("journal")
  const [mobileSheetOpen, setMobileSheetOpen] = React.useState(false)
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [mirrorWarning, setMirrorWarning] = React.useState<string | null>(null)
  const [toast, setToast] = React.useState<ToastState | null>(null)
  const [reflectionEdits, setReflectionEdits] = React.useState<
    Record<string, string>
  >({})
  const [reflectionSavedDate, setReflectionSavedDate] = React.useState<
    string | null
  >(null)
  const [completingDailyIds, setCompletingDailyIds] = React.useState<
    Set<string>
  >(() => new Set())
  const toastTimerRef = React.useRef<number | null>(null)
  const dailyTimersRef = React.useRef<number[]>([])

  const reflectionDraft =
    reflectionEdits[selectedDate] ?? store.days[selectedDate]?.reflection ?? ""
  const reflectionSaved = reflectionSavedDate === selectedDate

  const showToast = React.useCallback(
    (
      message: string,
      options?: {
        tone?: "default" | "error"
        actionLabel?: string
        onAction?: () => void
      }
    ) => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
      const next: ToastState = {
        id: Date.now(),
        message,
        tone: options?.tone ?? "default",
        actionLabel: options?.actionLabel,
        onAction: options?.onAction,
      }
      setToast(next)
      toastTimerRef.current = window.setTimeout(() => {
        setToast((prev) => (prev?.id === next.id ? null : prev))
      }, 5000)
    },
    []
  )

  React.useEffect(() => {
    const dailyTimers = dailyTimersRef.current
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
      for (const timer of dailyTimers) window.clearTimeout(timer)
    }
  }, [])

  React.useEffect(() => {
    function syncClock() {
      const now = new Date()
      setTodayKey(formatDateKey(now))
      setCurrentPeriod(getCurrentPeriod(now, store.settings))
    }
    syncClock()
    const timer = window.setInterval(syncClock, 60_000)
    return () => window.clearInterval(timer)
  }, [store.settings])

  const dailyTodos = React.useMemo(
    () => store.todos.filter((item) => isDailyTodo(item)),
    [store.todos]
  )

  const pendingDailyTodos = React.useMemo(
    () => dailyTodos.filter((item) => !isTodoDoneOnDate(item, todayKey)),
    [dailyTodos, todayKey]
  )

  const completedDailyCount = dailyTodos.length - pendingDailyTodos.length

  React.useEffect(() => {
    syncWindowTitle("Daylog")
  }, [])

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey)
        return
      const target = event.target as HTMLElement | null
      const typing =
        target &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      if (typing) return
      if (event.key === "/") {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const dispatchAction = React.useCallback(
    async (action: DaylogAction): Promise<DaylogStore | null> => {
      setBusy(true)
      try {
        const data = await requestDaylogAction(action, setMirrorWarning)
        onPayloadChange(data)
        return data.store
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "保存失败，请检查本地数据权限"
        showToast(message, { tone: "error" })
        return null
      } finally {
        setBusy(false)
      }
    },
    [onPayloadChange, showToast]
  )

  const dayEntries = React.useMemo(
    () => store.entries.filter((item) => item.date === selectedDate),
    [store.entries, selectedDate]
  )

  const entriesByPeriod = React.useMemo(() => {
    const grouped: Record<PeriodKey, LogEntry[]> = {
      morning: [],
      afternoon: [],
      evening: [],
    }
    for (const item of dayEntries) {
      grouped[item.period].push(item)
    }
    return grouped
  }, [dayEntries])

  const allTags = React.useMemo(() => collectAllTags(store), [store])

  const tagTimelineEntries = React.useMemo(() => {
    if (!activeTag) return []
    return store.entries
      .filter((item) => item.tags.includes(activeTag))
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          PERIOD_ORDER.indexOf(b.period) - PERIOD_ORDER.indexOf(a.period) ||
          a.createdAt.localeCompare(b.createdAt)
      )
  }, [activeTag, store.entries])

  const activeTodoCount = React.useMemo(
    () =>
      store.todos.filter((item) => !isTodoDoneOnDate(item, todayKey)).length,
    [store.todos, todayKey]
  )

  const relativeDate = getRelativeDateLabel(selectedDate, todayKey)
  const selectedDateLabel = relativeDate || formatShortDate(selectedDate)
  const isViewingToday = selectedDate === todayKey
  const selectedWorkout = React.useMemo(
    () => getWorkoutByDate(store.workouts, selectedDate),
    [store.workouts, selectedDate]
  )

  async function handleAddEntries(period: PeriodKey, texts: string[]): Promise<boolean> {
    const updated = await dispatchAction({
      type: "addEntries",
      date: selectedDate,
      period,
      texts,
    })
    if (updated && texts.length > 1) {
      showToast(`已拆分记入 ${texts.length} 条${PERIOD_LABELS[period]}记录`)
    }
    return updated !== null
  }

  async function handleUpdateEntry(id: string, text: string): Promise<boolean> {
    return (await dispatchAction({ type: "updateEntry", id, text })) !== null
  }

  async function handleMoveEntry(id: string, date: string, period: PeriodKey) {
    const updated = await dispatchAction({ type: "moveEntry", id, date, period })
    if (updated) {
      showToast(`已移至${PERIOD_LABELS[period]}`)
    }
  }

  async function handleContinueEntry(
    entry: LogEntry,
    targetDate: string,
    targetPeriod: PeriodKey,
    targetLabel: string
  ) {
    const updated = await dispatchAction({
      type: "continueEntry",
      id: entry.id,
      targetDate,
      targetPeriod,
    })
    if (updated) {
      showToast(`已续记到${targetLabel}`, {
        actionLabel: targetDate !== selectedDate ? "前往查看" : undefined,
        onAction:
          targetDate !== selectedDate
            ? () => {
                setActiveTag(null)
                setSelectedDate(targetDate)
              }
            : undefined,
      })
    }
  }

  async function handleDeleteEntry(entry: LogEntry) {
    const updated = await dispatchAction({ type: "deleteEntry", id: entry.id })
    if (updated) {
      showToast("已删除该条记录", {
        actionLabel: "撤销",
        onAction: () => {
          void dispatchAction({ type: "restoreEntry", entry })
        },
      })
    }
  }

  async function handleSaveReflection() {
    const savedValue = store.days[selectedDate]?.reflection ?? ""
    if (reflectionDraft.trim() === savedValue.trim()) return
    const targetDate = selectedDate
    const updated = await dispatchAction({
      type: "setReflection",
      date: targetDate,
      reflection: reflectionDraft,
    })
    if (updated) {
      setReflectionEdits((prev) => {
        const next = { ...prev }
        delete next[targetDate]
        return next
      })
      setReflectionSavedDate(targetDate)
    }
  }

  async function handleAddTodos(
    texts: string[],
    recurrence?: TodoRecurrence
  ): Promise<boolean> {
    const updated = await dispatchAction({
      type: "addTodo",
      texts,
      recurrence,
    })
    if (updated && texts.length > 1) {
      showToast(
        recurrence === "daily"
          ? `已批量添加 ${texts.length} 项每日循环待办`
          : `已批量添加 ${texts.length} 项待办`
      )
    }
    return updated !== null
  }

  async function handleToggleTodo(todo: TodoItem) {
    const daily = isDailyTodo(todo)
    const nextDone = !isTodoDoneOnDate(todo, todayKey)
    const updated = await dispatchAction({
      type: "toggleTodo",
      id: todo.id,
      done: nextDone,
      date: daily ? todayKey : undefined,
    })
    if (!updated) return
    const allDailyDoneNow =
      daily &&
      nextDone &&
      updated.todos
        .filter((item) => isDailyTodo(item))
        .every((item) => isTodoDoneOnDate(item, todayKey))

    if (nextDone && store.settings.promptLogOnTodoDone) {
      const targetPeriod = currentPeriod
      const targetDate = daily ? todayKey : selectedDate
      const targetLabel = `${daily ? "今天" : selectedDateLabel}${PERIOD_LABELS[targetPeriod]}`
      const message = allDailyDoneNow
        ? "今日例行已全部完成"
        : `已完成「${todo.text.slice(0, 18)}${todo.text.length > 18 ? "…" : ""}」`
      showToast(message, {
        actionLabel: `记入${targetLabel}`,
        onAction: () => {
          void dispatchAction({
            type: "logTodoToPeriod",
            todoId: todo.id,
            date: targetDate,
            period: targetPeriod,
            markDone: true,
          })
        },
      })
    } else if (allDailyDoneNow) {
      showToast("今日例行已全部完成")
    }
  }

  function handleCheckReminderDailyTodo(todo: TodoItem) {
    if (completingDailyIds.has(todo.id) || busy) return
    setCompletingDailyIds((prev) => {
      const next = new Set(prev)
      next.add(todo.id)
      return next
    })
    const timer = window.setTimeout(() => {
      void Promise.resolve(handleToggleTodo(todo)).finally(() => {
        setCompletingDailyIds((prev) => {
          if (!prev.has(todo.id)) return prev
          const next = new Set(prev)
          next.delete(todo.id)
          return next
        })
      })
    }, 160)
    dailyTimersRef.current.push(timer)
  }

  async function handleUpdateTodo(id: string, text: string): Promise<boolean> {
    return (await dispatchAction({ type: "updateTodo", id, text })) !== null
  }

  async function handleSetTodoRecurrence(
    todo: TodoItem,
    recurrence: TodoRecurrence | null
  ) {
    const updated = await dispatchAction({
      type: "setTodoRecurrence",
      id: todo.id,
      recurrence,
    })
    if (updated) {
      showToast(
        recurrence === "daily" ? "已设为每日循环待办" : "已改为普通待办"
      )
    }
  }

  async function handleDeleteTodo(todo: TodoItem) {
    const updated = await dispatchAction({ type: "deleteTodo", id: todo.id })
    if (updated) {
      showToast("已删除该条待办", {
        actionLabel: "撤销",
        onAction: () => {
          void dispatchAction({ type: "restoreTodo", todo })
        },
      })
    }
  }

  async function handleLogTodoToPeriod(
    todo: TodoItem,
    period: PeriodKey,
    markDone = false
  ) {
    const updated = await dispatchAction({
      type: "logTodoToPeriod",
      todoId: todo.id,
      date: selectedDate,
      period,
      markDone,
    })
    if (updated) {
      showToast(
        markDone
          ? `已完成并记入${selectedDateLabel}${PERIOD_LABELS[period]}`
          : `已记入${selectedDateLabel}${PERIOD_LABELS[period]}`
      )
    }
  }

  async function handleClearCompleted() {
    const updated = await dispatchAction({ type: "clearCompletedTodos" })
    if (updated) {
      showToast("已清空完成列表")
    }
  }

  async function handleReorderTodos(
    group: TodoSortGroup,
    orderedIds: string[]
  ) {
    await dispatchAction({ type: "reorderTodos", group, orderedIds })
  }

  async function handleSetWorkout(
    date: string,
    split: WorkoutSplit,
    note?: string | null
  ): Promise<boolean> {
    const action: DaylogAction =
      note === undefined
        ? { type: "setWorkout", date, split }
        : { type: "setWorkout", date, split, note }
    const updated = await dispatchAction(action)
    if (updated && note === undefined) {
      const dateLabel = getRelativeDateLabel(date, todayKey) || formatShortDate(date)
      showToast(`已记录${dateLabel}训练：${WORKOUT_SPLIT_LABELS[split]}`)
    }
    return updated !== null
  }

  async function handleDeleteWorkout(workout: WorkoutSession) {
    const updated = await dispatchAction({
      type: "deleteWorkout",
      date: workout.date,
    })
    if (updated) {
      showToast("已取消该日训练打卡", {
        actionLabel: "撤销",
        onAction: () => {
          void dispatchAction({ type: "restoreWorkout", workout })
        },
      })
    }
  }

  function handleSelectDate(dateKey: string) {
    setActiveTag(null)
    setViewMode("journal")
    setSelectedDate(dateKey)
    setMobileTab("journal")
    setMobileSheetOpen(false)
  }

  function handleSelectTag(tag: string) {
    setViewMode("journal")
    setActiveTag((prev) => (prev === tag ? null : tag))
    setMobileTab("journal")
    setMobileSheetOpen(false)
  }

  function handleToggleWorkoutsView() {
    setActiveTag(null)
    setMobileTab("journal")
    setViewMode((prev) => (prev === "workouts" ? "journal" : "workouts"))
  }

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="daylog-glass sticky top-0 z-30 border-b">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
              <SheetTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-10 lg:hidden"
                    aria-label="打开日期列表"
                  />
                }
              >
                <CalendarDays aria-hidden="true" className="size-4" />
              </SheetTrigger>
              <SheetContent side="left" className="w-80 max-w-[85vw] p-0">
                <SheetHeader className="border-b px-4 py-3.5">
                  <SheetTitle>历史日期</SheetTitle>
                  <SheetDescription>
                    切换任意日期查看或补录早、午、晚三段手账。
                  </SheetDescription>
                </SheetHeader>
                <div className="flex-1 overflow-y-auto px-4 py-4">
                  <DateRail
                    store={store}
                    todayKey={todayKey}
                    selectedDate={selectedDate}
                    onSelectDate={handleSelectDate}
                  />
                </div>
              </SheetContent>
            </Sheet>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10 gap-2 px-2.5 text-sm font-semibold text-foreground sm:h-8 sm:px-2"
              aria-label="回到今天（Daylog）"
              onClick={() => handleSelectDate(todayKey)}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                className="size-4 shrink-0 text-foreground"
                fill="none"
              >
                <path
                  d="M3 3h6.4a6.2 6.2 0 0 1 5.6 3.5H3V3Z"
                  fill="currentColor"
                />
                <path
                  d="M3 8.25h12.65a6.6 6.6 0 0 1 0 3.5H3v-3.5Z"
                  fill="currentColor"
                  fillOpacity="0.72"
                />
                <path
                  d="M3 13.5h12a6.2 6.2 0 0 1-5.6 3.5H3v-3.5Z"
                  fill="currentColor"
                  fillOpacity="0.45"
                />
              </svg>
              <span className="hidden sm:inline">Daylog</span>
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={viewMode === "workouts"}
              className={
                viewMode === "workouts"
                  ? "h-10 gap-1.5 bg-brand-soft px-2.5 text-brand hover:bg-brand-soft hover:text-brand sm:h-8"
                  : "h-10 gap-1.5 px-2.5 text-foreground-secondary sm:h-8"
              }
              aria-label="训练记录与统计"
              onClick={handleToggleWorkoutsView}
            >
              <Dumbbell aria-hidden="true" className="size-4" />
              <span className="hidden sm:inline">训练</span>
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10 gap-1.5 px-2.5 text-foreground-secondary sm:h-8"
              aria-label="搜索历史记录与标签"
              onClick={() => setSearchOpen(true)}
            >
              <Search aria-hidden="true" className="size-4" />
              <span className="hidden sm:inline">检索</span>
            </Button>

            <CopyMarkdownMenu
              store={store}
              dateKey={selectedDate}
              onNotify={(msg) => showToast(msg)}
            />

            <ThemeToggle />

            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-10 text-foreground-secondary sm:size-8"
              aria-label="打开设置"
              onClick={onOpenSettings}
            >
              <Settings aria-hidden="true" className="size-4" />
            </Button>
          </div>
        </div>
        {mirrorWarning && (
          <div
            role="alert"
            className="flex items-center justify-center gap-2 border-t border-destructive/30 bg-card px-4 py-2 text-sm text-destructive"
          >
            <span>{mirrorWarning}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="关闭镜像同步提醒"
              onClick={() => setMirrorWarning(null)}
            >
              <X aria-hidden="true" className="size-4" />
            </Button>
          </div>
        )}
      </header>

      <div className="flex flex-1">
        <aside className="hidden w-76 shrink-0 flex-col border-r border-sidebar-border bg-sidebar lg:flex xl:w-80">
          <div className="sticky top-14 flex max-h-[calc(100dvh-3.5rem)] flex-col gap-5 overflow-y-auto px-4 py-5">
            <DateRail
              store={store}
              todayKey={todayKey}
              selectedDate={selectedDate}
              onSelectDate={handleSelectDate}
            />
            <Separator />
            <TodoPanel
              todos={store.todos}
              todayKey={todayKey}
              currentPeriod={currentPeriod}
              selectedDateLabel={selectedDateLabel}
              busy={busy}
              onAddTodos={handleAddTodos}
              onToggleTodo={handleToggleTodo}
              onUpdateTodo={handleUpdateTodo}
              onSetTodoRecurrence={handleSetTodoRecurrence}
              onDeleteTodo={handleDeleteTodo}
              onLogTodoToPeriod={handleLogTodoToPeriod}
              onClearCompleted={handleClearCompleted}
              onReorderTodos={handleReorderTodos}
              onSelectTag={handleSelectTag}
            />
          </div>
        </aside>

        <main className="min-w-0 flex-1 bg-background">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 pt-4 pb-10 sm:gap-5 sm:px-8 sm:py-5">
            <div
              role="tablist"
              aria-label="主视图切换"
              data-count="2"
              data-index={mobileTab === "journal" ? "0" : "1"}
              className="daylog-segment-track grid grid-cols-2 rounded-lg p-1 lg:hidden"
            >
              <span aria-hidden="true" className="daylog-segment-thumb" />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={mobileTab === "journal"}
                className={
                  mobileTab === "journal"
                    ? "relative z-10 h-11 text-sm font-medium text-foreground hover:bg-transparent"
                    : "relative z-10 h-11 text-sm font-medium text-muted-foreground hover:bg-transparent hover:text-foreground"
                }
                onClick={() => setMobileTab("journal")}
              >
                每日手账
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                role="tab"
                aria-selected={mobileTab === "todos"}
                className={
                  mobileTab === "todos"
                    ? "relative z-10 h-11 text-sm font-medium text-foreground hover:bg-transparent"
                    : "relative z-10 h-11 text-sm font-medium text-muted-foreground hover:bg-transparent hover:text-foreground"
                }
                onClick={() => setMobileTab("todos")}
              >
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <span>待办池（{activeTodoCount}）</span>
                  {pendingDailyTodos.length > 0 && (
                    <span
                      aria-hidden="true"
                      className={
                        currentPeriod === "evening"
                          ? "size-1.5 rounded-full bg-warning"
                          : "size-1.5 rounded-full bg-brand"
                      }
                    />
                  )}
                </span>
              </Button>
            </div>

            {mobileTab === "todos" ? (
              <div className="lg:hidden">
                <TodoPanel
                  todos={store.todos}
                  todayKey={todayKey}
                  currentPeriod={currentPeriod}
                  selectedDateLabel={selectedDateLabel}
                  busy={busy}
                  onAddTodos={handleAddTodos}
                  onToggleTodo={handleToggleTodo}
                  onUpdateTodo={handleUpdateTodo}
                  onSetTodoRecurrence={handleSetTodoRecurrence}
                  onDeleteTodo={handleDeleteTodo}
                  onLogTodoToPeriod={handleLogTodoToPeriod}
                  onClearCompleted={handleClearCompleted}
                  onReorderTodos={handleReorderTodos}
                  onSelectTag={handleSelectTag}
                />
              </div>
            ) : viewMode === "workouts" ? (
              <WorkoutView
                workouts={store.workouts ?? []}
                todayKey={todayKey}
                busy={busy}
                onSelectDate={handleSelectDate}
                onSetWorkout={handleSetWorkout}
                onDeleteWorkout={handleDeleteWorkout}
                onClose={() => setViewMode("journal")}
              />
            ) : activeTag ? (
              <section aria-label={`标签 ${activeTag} 脉络`} className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Hash
                        aria-hidden="true"
                        className="size-4 text-muted-foreground"
                      />
                      <h1 className="text-xl font-semibold tracking-tight text-foreground">
                        {activeTag}
                      </h1>
                    </div>
                    <p className="text-sm text-muted-foreground tabular-nums">
                      共找到{" "}
                      <span className="whitespace-nowrap">
                        {tagTimelineEntries.length} 条
                      </span>{" "}
                      跨天推进记录
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-9 gap-1.5 sm:h-8"
                    onClick={() => setActiveTag(null)}
                  >
                    <X aria-hidden="true" className="size-3.5" />
                    返回当日手账
                  </Button>
                </div>

                {tagTimelineEntries.length === 0 ? (
                  <p className="py-10 text-center text-sm text-muted-foreground">
                    该标签下暂无记录。
                  </p>
                ) : (
                  <ol className="divide-y divide-border border-y border-border bg-card -mx-4 px-4 sm:mx-0 sm:rounded-xl sm:border sm:px-5">
                    {tagTimelineEntries.map((entry) => (
                      <li
                        key={entry.id}
                        className="flex flex-col gap-1.5 py-3.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
                      >
                        <p className="min-w-0 flex-1 text-sm leading-relaxed text-foreground break-words">
                          {entry.text}
                        </p>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="h-7 shrink-0 self-start px-2 text-xs text-muted-foreground tabular-nums sm:self-auto"
                          onClick={() => handleSelectDate(entry.date)}
                        >
                          {formatShortDate(entry.date)} {PERIOD_LABELS[entry.period]}
                        </Button>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-xl font-semibold tracking-tight text-foreground tabular-nums">
                        {formatHeadingDate(selectedDate)}
                      </h1>
                      {relativeDate && (
                        <span
                          className={
                            isViewingToday
                              ? "rounded-md bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand whitespace-nowrap"
                              : "rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-foreground-secondary whitespace-nowrap"
                          }
                        >
                          {relativeDate}
                        </span>
                      )}
                      {!isViewingToday && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="h-7 px-2 text-xs text-brand hover:bg-brand-soft hover:text-brand"
                          onClick={() => handleSelectDate(todayKey)}
                        >
                          回到今天
                        </Button>
                      )}
                    </div>

                    <p className="text-sm text-muted-foreground tabular-nums">
                      {dayEntries.length > 0 ? (
                        <>
                          已记录{" "}
                          <span className="whitespace-nowrap">
                            {dayEntries.length} 项
                          </span>
                          {" · "}早 {entriesByPeriod.morning.length} / 午{" "}
                          {entriesByPeriod.afternoon.length} / 晚{" "}
                          {entriesByPeriod.evening.length}
                        </>
                      ) : (
                        "尚未记录，完成或推进一件事就随手写下来"
                      )}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-10 sm:size-8"
                      aria-label="查看前一天"
                      onClick={() =>
                        handleSelectDate(shiftDateKey(selectedDate, -1))
                      }
                    >
                      <ChevronLeft aria-hidden="true" className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-10 sm:size-8"
                      aria-label="查看后一天"
                      onClick={() =>
                        handleSelectDate(shiftDateKey(selectedDate, 1))
                      }
                    >
                      <ChevronRight aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                </div>

                {allTags.length > 0 && (
                  <div className="-mx-4 flex flex-nowrap items-center gap-2.5 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:px-0 sm:pb-0">
                    {allTags.slice(0, 8).map(({ tag, count }) => (
                      <Button
                        key={tag}
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="daylog-tag h-9 shrink-0 gap-1 rounded-md px-2 text-xs font-normal sm:h-7 sm:px-2.5"
                        onClick={() => handleSelectTag(tag)}
                      >
                        <span>#{tag}</span>
                        <span className="text-muted-foreground tabular-nums">
                          {count}
                        </span>
                      </Button>
                    ))}
                  </div>
                )}

                <WorkoutStrip
                  key={selectedDate}
                  dateKey={selectedDate}
                  label={isViewingToday ? "今日训练" : `${selectedDateLabel}训练`}
                  workout={selectedWorkout}
                  busy={busy}
                  onSetWorkout={handleSetWorkout}
                  onDeleteWorkout={handleDeleteWorkout}
                />

                {isViewingToday && pendingDailyTodos.length > 0 && (
                  <section
                    aria-label="今日例行待办提醒"
                    data-urgency={
                      currentPeriod === "evening" ? "evening" : "normal"
                    }
                    className="daylog-daily-reminder daylog-enter -mx-4 border-y px-4 py-3.5 sm:mx-0 sm:rounded-xl sm:border sm:px-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Repeat
                          aria-hidden="true"
                          className={
                            currentPeriod === "evening"
                              ? "size-4 shrink-0 text-warning"
                              : "size-4 shrink-0 text-brand"
                          }
                        />
                        <h2 className="text-sm font-semibold text-foreground">
                          {currentPeriod === "evening"
                            ? `今晚还有 ${pendingDailyTodos.length} 项每日例行未完成`
                            : `今日例行还有 ${pendingDailyTodos.length} 项未完成`}
                        </h2>
                      </div>
                      <span className="daylog-daily-badge rounded-md px-2 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap">
                        已完成 {completedDailyCount}/{dailyTodos.length}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {pendingDailyTodos.map((todo) => {
                        const isCompleting = completingDailyIds.has(todo.id)
                        return (
                          <Button
                            key={todo.id}
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`标记每日例行「${todo.text}」今日已完成`}
                            disabled={busy || isCompleting}
                            className={
                              isCompleting
                                ? "daylog-daily-pill h-auto min-h-10 max-w-full gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm font-normal whitespace-normal opacity-55 sm:min-h-8"
                                : "daylog-daily-pill group/pill h-auto min-h-10 max-w-full gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm font-normal whitespace-normal text-foreground hover:text-foreground sm:min-h-8"
                            }
                            onClick={() => handleCheckReminderDailyTodo(todo)}
                          >
                            <span
                              aria-hidden="true"
                              data-state={isCompleting ? "completing" : "idle"}
                              className="daylog-todo-check inline-flex size-4 shrink-0 items-center justify-center rounded-full border"
                            >
                              <Check
                                aria-hidden="true"
                                className={
                                  isCompleting
                                    ? "size-2.5 scale-100 opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                                    : "size-2.5 scale-75 text-brand opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] group-hover/pill:scale-100 group-hover/pill:opacity-65"
                                }
                              />
                            </span>
                            <span
                              className={
                                isCompleting
                                  ? "break-words text-muted-foreground line-through"
                                  : "break-words"
                              }
                            >
                              {todo.text}
                            </span>
                          </Button>
                        )
                      })}
                    </div>
                  </section>
                )}

                <div className="flex flex-col gap-3.5 sm:gap-4">
                  {PERIOD_ORDER.map((period) => (
                    <PeriodSection
                      key={`${selectedDate}-${period}`}
                      dateKey={selectedDate}
                      period={period}
                      entries={entriesByPeriod[period]}
                      isCurrentPeriod={isViewingToday && period === currentPeriod}
                      settings={store.settings}
                      busy={busy}
                      onAddEntries={handleAddEntries}
                      onUpdateEntry={handleUpdateEntry}
                      onMoveEntry={handleMoveEntry}
                      onContinueEntry={handleContinueEntry}
                      onDeleteEntry={handleDeleteEntry}
                      onSelectTag={handleSelectTag}
                    />
                  ))}
                </div>

                {store.settings.showReflection && (
                  <section
                    aria-label="今日一句复盘"
                    className="space-y-1.5 pt-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="daily-reflection"
                        className="text-xs font-medium text-muted-foreground"
                      >
                        今日一句
                      </Label>
                      {reflectionSaved && (
                        <span className="text-xs text-muted-foreground">
                          已保存
                        </span>
                      )}
                    </div>
                    <Textarea
                      id="daily-reflection"
                      value={reflectionDraft}
                      onChange={(event) => {
                        const value = event.target.value
                        setReflectionEdits((prev) => ({
                          ...prev,
                          [selectedDate]: value,
                        }))
                        setReflectionSavedDate(null)
                      }}
                      onBlur={() => void handleSaveReflection()}
                      onKeyDown={(event) => {
                        if (
                          (event.metaKey || event.ctrlKey) &&
                          event.key === "Enter"
                        ) {
                          event.preventDefault()
                          void handleSaveReflection()
                        }
                      }}
                      rows={2}
                      placeholder="收工前随手记一句今天的状态（选填）"
                      className="min-h-12 resize-none bg-card text-sm"
                    />
                  </section>
                )}
              </>
            )}
          </div>
        </main>
      </div>

      <SearchDialog
        open={searchOpen}
        onOpenChange={setSearchOpen}
        store={store}
        todayKey={todayKey}
        onSelectDate={handleSelectDate}
        onSelectTag={handleSelectTag}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="daylog-safe-bottom pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4"
        >
          <div className="daylog-toast pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm text-popover-foreground">
            <span
              className={
                toast.tone === "error"
                  ? "text-destructive"
                  : "text-popover-foreground"
              }
            >
              {toast.message}
            </span>
            {toast.actionLabel && toast.onAction && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                className="h-7 shrink-0 px-2.5 text-xs"
                onClick={() => {
                  const fn = toast.onAction
                  setToast(null)
                  fn?.()
                }}
              >
                {toast.actionLabel}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
