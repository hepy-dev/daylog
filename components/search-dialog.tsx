"use client"

import * as React from "react"
import { CalendarDays, Hash, Search } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import type { DaylogStore } from "@/lib/daylog/types"
import {
  collectAllTags,
  formatShortDate,
  isDailyTodo,
  isTodoDoneOnDate,
  PERIOD_LABELS,
} from "@/lib/daylog/utils"

interface SearchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  store: DaylogStore
  todayKey: string
  onSelectDate: (dateKey: string) => void
  onSelectTag: (tag: string) => void
}

export function SearchDialog({
  open,
  onOpenChange,
  store,
  todayKey,
  onSelectDate,
  onSelectTag,
}: SearchDialogProps) {
  const [query, setQuery] = React.useState("")
  const inputRef = React.useRef<HTMLInputElement>(null)

  React.useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40)
    return () => window.clearTimeout(timer)
  }, [open])

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) setQuery("")
    onOpenChange(nextOpen)
  }

  const allTags = React.useMemo(() => collectAllTags(store), [store])

  const normalized = query.trim().toLowerCase()

  const matchedEntries = React.useMemo(() => {
    if (!normalized) return []
    return store.entries
      .filter((item) => item.text.toLowerCase().includes(normalized))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, 30)
  }, [normalized, store.entries])

  const matchedTodos = React.useMemo(() => {
    if (!normalized) return []
    return store.todos
      .filter((item) => item.text.toLowerCase().includes(normalized))
      .slice(0, 12)
  }, [normalized, store.todos])

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[82dvh] overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>检索历史记录与标签</DialogTitle>
          <DialogDescription>
            按关键词查找任意日期的推进记录，或点选标签查看跨天脉络。
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="输入关键词或 #标签"
            aria-label="搜索历史记录与待办"
            className="h-9 pl-8"
          />
        </div>

        {!normalized ? (
          <div className="space-y-3 overflow-y-auto py-1">
            {allTags.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-medium text-muted-foreground">
                  常用标签
                </p>
                <div className="flex flex-wrap gap-2">
                  {allTags.map(({ tag, count }) => (
                    <Button
                      key={tag}
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-8 gap-1 px-2.5 font-normal"
                      onClick={() => {
                        onSelectTag(tag)
                        onOpenChange(false)
                      }}
                    >
                      <Hash aria-hidden="true" className="size-3 text-muted-foreground" />
                      <span>{tag}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {count}
                      </span>
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-muted-foreground text-balance">
                记录时写上 #主题 即可在此快速汇总同线进展。
              </p>
            )}
          </div>
        ) : matchedEntries.length === 0 && matchedTodos.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground text-balance">
            没有找到包含「{query.trim()}」的记录。
          </div>
        ) : (
          <div className="max-h-80 space-y-4 overflow-y-auto pr-1">
            {matchedEntries.length > 0 && (
              <div className="space-y-1">
                <p className="px-1 text-xs font-medium text-muted-foreground tabular-nums">
                  手账记录（{matchedEntries.length} 条）
                </p>
                <ul className="space-y-1">
                  {matchedEntries.map((entry) => (
                    <li key={entry.id}>
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-auto w-full items-start justify-between gap-3 px-2.5 py-2 text-left font-normal whitespace-normal"
                        onClick={() => {
                          onSelectDate(entry.date)
                          onOpenChange(false)
                        }}
                      >
                        <span className="min-w-0 flex-1 text-sm leading-snug text-foreground">
                          {entry.text}
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground tabular-nums whitespace-nowrap">
                          <CalendarDays aria-hidden="true" className="size-3" />
                          {formatShortDate(entry.date)} {PERIOD_LABELS[entry.period]}
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {matchedTodos.length > 0 && (
              <div className="space-y-1">
                <p className="px-1 text-xs font-medium text-muted-foreground tabular-nums">
                  待办池（{matchedTodos.length} 项）
                </p>
                <ul className="space-y-1">
                  {matchedTodos.map((todo) => {
                    const daily = isDailyTodo(todo)
                    const done = isTodoDoneOnDate(todo, todayKey)
                    return (
                      <li
                        key={todo.id}
                        className="flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-sm text-foreground-secondary"
                      >
                        <span
                          className={
                            done ? "line-through text-muted-foreground" : ""
                          }
                        >
                          {todo.text}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground whitespace-nowrap">
                          {daily
                            ? done
                              ? "每日 · 今日已完成"
                              : "每日"
                            : done
                              ? "已完成"
                              : "待办"}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
