import * as React from "react"
import {
  ArrowRight,
  CalendarPlus,
  CornerDownLeft,
  MoreHorizontal,
  Pencil,
  Trash2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useImeGuard } from "@/lib/daylog/ime"
import type { DaylogSettings, LogEntry, PeriodKey } from "@/lib/daylog/types"
import {
  formatPeriodRangeHint,
  getNextPeriodTarget,
  parsePastedLines,
  PERIOD_LABELS,
  PERIOD_ORDER,
  shiftDateKey,
} from "@/lib/daylog/utils"

interface PeriodSectionProps {
  dateKey: string
  period: PeriodKey
  entries: LogEntry[]
  isCurrentPeriod: boolean
  settings: DaylogSettings
  busy: boolean
  onAddEntries: (period: PeriodKey, texts: string[]) => Promise<boolean>
  onUpdateEntry: (id: string, text: string) => Promise<boolean>
  onMoveEntry: (id: string, date: string, period: PeriodKey) => Promise<void>
  onContinueEntry: (
    entry: LogEntry,
    targetDate: string,
    targetPeriod: PeriodKey,
    targetLabel: string
  ) => Promise<void>
  onDeleteEntry: (entry: LogEntry) => Promise<void>
  onSelectTag: (tag: string) => void
}

function renderEntryText(
  text: string,
  onSelectTag: (tag: string) => void
): React.ReactNode {
  const parts = text.split(/((?:^|\s)#[\p{L}\p{N}_\-/]{1,24})/gu)
  return parts.map((part, index) => {
    const match = /^(\s*)#([\p{L}\p{N}_\-/]{1,24})$/u.exec(part)
    if (!match) return <React.Fragment key={index}>{part}</React.Fragment>
    const [, leadingSpace, tag] = match
    return (
      <React.Fragment key={index}>
        {leadingSpace}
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
      </React.Fragment>
    )
  })
}

export function PeriodSection({
  dateKey,
  period,
  entries,
  isCurrentPeriod,
  settings,
  busy,
  onAddEntries,
  onUpdateEntry,
  onMoveEntry,
  onContinueEntry,
  onDeleteEntry,
  onSelectTag,
}: PeriodSectionProps) {
  const [draft, setDraft] = React.useState("")
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [editingText, setEditingText] = React.useState("")
  const inputRef = React.useRef<HTMLInputElement>(null)
  const ime = useImeGuard()

  const label = PERIOD_LABELS[period]
  const rangeHint = formatPeriodRangeHint(period, settings)
  const nextTarget = getNextPeriodTarget(dateKey, period)
  const tomorrowKey = shiftDateKey(dateKey, 1)
  const isQuietEmpty = !isCurrentPeriod && entries.length === 0
  const hasDraft = Boolean(draft.trim())

  async function handleSubmitNew() {
    const trimmed = draft.trim()
    if (!trimmed) return
    if (await onAddEntries(period, [trimmed])) setDraft("")
  }

  async function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text")
    if (!pasted.includes("\n")) return
    const lines = parsePastedLines(pasted)
    if (lines.length <= 1) return
    event.preventDefault()
    if (await onAddEntries(period, lines)) setDraft("")
  }

  async function commitEdit(entry: LogEntry) {
    if (busy) return
    const trimmed = editingText.trim()
    if (
      !trimmed ||
      trimmed === entry.text ||
      (await onUpdateEntry(entry.id, trimmed))
    ) {
      setEditingId((id) => (id === entry.id ? null : id))
    }
  }

  return (
    <section
      aria-label={`${label}记录`}
      className={
        isCurrentPeriod
          ? "daylog-period-current -mx-4 border-y border-border px-4 py-4 transition-[background-color,border-color] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] sm:mx-0 sm:rounded-xl sm:border sm:px-5 sm:py-4"
          : isQuietEmpty
            ? "daylog-period-quiet -mx-4 border-y border-border/80 px-4 py-3 transition-[background-color,border-color] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] sm:mx-0 sm:rounded-xl sm:border sm:px-5 sm:py-3.5"
            : "-mx-4 border-y border-border bg-card px-4 py-3.5 transition-[background-color,border-color] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] sm:mx-0 sm:rounded-xl sm:border sm:px-5 sm:py-4"
      }
    >
      <div
        className={
          isQuietEmpty
            ? "mb-2 flex items-center justify-between gap-3"
            : "mb-2.5 flex items-center justify-between gap-3"
        }
      >
        <div className="flex items-center gap-2.5">
          <h2
            className={
              isQuietEmpty
                ? "text-sm font-medium text-foreground-secondary"
                : "text-sm font-semibold text-foreground"
            }
          >
            {label}
          </h2>
          <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
            {rangeHint}
          </span>
          {isCurrentPeriod && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-brand whitespace-nowrap">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-brand"
              />
              当前时段
            </span>
          )}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
          {entries.length > 0 ? `${entries.length} 项` : "—"}
        </span>
      </div>

      {entries.length > 0 && (
        <ol className="mb-2.5 divide-y divide-border/60">
          {entries.map((entry, index) => {
            const isEditing = editingId === entry.id
            return (
              <li
                key={entry.id}
                className="daylog-enter group flex items-start gap-2.5 py-2 first:pt-0.5 last:pb-0.5"
              >
                <span className="w-5 shrink-0 pt-0.5 text-right text-xs text-muted-foreground tabular-nums select-none">
                  {index + 1}.
                </span>

                <div className="min-w-0 flex-1">
                  {isEditing ? (
                    <Input
                      type="text"
                      value={editingText}
                      readOnly={busy}
                      autoFocus
                      onChange={(event) => setEditingText(event.target.value)}
                      onCompositionStart={ime.onCompositionStart}
                      onCompositionEnd={ime.onCompositionEnd}
                      onBlur={() => void commitEdit(entry)}
                      onKeyDown={(event) => {
                        if (ime.isImeKeyEvent(event)) return
                        if (event.key === "Enter") {
                          event.preventDefault()
                          void commitEdit(entry)
                        } else if (event.key === "Escape") {
                          setEditingId(null)
                        }
                      }}
                      aria-label="编辑手账条目"
                      className="h-8 bg-background text-sm"
                    />
                  ) : (
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span
                        className="text-sm leading-relaxed text-foreground break-words"
                        onDoubleClick={() => {
                          if (busy || editingId) return
                          setEditingId(entry.id)
                          setEditingText(entry.text)
                        }}
                      >
                        {renderEntryText(entry.text, onSelectTag)}
                      </span>
                      {entry.continuationCount && entry.continuationCount > 1 && (
                        <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                          延续第 {entry.continuationCount} 次
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {!isEditing && (
                  <div className="flex shrink-0 items-center gap-2 opacity-100 transition-opacity sm:gap-1 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="size-9 sm:size-7"
                            aria-label={`操作记录「${entry.text}」`}
                          />
                        }
                      >
                        <MoreHorizontal aria-hidden="true" className="size-4" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem
                          onClick={() =>
                            void onContinueEntry(
                              entry,
                              nextTarget.date,
                              nextTarget.period,
                              nextTarget.label
                            )
                          }
                        >
                          <ArrowRight aria-hidden="true" className="size-4" />
                          续记到{nextTarget.label}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() =>
                            void onContinueEntry(
                              entry,
                              tomorrowKey,
                              "afternoon",
                              "次日下午"
                            )
                          }
                        >
                          <CalendarPlus aria-hidden="true" className="size-4" />
                          续记到次日下午
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>移至其他时段</DropdownMenuLabel>
                          {PERIOD_ORDER.filter((p) => p !== period).map(
                            (targetPeriod) => (
                              <DropdownMenuItem
                                key={targetPeriod}
                                onClick={() =>
                                  void onMoveEntry(entry.id, dateKey, targetPeriod)
                                }
                              >
                                移到当日{PERIOD_LABELS[targetPeriod]}
                              </DropdownMenuItem>
                            )
                          )}
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={busy || editingId !== null}
                          onClick={() => {
                            setEditingId(entry.id)
                            setEditingText(entry.text)
                          }}
                        >
                          <Pencil aria-hidden="true" className="size-4" />
                          编辑内容
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => void onDeleteEntry(entry)}
                        >
                          <Trash2 aria-hidden="true" className="size-4" />
                          删除记录
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}

      <div className="daylog-composer flex items-center gap-1 rounded-lg border pr-1">
        <Input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onCompositionStart={ime.onCompositionStart}
          onCompositionEnd={ime.onCompositionEnd}
          onPaste={handlePaste}
          onKeyDown={(event) => {
            if (ime.isImeKeyEvent(event)) return
            if (event.key === "Enter") {
              event.preventDefault()
              void handleSubmitNew()
            }
          }}
          placeholder={
            isCurrentPeriod
              ? "记下刚完成的事，回车保存"
              : `补充一条${label}记录`
          }
          aria-label={`新增${label}记录`}
          className="h-9 min-w-0 flex-1 border-0 bg-transparent text-sm shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent sm:h-8"
          disabled={busy}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={
            hasDraft
              ? "size-8 shrink-0 rounded-md bg-brand text-brand-foreground opacity-100 transition-[background-color,color,opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] hover:bg-brand/90 hover:text-brand-foreground sm:size-6"
              : "size-8 shrink-0 rounded-md text-muted-foreground opacity-40 transition-[background-color,color,opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)] sm:size-6"
          }
          aria-label={`提交${label}记录`}
          disabled={busy || !hasDraft}
          onClick={() => void handleSubmitNew()}
        >
          <CornerDownLeft aria-hidden="true" className="size-3.5" />
        </Button>
      </div>
    </section>
  )
}
