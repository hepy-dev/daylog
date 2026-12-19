import * as React from "react"
import { Check, ChevronDown, Copy, Download } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { exportDaylog } from "@/lib/daylog/client"
import type { DaylogExportFormat, DaylogStore } from "@/lib/daylog/types"
import {
  formatDayMarkdown,
  formatRangeMarkdown,
  getRecentWeekKeys,
  getWorkoutByDate,
} from "@/lib/daylog/utils"

interface CopyMarkdownMenuProps {
  store: DaylogStore
  dateKey: string
  onNotify: (message: string) => void
}

export function CopyMarkdownMenu({
  store,
  dateKey,
  onNotify,
}: CopyMarkdownMenuProps) {
  const [copied, setCopied] = React.useState(false)
  const timerRef = React.useRef<number | null>(null)

  React.useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  async function copyText(content: string, label: string) {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      onNotify(label)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1500)
    } catch {
      onNotify("剪贴板不可用，请尝试下载 Markdown 文件")
    }
  }

  function handleCopyDay() {
    const md = formatDayMarkdown(
      dateKey,
      store.entries,
      store.days[dateKey]?.reflection ?? "",
      getWorkoutByDate(store.workouts, dateKey)
    )
    void copyText(md, "已复制当日 Markdown")
  }

  function handleCopyWeek() {
    const keys = getRecentWeekKeys(dateKey)
    const md = formatRangeMarkdown(keys, store, `近 7 日工作手账（截至 ${dateKey}）`)
    void copyText(md, "已复制近 7 日 Markdown")
  }

  async function handleExport(format: DaylogExportFormat, label: string) {
    try {
      const result = await exportDaylog(format, dateKey, store)
      if (result.saved) {
        onNotify(`已导出${label}`)
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : `导出${label}失败`)
    }
  }

  return (
    <div className="daylog-split-group inline-flex items-center rounded-lg border">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-10 gap-1.5 rounded-lg px-3 hover:bg-muted/80 sm:h-8 sm:rounded-r-none sm:px-2.5"
        onClick={handleCopyDay}
        aria-label="复制当日 Markdown"
      >
        <span className="relative inline-flex size-3.5 items-center justify-center">
          <Copy
            aria-hidden="true"
            className={
              copied
                ? "size-3.5 scale-75 opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                : "size-3.5 scale-100 opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
            }
          />
          <Check
            aria-hidden="true"
            className={
              copied
                ? "absolute size-3.5 scale-100 text-brand opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                : "absolute size-3.5 scale-75 text-brand opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
            }
          />
        </span>
        <span className="hidden sm:inline">复制</span>
      </Button>

      <span
        aria-hidden="true"
        className="hidden h-4 w-px bg-border sm:block"
      />

      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="hidden h-8 w-7 rounded-l-none rounded-r-lg text-muted-foreground hover:bg-muted/80 hover:text-foreground sm:inline-flex"
              aria-label="更多导出与复制选项"
            />
          }
        >
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={handleCopyDay}>
            <Copy aria-hidden="true" className="size-4" />
            复制当日 Markdown
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleCopyWeek}>
            <Copy aria-hidden="true" className="size-4" />
            复制近 7 日 Markdown
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => void handleExport("markdown-day", "当日 Markdown")}
          >
            <Download aria-hidden="true" className="size-4" />
            导出当日 Markdown
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void handleExport("markdown-week", "近 7 日 Markdown")}
          >
            <Download aria-hidden="true" className="size-4" />
            导出近 7 日 Markdown
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
