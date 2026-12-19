import * as React from "react"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useImeGuard } from "@/lib/daylog/ime"
import type {
  PeriodKey,
  TodoItem,
  TodoRecurrence,
  TodoSortGroup,
} from "@/lib/daylog/types"
import {
  isDailyTodo,
  isTodoDoneOnDate,
  moveItemInOrder,
  parsePastedLines,
  PERIOD_LABELS,
  PERIOD_ORDER,
} from "@/lib/daylog/utils"

interface TodoDragState {
  group: TodoSortGroup
  activeId: string
  overId: string
  position: "before" | "after"
}

interface TodoPanelProps {
  todos: TodoItem[]
  todayKey: string
  currentPeriod: PeriodKey
  selectedDateLabel: string
  busy: boolean
  onAddTodos: (texts: string[], recurrence?: TodoRecurrence) => Promise<boolean>
  onToggleTodo: (todo: TodoItem) => Promise<void>
  onUpdateTodo: (id: string, text: string) => Promise<boolean>
  onSetTodoRecurrence: (
    todo: TodoItem,
    recurrence: TodoRecurrence | null
  ) => Promise<void>
  onDeleteTodo: (todo: TodoItem) => Promise<void>
  onLogTodoToPeriod: (
    todo: TodoItem,
    period: PeriodKey,
    markDone?: boolean
  ) => Promise<void>
  onClearCompleted: () => Promise<void>
  onReorderTodos: (group: TodoSortGroup, orderedIds: string[]) => Promise<void>
  onSelectTag?: (tag: string) => void
}

