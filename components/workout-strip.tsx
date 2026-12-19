import * as React from "react"
import { Dumbbell, Pencil } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useImeGuard } from "@/lib/daylog/ime"
import type { WorkoutSession, WorkoutSplit } from "@/lib/daylog/types"
import {
  WORKOUT_SPLIT_LABELS,
  WORKOUT_SPLIT_ORDER,
} from "@/lib/daylog/utils"

interface WorkoutStripProps {
  dateKey: string
  label: string
  workout: WorkoutSession | null
  busy: boolean
  onSetWorkout: (
    date: string,
    split: WorkoutSplit,
    note?: string | null
  ) => Promise<boolean>
  onDeleteWorkout: (workout: WorkoutSession) => Promise<void>
}

export function WorkoutStrip({
  dateKey,
  label,
  workout,
  busy,
  onSetWorkout,
  onDeleteWorkout,
}: WorkoutStripProps) {
  const [editingNote, setEditingNote] = React.useState(false)
  const [noteDraft, setNoteDraft] = React.useState("")
  const ime = useImeGuard()

  function handleSplitClick(split: WorkoutSplit) {
    if (busy) return
    if (workout && workout.split === split) {
      void onDeleteWorkout(workout)
    } else {
      void onSetWorkout(dateKey, split)
    }
  }

  async function commitNote() {
    if (!workout || busy) return
    const nextTrimmed = noteDraft.trim()
    const prevTrimmed = (workout.note ?? "").trim()
    if (nextTrimmed === prevTrimmed) {
      setEditingNote(false)
      return
    }
    const ok = await onSetWorkout(dateKey, workout.split, nextTrimmed || null)
    if (ok) {
      setEditingNote(false)
    }
  }

  return (
    <section
      aria-label={label}
      className={
        workout
          ? "daylog-period-quiet rounded-xl border px-3.5 py-2.5 transition-colors sm:px-4"
          : "daylog-period-quiet rounded-xl border border-dashed px-3.5 py-2 transition-colors sm:px-4"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Dumbbell
            aria-hidden="true"
            className={
              workout
                ? "size-3.5 shrink-0 text-foreground-secondary"
                : "size-3.5 shrink-0 text-muted-foreground"
            }
          />
          <span
            className={
              workout
                ? "text-xs font-medium text-foreground-secondary whitespace-nowrap"
                : "text-xs font-medium text-muted-foreground whitespace-nowrap"
            }
          >
            {label}
          </span>
          {workout && !editingNote && workout.note && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                setNoteDraft(workout.note ?? "")
                setEditingNote(true)
              }}
              className="h-auto min-w-0 max-w-full justify-start truncate px-1.5 py-0.5 text-left text-xs font-normal text-muted-foreground hover:bg-transparent hover:text-foreground"
              title={workout.note}
            >
              · {workout.note}
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2 sm:gap-1.5">
          {WORKOUT_SPLIT_ORDER.map((split) => {
            const active = workout?.split === split
            return (
              <Button
                key={split}
                type="button"
                variant="ghost"
                size="xs"
                data-split={split}
                data-active={active ? "true" : "false"}
                aria-pressed={active}
                aria-label={
                  active
                    ? `取消${label}：${WORKOUT_SPLIT_LABELS[split]}`
                    : `记录${label}：${WORKOUT_SPLIT_LABELS[split]}`
                }
                disabled={busy}
                className={
                  active
                    ? "daylog-split-pill h-9 gap-1.5 rounded-md border px-3 text-xs font-medium sm:h-7 sm:px-2.5"
                    : "daylog-split-pill h-9 gap-1.5 rounded-md border px-3 text-xs font-normal sm:h-7 sm:px-2.5"
                }
                onClick={() => handleSplitClick(split)}
              >
                <span
                  aria-hidden="true"
                  data-split={split}
                  className={
                    active
                      ? "daylog-split-dot size-1.5 shrink-0 rounded-full opacity-100"
                      : "daylog-split-dot size-1.5 shrink-0 rounded-full opacity-55"
                  }
                />
                <span>{WORKOUT_SPLIT_LABELS[split]}</span>
              </Button>
            )
          })}

          {workout && !editingNote && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-8 text-muted-foreground hover:text-foreground sm:size-7"
              aria-label={workout.note ? "编辑训练备注" : "添加训练备注"}
              title={workout.note ? "编辑备注" : "加备注"}
              disabled={busy}
              onClick={() => {
                setNoteDraft(workout.note ?? "")
                setEditingNote(true)
              }}
            >
              <Pencil aria-hidden="true" className="size-3.5" />
            </Button>
          )}
        </div>
      </div>

      {workout && editingNote && (
        <div className="mt-2 flex items-center gap-2">
          <Input
            type="text"
            value={noteDraft}
            autoFocus
            readOnly={busy}
            maxLength={300}
            aria-label="训练备注"
            placeholder="顺手记一句状态或感受，回车保存（选填）"
            className="h-8 flex-1 bg-card text-xs sm:h-7"
            onChange={(event) => setNoteDraft(event.target.value)}
            onCompositionStart={ime.onCompositionStart}
            onCompositionEnd={ime.onCompositionEnd}
            onBlur={() => void commitNote()}
            onKeyDown={(event) => {
              if (ime.isImeKeyEvent(event)) return
              if (event.key === "Enter") {
                event.preventDefault()
                void commitNote()
              } else if (event.key === "Escape") {
                setNoteDraft(workout.note ?? "")
                setEditingNote(false)
              }
            }}
          />
        </div>
      )}
    </section>
  )
}
