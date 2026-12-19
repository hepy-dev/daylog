"use client"

import * as React from "react"
import { ChevronDown, ChevronRight } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { DaylogStore, WorkoutSession } from "@/lib/daylog/types"
import {
  formatShortDate,
  getDateRailBuckets,
  getRelativeDateLabel,
  parseDateKey,
  WORKOUT_SPLIT_LABELS,
} from "@/lib/daylog/utils"

const WEEKDAYS_SHORT = ["日", "一", "二", "三", "四", "五", "六"]

interface DateRailProps {
  store: DaylogStore
  todayKey: string
  selectedDate: string
  onSelectDate: (dateKey: string) => void
}

interface MonthGroup {
  monthKey: string
  label: string
  dates: string[]
  entryCount: number
}

export function DateRail({
  store,
  todayKey,
  selectedDate,
  onSelectDate,
}: DateRailProps) {
  const [archiveState, setArchiveState] = React.useState<
    "auto" | "open" | "closed"
  >("auto")
  const [monthState, setMonthState] = React.useState<Record<string, boolean>>(
    {}
  )

  const countsByDate = React.useMemo(() => {
    const map = new Map<string, number>()
    for (const entry of store.entries) {
      map.set(entry.date, (map.get(entry.date) ?? 0) + 1)
    }
    return map
  }, [store.entries])

  const workoutsByDate = React.useMemo(() => {
    const map = new Map<string, WorkoutSession>()
    for (const workout of store.workouts ?? []) {
      map.set(workout.date, workout)
    }
    return map
  }, [store.workouts])

  const { recentDates, olderDates } = React.useMemo(
    () =>
      getDateRailBuckets(
        {
          entries: store.entries,
          days: store.days,
          workouts: store.workouts ?? [],
        },
        todayKey,
        selectedDate
      ),
    [store.entries, store.days, store.workouts, todayKey, selectedDate]
  )

  const monthGroups = React.useMemo<MonthGroup[]>(() => {
    const todayYear = todayKey.slice(0, 4)
    const map = new Map<string, string[]>()
    for (const dateKey of olderDates) {
      const monthKey = dateKey.slice(0, 7)
      if (!map.has(monthKey)) map.set(monthKey, [])
      map.get(monthKey)!.push(dateKey)
    }
    return [...map.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([monthKey, dates]) => {
        const [year, monthStr] = monthKey.split("-")
        const monthNum = Number(monthStr)
        const label =
          year === todayYear ? `${monthNum} 月` : `${year} 年 ${monthNum} 月`
        const entryCount = dates.reduce(
          (sum, d) => sum + (countsByDate.get(d) ?? 0),
          0
        )
        return { monthKey, label, dates, entryCount }
      })
  }, [olderDates, todayKey, countsByDate])

  const isSelectedOlder = olderDates.includes(selectedDate)
  const selectedMonthKey = selectedDate.slice(0, 7)
  const isArchiveExpanded =
    archiveState === "auto" ? isSelectedOlder : archiveState === "open"

  function toggleMonth(monthKey: string, currentExpanded: boolean) {
    setMonthState((prev) => ({
      ...prev,
      [monthKey]: !currentExpanded,
    }))
  }

  function renderDateRow(dateKey: string, indented = false) {
    const isActive = dateKey === selectedDate
    const count = countsByDate.get(dateKey) ?? 0
    const workout = workoutsByDate.get(dateKey)
    const hasReflection = Boolean(store.days[dateKey]?.reflection?.trim())
    const relative = getRelativeDateLabel(dateKey, todayKey)
    const weekday = `周${WEEKDAYS_SHORT[parseDateKey(dateKey).getDay()] ?? ""}`

    return (
      <li key={dateKey}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-current={isActive ? "page" : undefined}
          className={
            isActive
              ? `${indented ? "pl-5 pr-2.5" : "px-2.5"} h-10 w-full justify-between bg-sidebar-accent text-sm font-medium text-foreground hover:bg-sidebar-accent sm:h-8`
              : `${indented ? "pl-5 pr-2.5" : "px-2.5"} h-10 w-full justify-between text-sm font-normal text-foreground-secondary hover:bg-sidebar-accent/70 hover:text-foreground sm:h-8`
          }
          onClick={() => onSelectDate(dateKey)}
        >
          <span className="inline-flex items-center gap-2 whitespace-nowrap">
            <span
              aria-hidden="true"
              className={
                isActive
                  ? "size-1.5 shrink-0 rounded-full bg-brand"
                  : "size-1.5 shrink-0 rounded-full bg-transparent"
              }
            />
            <span className="w-10 text-left tabular-nums">
              {formatShortDate(dateKey)}
            </span>
            <span className="text-xs text-muted-foreground">
              {relative || weekday}
            </span>
          </span>

          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
            {workout && (
              <span
                data-split={workout.split}
                title={`已练${WORKOUT_SPLIT_LABELS[workout.split]}`}
                className="daylog-split-dot size-1.5 shrink-0 rounded-full"
              >
                <span className="sr-only">
                  已练{WORKOUT_SPLIT_LABELS[workout.split]}
                </span>
              </span>
            )}
            {count > 0 ? (
              <span>{count} 条</span>
            ) : hasReflection ? (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-muted-foreground"
              />
            ) : (
              <span>—</span>
            )}
          </span>
        </Button>
      </li>
    )
  }

  return (
    <section aria-label="近期日期" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">近期日期</h2>
        {selectedDate !== todayKey && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="h-7 px-2 text-xs text-brand hover:bg-brand-soft hover:text-brand"
            onClick={() => onSelectDate(todayKey)}
          >
            回到今天
          </Button>
        )}
      </div>

      <ul className="space-y-0.5">
        {recentDates.map((dateKey) => renderDateRow(dateKey))}
      </ul>

      {monthGroups.length > 0 && (
        <div className="pt-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={isArchiveExpanded}
            className="h-9 w-full justify-between px-1.5 text-xs text-muted-foreground hover:text-foreground sm:h-7"
            onClick={() =>
              setArchiveState(isArchiveExpanded ? "closed" : "open")
            }
          >
            <span className="inline-flex items-center gap-1">
              {isArchiveExpanded ? (
                <ChevronDown aria-hidden="true" className="size-3.5" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-3.5" />
              )}
              <span>按月归档</span>
            </span>
            <span className="tabular-nums whitespace-nowrap">
              {monthGroups.length} 个月 · {olderDates.length} 天
            </span>
          </Button>

          {isArchiveExpanded && (
            <div className="mt-1 space-y-1">
              {monthGroups.map((group) => {
                const monthExpanded =
                  monthState[group.monthKey] ??
                  (isSelectedOlder && selectedMonthKey === group.monthKey)

                return (
                  <div key={group.monthKey} className="space-y-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={monthExpanded}
                      className="h-9 w-full justify-between px-2 text-xs font-medium text-foreground-secondary hover:bg-sidebar-accent/60 hover:text-foreground sm:h-7"
                      onClick={() => toggleMonth(group.monthKey, monthExpanded)}
                    >
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        {monthExpanded ? (
                          <ChevronDown
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground"
                          />
                        ) : (
                          <ChevronRight
                            aria-hidden="true"
                            className="size-3.5 text-muted-foreground"
                          />
                        )}
                        <span className="tabular-nums">{group.label}</span>
                      </span>
                      <span className="text-xs font-normal text-muted-foreground tabular-nums whitespace-nowrap">
                        {group.dates.length} 天
                      </span>
                    </Button>

                    {monthExpanded && (
                      <ul className="space-y-0.5">
                        {group.dates.map((dateKey) =>
                          renderDateRow(dateKey, true)
                        )}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