function renderTaggedText(
  text: string,
  onSelectTag?: (tag: string) => void
): React.ReactNode {
  const parts = text.split(/((?:^|\s)#[\p{L}\p{N}_\-/]{1,24})/gu)
  return parts.map((part, index) => {
    const match = /^(\s*)#([\p{L}\p{N}_\-/]{1,24})$/u.exec(part)
    if (!match) return <React.Fragment key={index}>{part}</React.Fragment>
    const [, leadingSpace, tag] = match
    return (
      <React.Fragment key={index}>
        {leadingSpace}
        {onSelectTag ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="daylog-tag mx-0.5 inline-flex h-5 rounded px-1.5 text-xs font-normal"
            onClick={(event) => {
              event.stopPropagation()
              onSelectTag(tag)
            }}
          >
            #{tag}
          </Button>
        ) : (
          <span className="daylog-tag mx-0.5 inline-flex rounded px-1.5 py-0.5 text-xs">
            #{tag}
          </span>
        )}
      </React.Fragment>
    )
  })
}

export function TodoPanel({
  todos,
  todayKey,
  currentPeriod,
  selectedDateLabel,
  busy,
  onAddTodos,
  onToggleTodo,
  onUpdateTodo,
  onSetTodoRecurrence,
  onDeleteTodo,
  onLogTodoToPeriod,
  onClearCompleted,
  onReorderTodos,
  onSelectTag,
}: TodoPanelProps) {
  const [draft, setDraft] = React.useState("")
  const [addAsDaily, setAddAsDaily] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editingText, setEditingText] = React.useState("")
  const [showCompleted, setShowCompleted] = React.useState(false)
  const [completingIds, setCompletingIds] = React.useState<Set<string>>(
    () => new Set()
  )
  const [dragState, setDragState] = React.useState<TodoDragState | null>(null)
  const [optimisticOrder, setOptimisticOrder] = React.useState<{
    group: TodoSortGroup
    orderedIds: string[]
  } | null>(null)
  const timersRef = React.useRef<number[]>([])
  const dragRef = React.useRef<TodoDragState | null>(null)
  const listRefs = React.useRef<Record<TodoSortGroup, HTMLUListElement | null>>({
    daily: null,
    normal: null,
  })
  const cleanupDragRef = React.useRef<(() => void) | null>(null)
  const ime = useImeGuard()

  React.useEffect(() => {
    const timers = timersRef.current
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
      cleanupDragRef.current?.()
    }
  }, [])

  function handleCheckActiveTodo(todo: TodoItem) {
    if (completingIds.has(todo.id) || busy) return
    setCompletingIds((prev) => {
      const next = new Set(prev)
      next.add(todo.id)
      return next
    })
    const timer = window.setTimeout(() => {
      void Promise.resolve(onToggleTodo(todo)).finally(() => {
        setCompletingIds((prev) => {
          if (!prev.has(todo.id)) return prev
          const next = new Set(prev)
          next.delete(todo.id)
          return next
        })
      })
    }, 170)
    timersRef.current.push(timer)
  }

  const dailyTodos = React.useMemo(
    () => todos.filter((item) => isDailyTodo(item)),
    [todos]
  )
  const dailyPendingTodos = React.useMemo(() => {
    const list = dailyTodos.filter((item) => !isTodoDoneOnDate(item, todayKey))
    if (!optimisticOrder || optimisticOrder.group !== "daily") return list
    const byId = new Map(list.map((item) => [item.id, item]))
    const ordered: TodoItem[] = []
    for (const id of optimisticOrder.orderedIds) {
      const found = byId.get(id)
      if (found) {
        ordered.push(found)
        byId.delete(id)
      }
    }
    for (const rest of byId.values()) ordered.push(rest)
    return ordered
  }, [dailyTodos, todayKey, optimisticOrder])
  const dailyCompletedTodos = React.useMemo(
    () => dailyTodos.filter((item) => isTodoDoneOnDate(item, todayKey)),
    [dailyTodos, todayKey]
  )
  const activeTodos = React.useMemo(() => {
    const list = todos.filter((item) => !isDailyTodo(item) && !item.done)
    if (!optimisticOrder || optimisticOrder.group !== "normal") return list
    const byId = new Map(list.map((item) => [item.id, item]))
    const ordered: TodoItem[] = []
    for (const id of optimisticOrder.orderedIds) {
      const found = byId.get(id)
      if (found) {
        ordered.push(found)
        byId.delete(id)
      }
    }
    for (const rest of byId.values()) ordered.push(rest)
    return ordered
  }, [todos, optimisticOrder])
  const completedTodos = React.useMemo(
    () => todos.filter((item) => !isDailyTodo(item) && item.done),
    [todos]
  )
  const pendingTotalCount = dailyPendingTodos.length + activeTodos.length

  function startTodoDrag(
    event: React.PointerEvent<HTMLButtonElement>,
    group: TodoSortGroup,
    todoId: string,
    groupIds: string[]
  ) {
    if (event.pointerType === "mouse" && event.button !== 0) return
    if (busy || editingId !== null || completingIds.size > 0 || groupIds.length < 2) {
      return
    }
    event.preventDefault()
    event.stopPropagation()

    cleanupDragRef.current?.()
    const pointerId = event.pointerId
    const initialState: TodoDragState = {
      group,
      activeId: todoId,
      overId: todoId,
      position: "before",
    }
    dragRef.current = initialState
    setDragState(initialState)

    const resolveDropTarget = (clientY: number) => {
      const container = listRefs.current[group]
      if (!container) return
      const rows = Array.from(
        container.querySelectorAll<HTMLElement>("[data-todo-drag-id]")
      )
      if (rows.length === 0) return

      let chosen: HTMLElement | null = null
      let position: "before" | "after" = "before"
      for (const row of rows) {
        const rect = row.getBoundingClientRect()
        if (clientY <= rect.bottom) {
          chosen = row
          position = clientY < rect.top + rect.height / 2 ? "before" : "after"
          break
        }
      }
      if (!chosen) {
        chosen = rows[rows.length - 1] ?? null
        position = "after"
      }
      const overId = chosen?.dataset.todoDragId
      if (!overId) return
      const prev = dragRef.current
      if (
        prev &&
        prev.overId === overId &&
        prev.position === position
      ) {
        return
      }
      const nextState: TodoDragState = {
        group,
        activeId: todoId,
        overId,
        position,
      }
      dragRef.current = nextState
      setDragState(nextState)
    }

    const detach = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onEnd)
      window.removeEventListener("pointercancel", onCancel)
      cleanupDragRef.current = null
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      resolveDropTarget(moveEvent.clientY)
    }

    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return
      detach()
      dragRef.current = null
      setDragState(null)
    }

    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return
      detach()
      const finalState = dragRef.current
      dragRef.current = null
      setDragState(null)
      if (!finalState) return
      const nextIds = moveItemInOrder(
        groupIds,
        finalState.activeId,
        finalState.overId,
        finalState.position
      )
      const changed = nextIds.some((id, idx) => id !== groupIds[idx])
      if (!changed) return
      setOptimisticOrder({ group, orderedIds: nextIds })
      void Promise.resolve(onReorderTodos(group, nextIds)).finally(() => {
        setOptimisticOrder((prev) =>
          prev?.group === group && prev.orderedIds === nextIds ? null : prev
        )
      })
    }

    cleanupDragRef.current = detach
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onEnd)
    window.addEventListener("pointercancel", onCancel)
  }

  async function handleSubmitNew() {
    const text = draft.trim()
    if (!text) return
    if (await onAddTodos([text], addAsDaily ? "daily" : undefined)) setDraft("")
  }

  async function handlePasteNew(event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text")
    if (!pasted.includes("\n")) return
    const lines = parsePastedLines(pasted)
    if (lines.length <= 1) return
    event.preventDefault()
    if (await onAddTodos(lines, addAsDaily ? "daily" : undefined)) setDraft("")
  }

  async function commitEdit(todo: TodoItem) {
    if (busy) return
    const trimmed = editingText.trim()
    if (
      !trimmed ||
      trimmed === todo.text ||
      (await onUpdateTodo(todo.id, trimmed))
    ) {
      setEditingId((id) => (id === todo.id ? null : id))
    }
  }

  const periodLabel = PERIOD_LABELS[currentPeriod]

  function renderTodoRow(
    todo: TodoItem,
    doneToday = false,
    dragOptions?: { group: TodoSortGroup; groupIds: string[] }
  ) {
    const daily = isDailyTodo(todo)
    const isEditing = editingId === todo.id
    const isCompleting = !doneToday && completingIds.has(todo.id)
    const canDrag =
      Boolean(dragOptions) &&
      dragOptions!.groupIds.length > 1 &&
      !doneToday &&
      !isEditing &&
      !busy
    const isDragging =
      dragState !== null &&
      dragOptions !== undefined &&
      dragState.group === dragOptions.group &&
      dragState.activeId === todo.id
    const dropPosition =
      dragState !== null &&
      dragOptions !== undefined &&
      dragState.group === dragOptions.group &&
      dragState.activeId !== todo.id &&
      dragState.overId === todo.id
        ? dragState.position
        : undefined

    return (
      <li
        key={todo.id}
        data-todo-drag-id={dragOptions ? todo.id : undefined}
        data-dragging={isDragging ? "true" : undefined}
        data-drop-position={dropPosition}
        className={
          isCompleting
            ? "daylog-todo-row group relative flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 opacity-55 transition-[opacity,background-color] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
            : doneToday
              ? "daylog-todo-row group relative flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-sidebar-accent/50"
              : "daylog-todo-row group relative flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-sidebar-accent/70"
        }
      >
        {dragOptions && dragOptions.groupIds.length > 1 && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            tabIndex={canDrag ? 0 : -1}
            disabled={!canDrag}
            aria-label={`拖动调整「${todo.text}」顺序`}
            title="拖动排序"
            className={
              isDragging
                ? "mt-0.5 size-5 shrink-0 touch-none cursor-grabbing p-0 text-brand opacity-100"
                : "mt-0.5 size-5 shrink-0 touch-none cursor-grab p-0 text-muted-foreground opacity-55 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-65 sm:group-hover:opacity-65 hover:text-foreground active:cursor-grabbing"
            }
            onPointerDown={(event) =>
              startTodoDrag(event, dragOptions.group, todo.id, dragOptions.groupIds)
            }
          >
            <GripVertical aria-hidden="true" className="size-3.5" />
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-state={
            doneToday ? "done" : isCompleting ? "completing" : "idle"
          }
          className="daylog-todo-check group/check mt-0.5 size-5 shrink-0 rounded-full border p-0"
          aria-label={
            doneToday
              ? `取消「${todo.text}」今日完成标记`
              : daily
                ? `标记每日循环「${todo.text}」今日已完成`
                : `标记「${todo.text}」为已完成`
          }
          disabled={busy || isCompleting}
          onClick={() =>
            doneToday ? void onToggleTodo(todo) : handleCheckActiveTodo(todo)
          }
        >
          <Check
            aria-hidden="true"
            className={
              doneToday
                ? "size-3"
                : isCompleting
                  ? "size-3 scale-100 opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                  : "size-3 scale-75 text-brand opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] group-hover/check:scale-100 group-hover/check:opacity-65"
            }
          />
        </Button>

        <div className="min-w-0 flex-1 pt-0.5">
          {isEditing ? (
            <Input
              type="text"
              value={editingText}
              readOnly={busy}
              autoFocus
              onChange={(event) => setEditingText(event.target.value)}
              onCompositionStart={ime.onCompositionStart}
              onCompositionEnd={ime.onCompositionEnd}
              onBlur={() => void commitEdit(todo)}
              onKeyDown={(event) => {
                if (ime.isImeKeyEvent(event)) return
                if (event.key === "Enter") {
                  event.preventDefault()
                  void commitEdit(todo)
                } else if (event.key === "Escape") {
                  setEditingId(null)
                }
              }}
              aria-label="编辑待办内容"
              className="h-7 bg-card text-sm"
            />
          ) : (
            <div className="space-y-0.5">
              <p
                className={
                  doneToday || isCompleting
                    ? "text-sm leading-snug text-muted-foreground line-through break-words"
                    : "text-sm leading-snug text-foreground break-words"
                }
              >
                {renderTaggedText(todo.text, onSelectTag)}
              </p>
              {!daily && todo.loggedCount > 0 && (
                <p className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                  已推进记录 {todo.loggedCount} 次
                </p>
              )}
            </div>
          )}
        </div>

        {!isEditing && (
          <div className="flex shrink-0 items-center gap-2 opacity-100 transition-opacity sm:gap-1 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-9 sm:size-6"
              aria-label={`将「${todo.text}」记入${selectedDateLabel}${periodLabel}`}
              title={`记入${selectedDateLabel}${periodLabel}`}
              onClick={() => void onLogTodoToPeriod(todo, currentPeriod, false)}
            >
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-9 sm:size-6"
                    aria-label={`「${todo.text}」更多操作`}
                  />
                }
              >
                <MoreHorizontal aria-hidden="true" className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {!doneToday && (
                  <>
                    <DropdownMenuItem
                      onClick={() =>
                        void onLogTodoToPeriod(todo, currentPeriod, true)
                      }
                    >
                      <Check aria-hidden="true" className="size-4" />
                      完成并记入{periodLabel}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                {PERIOD_ORDER.map((period) => (
                  <DropdownMenuItem
                    key={period}
                    onClick={() => void onLogTodoToPeriod(todo, period, false)}
                  >
                    <ArrowUpRight aria-hidden="true" className="size-4" />
                    记入{selectedDateLabel}
                    {PERIOD_LABELS[period]}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={busy}
                  onClick={() =>
                    void onSetTodoRecurrence(todo, daily ? null : "daily")
                  }
                >
                  <Repeat aria-hidden="true" className="size-4" />
                  {daily ? "改为普通待办" : "设为每日循环"}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={busy || editingId !== null}
                  onClick={() => {
                    setEditingId(todo.id)
                    setEditingText(todo.text)
                  }}
                >
                  <Pencil aria-hidden="true" className="size-4" />
                  编辑待办
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => void onDeleteTodo(todo)}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                  删除待办
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </li>
    )
  }

  return (
    <section aria-label="计划待办池" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">待办池</h2>
        <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
          {pendingTotalCount} 项待做
        </span>
      </div>

      <div className="flex items-center gap-1.5">
        <Input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onPaste={handlePasteNew}
          onKeyDown={(event) => {
            if (ime.isImeKeyEvent(event)) return
            if (event.key === "Enter") {
              event.preventDefault()
              void handleSubmitNew()
            }
          }}
          placeholder={
            addAsDaily ? "新增每日循环，回车添加" : "写下计划待办，回车添加"
          }
          aria-label={addAsDaily ? "新增每日循环待办" : "新增计划待办"}
          className="h-9 min-w-0 flex-1 bg-card text-sm sm:h-8"
          disabled={busy}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-pressed={addAsDaily}
          aria-label={
            addAsDaily
              ? "已开启每日循环模式，点击切回普通待办"
              : "切换为新增每日循环待办"
          }
          title={addAsDaily ? "每日循环模式（点击关闭）" : "设为每日循环"}
          className={
            addAsDaily
              ? "daylog-daily-toggle size-9 shrink-0 border sm:size-8"
              : "size-9 shrink-0 text-muted-foreground sm:size-8"
          }
          disabled={busy}
          onClick={() => setAddAsDaily((prev) => !prev)}
        >
          <Repeat aria-hidden="true" className="size-4" />
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="size-9 shrink-0 sm:size-8"
          aria-label={addAsDaily ? "添加每日循环待办" : "添加待办"}
          disabled={busy || !draft.trim()}
          onClick={() => void handleSubmitNew()}
        >
          <Plus aria-hidden="true" className="size-4" />
        </Button>
      </div>

      {dailyTodos.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
              <Repeat
                aria-hidden="true"
                className={
                  dailyPendingTodos.length > 0
                    ? "size-3.5 text-brand"
                    : "size-3.5 text-muted-foreground"
                }
              />
              <span>每日循环</span>
            </span>
            {dailyPendingTodos.length > 0 ? (
              <span className="daylog-daily-badge rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums whitespace-nowrap">
                还剩 {dailyPendingTodos.length} 项
              </span>
            ) : (
              <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                今日 {dailyTodos.length}/{dailyTodos.length}
              </span>
            )}
          </div>

          <ul
            ref={(el) => {
              listRefs.current.daily = el
            }}
            data-todo-drag-group="daily"
            className="space-y-1"
          >
            {dailyPendingTodos.map((todo) =>
              renderTodoRow(todo, false, {
                group: "daily",
                groupIds: dailyPendingTodos.map((item) => item.id),
              })
            )}
            {dailyCompletedTodos.map((todo) => renderTodoRow(todo, true))}
          </ul>
        </div>
      )}

      {activeTodos.length === 0 ? (
        dailyTodos.length === 0 && (
          <p className="rounded-lg bg-surface-sunken px-3 py-4 text-center text-xs text-muted-foreground text-balance">
            暂无未完成待办，计划好要做的事先记在这里。
          </p>
        )
      ) : (
        <div className="space-y-1.5">
          {dailyTodos.length > 0 && (
            <p className="px-1 pt-1 text-xs font-medium text-muted-foreground">
              计划待办
            </p>
          )}
          <ul
            ref={(el) => {
              listRefs.current.normal = el
            }}
            data-todo-drag-group="normal"
            className="space-y-1"
          >
            {activeTodos.map((todo) =>
              renderTodoRow(todo, false, {
                group: "normal",
                groupIds: activeTodos.map((item) => item.id),
              })
            )}
          </ul>
        </div>
      )}

      {completedTodos.length > 0 && (
        <div className="pt-1">
          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-8 gap-1 px-1.5 text-xs text-muted-foreground sm:h-7"
              onClick={() => setShowCompleted((prev) => !prev)}
            >
              {showCompleted ? (
                <ChevronDown aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-3.5" />
              )}
              <span className="tabular-nums">
                已完成（{completedTodos.length}）
              </span>
            </Button>

            {showCompleted && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-8 px-2 text-xs text-muted-foreground sm:h-7"
                onClick={() => void onClearCompleted()}
              >
                清空已完成
              </Button>
            )}
          </div>

          {showCompleted && (
            <ul className="mt-1 space-y-1">
              {completedTodos.map((todo) => (
                <li
                  key={todo.id}
                  className="group flex items-start gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-sidebar-accent/50"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    data-state="done"
                    className="daylog-todo-check mt-0.5 size-5 shrink-0 rounded-full border p-0"
                    aria-label={`恢复「${todo.text}」为未完成`}
                    onClick={() => void onToggleTodo(todo)}
                  >
                    <Check aria-hidden="true" className="size-3" />
                  </Button>
                  <span className="min-w-0 flex-1 pt-0.5 text-sm leading-snug text-muted-foreground line-through break-words">
                    {todo.text}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="size-8 shrink-0 opacity-100 sm:size-6 sm:opacity-0 sm:group-hover:opacity-100"
                    aria-label={`删除已完成待办「${todo.text}」`}
                    onClick={() => void onDeleteTodo(todo)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
