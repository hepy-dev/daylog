import * as React from "react"
import { ArrowLeft, Dumbbell, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { WorkoutSession, WorkoutSplit } from "@/lib/daylog/types"
import {
  computeWorkoutStats,
  formatShortDate,
  WORKOUT_SPLIT_LABELS,
  WORKOUT_SPLIT_ORDER,
} from "@/lib/daylog/utils"

interface WorkoutViewProps {
  workouts: WorkoutSession[]
  todayKey: string
  busy: boolean
  onSelectDate: (dateKey: string) => void
  onSetWorkout: (
    date: string,
    split: WorkoutSplit,
    note?: string | null
  ) => Promise<boolean>
  onDeleteWorkout: (workout: WorkoutSession) => Promise<void>
  onClose: () => void
}

const SPLIT_FILL_VARS: Record<WorkoutSplit, string> = {
  chest: "var(--brand)",
  back: "var(--info)",
  legs: "var(--success)",
}

const HEATMAP_WEEKDAY_LABELS = ["一", "", "", "四", "", "", "日"]

function formatDaysAgo(daysAgo: number): string {
  if (daysAgo === 0) return "今天"
  if (daysAgo === 1) return "昨天"
  return `${daysAgo} 天前`
}

export function WorkoutView({
  workouts,
  todayKey,
  busy,
  onSelectDate,
  onSetWorkout,
  onDeleteWorkout,
  onClose,
}: WorkoutViewProps) {
  const [range, setRange] = React.useState<"30d" | "all">("30d")

  const stats = React.useMemo(
    () => computeWorkoutStats(workouts, todayKey),
    [workouts, todayKey]
  )

  const activeCounts =
    range === "30d" ? stats.last30SplitCounts : stats.allSplitCounts
  const rangeTotal =
    activeCounts.chest + activeCounts.back + activeCounts.legs

  const stackedSegments = React.useMemo(() => {
    if (rangeTotal <= 0) return []
    let cursor = 0
    return WORKOUT_SPLIT_ORDER.map((split) => {
      const count = activeCounts[split]
      const width = (count / rangeTotal) * 100
      const seg = { split, x: cursor, width, count }
      cursor += width
      return seg
    }).filter((seg) => seg.width > 0)
  }, [activeCounts, rangeTotal])

  const sortedWorkouts = React.useMemo(
    () => [...workouts].sort((a, b) => b.date.localeCompare(a.date)),
    [workouts]
  )

  const todayWorkout = React.useMemo(
    () => workouts.find((item) => item.date === todayKey) ?? null,
    [workouts, todayKey]
  )

  return (
    <section aria-label="力量训练记录与统计" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Dumbbell
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
            <h1 className="text-xl font-semibold tracking-tight text-foreground">
              训练记录
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            按胸、背、腿三分化轻量打卡，肩和手臂归入当次主项。
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 sm:h-8"
          onClick={onClose}
        >
          <ArrowLeft aria-hidden="true" className="size-3.5" />
          返回手账
        </Button>
      </div>

      <div className="grid grid-cols-3 divide-x divide-border rounded-xl border bg-card">
        <div className="px-4 py-3 text-center sm:px-5">
          <p className="text-xs text-muted-foreground">本周</p>
          <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
            {stats.thisWeekCount}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              次
            </span>
          </p>
        </div>
        <div className="px-4 py-3 text-center sm:px-5">
          <p className="text-xs text-muted-foreground">本月</p>
          <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
            {stats.thisMonthCount}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              次
            </span>
          </p>
        </div>
        <div className="px-4 py-3 text-center sm:px-5">
          <p className="text-xs text-muted-foreground">
            {range === "30d" ? "近 30 天" : "累计"}
          </p>
          <p className="mt-1 text-lg font-semibold text-foreground tabular-nums">
            {range === "30d" ? stats.last30DaysCount : stats.totalCount}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              次
            </span>
          </p>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-foreground">
            三分化节奏与分布
          </h2>
          <div
            role="tablist"
            aria-label="统计时间范围"
            data-count="2"
            data-index={range === "30d" ? "0" : "1"}
            className="daylog-segment-track grid w-44 grid-cols-2 rounded-lg p-1"
          >
            <span aria-hidden="true" className="daylog-segment-thumb" />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="tab"
              aria-selected={range === "30d"}
              className={
                range === "30d"
                  ? "relative z-10 h-7 text-xs font-medium text-foreground hover:bg-transparent"
                  : "relative z-10 h-7 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground"
              }
              onClick={() => setRange("30d")}
            >
              近 30 天
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              role="tab"
              aria-selected={range === "all"}
              className={
                range === "all"
                  ? "relative z-10 h-7 text-xs font-medium text-foreground hover:bg-transparent"
                  : "relative z-10 h-7 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground"
              }
              onClick={() => setRange("all")}
            >
              全部
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
          {WORKOUT_SPLIT_ORDER.map((split) => {
            const latest = stats.daysSinceSplit[split]
            const count = activeCounts[split]
            return (
              <div
                key={split}
                className="rounded-lg bg-surface-sunken px-3 py-2.5 sm:px-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
                    <span
                      aria-hidden="true"
                      data-split={split}
                      className="daylog-split-dot size-2 rounded-full"
                    />
                    {WORKOUT_SPLIT_LABELS[split]}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {count} 次
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-medium text-foreground-secondary tabular-nums">
                  {latest ? formatDaysAgo(latest.daysAgo) : "尚未记录"}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {latest ? `上次 ${formatShortDate(latest.date)}` : "—"}
                </p>
              </div>
            )
          })}
        </div>

        <div className="space-y-1.5 pt-0.5">
          <svg
            viewBox="0 0 100 6"
            preserveAspectRatio="none"
            className="h-2 w-full overflow-hidden rounded-full bg-surface-sunken"
            role="img"
            aria-label={`胸 ${activeCounts.chest} 次、背 ${activeCounts.back} 次、腿 ${activeCounts.legs} 次`}
          >
            {stackedSegments.map((seg) => (
              <rect
                key={seg.split}
                x={seg.x}
                y={0}
                width={seg.width}
                height={6}
                fill={SPLIT_FILL_VARS[seg.split]}
              />
            ))}
          </svg>
          {rangeTotal > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
              {WORKOUT_SPLIT_ORDER.map((split) => {
                const count = activeCounts[split]
                const pct = Math.round((count / rangeTotal) * 100)
                return (
                  <span key={split} className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      data-split={split}
                      className="daylog-split-dot size-1.5 rounded-full"
                    />
                    {WORKOUT_SPLIT_LABELS[split]} {count} 次（{pct}%）
                  </span>
                )
              })}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              {range === "30d" ? "近 30 天暂无训练记录。" : "暂无训练记录。"}
            </p>
          )}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            近 12 周打卡
          </h2>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            {WORKOUT_SPLIT_ORDER.map((split) => (
              <span key={split} className="inline-flex items-center gap-1">
                <span
                  aria-hidden="true"
                  data-split={split}
                  className="daylog-split-dot size-2 rounded-sm"
                />
                {WORKOUT_SPLIT_LABELS[split]}
              </span>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div className="mx-auto flex w-fit items-stretch gap-2">
            <div
              aria-hidden="true"
              className="grid grid-rows-7 gap-1.5 sm:gap-2"
            >
              {HEATMAP_WEEKDAY_LABELS.map((label, idx) => (
                <span
                  key={idx}
                  className="flex h-4 items-center justify-end pr-0.5 text-xs leading-none text-muted-foreground sm:h-6"
                >
                  {label}
                </span>
              ))}
            </div>

            <div
              className="grid w-fit grid-flow-col grid-rows-7 gap-1.5 sm:gap-2"
              role="group"
              aria-label="近 12 周训练日历格子"
            >
              {stats.heatmapCells.map((cell) => {
                const splitLabel = cell.split
                  ? WORKOUT_SPLIT_LABELS[cell.split]
                  : "休息"
                return (
                  <Button
                    key={cell.date}
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    data-split={cell.split ?? undefined}
                    data-today={cell.isToday ? "true" : undefined}
                    data-future={cell.isFuture ? "true" : undefined}
                    aria-label={`${cell.date}：${splitLabel}`}
                    title={`${cell.date} · ${splitLabel}`}
                    className="daylog-heatmap-cell size-4 min-w-0 rounded-sm p-0 sm:size-6"
                    onClick={() => onSelectDate(cell.date)}
                  />
                )
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-3 rounded-xl border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">历史记录</h2>
          <span className="text-xs text-muted-foreground tabular-nums">
            共 {sortedWorkouts.length} 次
          </span>
        </div>

        {sortedWorkouts.length === 0 ? (
          <div className="space-y-3 rounded-lg bg-surface-sunken px-4 py-6 text-center">
            <p className="text-sm text-muted-foreground">
              还没有训练记录，先打今天的第一张卡吧。
            </p>
            <div className="flex items-center justify-center gap-2">
              {WORKOUT_SPLIT_ORDER.map((split) => (
                <Button
                  key={split}
                  type="button"
                  variant="outline"
                  size="sm"
                  data-split={split}
                  data-active={todayWorkout?.split === split ? "true" : "false"}
                  className="daylog-split-pill h-9 gap-1.5 px-3 sm:h-8"
                  disabled={busy}
                  onClick={() => void onSetWorkout(todayKey, split)}
                >
                  <span
                    aria-hidden="true"
                    data-split={split}
                    className="daylog-split-dot size-2 rounded-full"
                  />
                  今日练{WORKOUT_SPLIT_LABELS[split]}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {sortedWorkouts.map((session) => (
              <li
                key={session.id}
                className="group flex items-center justify-between gap-3 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="h-7 shrink-0 px-2 text-xs text-muted-foreground tabular-nums hover:text-foreground"
                    onClick={() => onSelectDate(session.date)}
                  >
                    {session.date}
                  </Button>
                  <span
                    data-split={session.split}
                    className="daylog-split-badge inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium"
                  >
                    {WORKOUT_SPLIT_LABELS[session.split]}
                  </span>
                  {session.note && (
                    <span className="min-w-0 truncate text-sm text-foreground-secondary">
                      {session.note}
                    </span>
                  )}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-8 shrink-0 text-muted-foreground opacity-100 hover:text-destructive sm:size-7 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100"
                  aria-label={`删除 ${session.date} 训练记录`}
                  disabled={busy}
                  onClick={() => void onDeleteWorkout(session)}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
