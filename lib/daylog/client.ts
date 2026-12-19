import { invoke, isTauri } from "@tauri-apps/api/core"

import type {
  DaylogAction,
  DaylogExportFormat,
  DaylogExportResult,
  DaylogPayload,
  DaylogStore,
} from "./types"
import {
  createEmptyStore,
  formatDayMarkdown,
  formatRangeMarkdown,
  getRecentWeekKeys,
  getWorkoutByDate,
} from "./utils.ts"

type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>

let customInvoke: InvokeFn | null = null

export function setClientInvokerForTest(fn: InvokeFn | null) {
  customInvoke = fn
}

export function isDesktopApp(): boolean {
  if (customInvoke) return true
  if (typeof window === "undefined") return false
  try {
    return isTauri()
  } catch {
    return "__TAURI_INTERNALS__" in window
  }
}

function getInvoker(): InvokeFn {
  if (customInvoke) return customInvoke
  return invoke
}

function normalizeInvokeError(error: unknown, fallback: string): Error {
  if (error instanceof Error && error.message) return error
  if (typeof error === "string" && error.trim()) return new Error(error.trim())
  return new Error(fallback)
}

function makePreviewPayload(store: DaylogStore = createEmptyStore()): DaylogPayload {
  return {
    store,
    dataDir: "浏览器预览模式（非桌面应用）",
    defaultDataDir: "~/Library/Application Support/com.local.daylog/data",
    isCustomDataDir: false,
    storagePath: "浏览器预览模式（请使用 Daylog.app 写入本地磁盘）",
    markdownDir: "浏览器预览模式",
  }
}

function buildClientExportContent(
  format: DaylogExportFormat,
  dateKey: string,
  store: DaylogStore
): { filename: string; content: string; mime: string } {
  if (format === "markdown-day") {
    const md = formatDayMarkdown(
      dateKey,
      store.entries,
      store.days[dateKey]?.reflection ?? "",
      getWorkoutByDate(store.workouts, dateKey)
    )
    return {
      filename: `daylog-${dateKey}.md`,
      content: `${md}\n`,
      mime: "text/markdown;charset=utf-8",
    }
  }
  if (format === "markdown-week") {
    const keys = getRecentWeekKeys(dateKey)
    const md = formatRangeMarkdown(keys, store, `近 7 日工作手账（截至 ${dateKey}）`)
    return {
      filename: `daylog-week-${dateKey}.md`,
      content: `${md}\n`,
      mime: "text/markdown;charset=utf-8",
    }
  }
  if (format === "markdown-all") {
    const dateSet = new Set<string>()
    store.entries.forEach((item) => dateSet.add(item.date))
    Object.entries(store.days).forEach(([key, meta]) => {
      if (meta.reflection.trim()) dateSet.add(key)
    })
    ;(store.workouts ?? []).forEach((item) => dateSet.add(item.date))
    const sorted = [...dateSet].sort((a, b) => b.localeCompare(a))
    const md = formatRangeMarkdown(sorted, store, "Daylog 全部工作手账")
    return {
      filename: `daylog-all-${dateKey}.md`,
      content: `${md}\n`,
      mime: "text/markdown;charset=utf-8",
    }
  }
  return {
    filename: `daylog-backup-${dateKey}.json`,
    content: `${JSON.stringify(store, null, 2)}\n`,
    mime: "application/json;charset=utf-8",
  }
}

export async function loadDaylogState(): Promise<DaylogPayload> {
  if (!isDesktopApp()) {
    return makePreviewPayload()
  }
  try {
    return await getInvoker()<DaylogPayload>("get_daylog_state")
  } catch (error) {
    throw normalizeInvokeError(error, "读取本地数据失败")
  }
}

export async function requestDaylogAction(
  action: DaylogAction,
  onWarning: (message: string) => void
): Promise<DaylogPayload> {
  if (!isDesktopApp()) {
    throw new Error("当前为纯浏览器预览模式，请通过 Daylog.app 读写本地数据")
  }
  try {
    const data = await getInvoker()<DaylogPayload>("dispatch_daylog_action", {
      action,
    })
    if (!data?.store) {
      throw new Error("本地存储响应异常，请核对保存结果")
    }
    if (data.warning) onWarning(data.warning)
    return data
  } catch (error) {
    throw normalizeInvokeError(error, "保存本地数据失败")
  }
}

export async function exportDaylog(
  format: DaylogExportFormat,
  dateKey: string,
  store: DaylogStore
): Promise<DaylogExportResult> {
  if (isDesktopApp()) {
    try {
      return await getInvoker()<DaylogExportResult>("export_daylog_file", {
        format,
        date: dateKey,
      })
    } catch (error) {
      throw normalizeInvokeError(error, "导出文件失败")
    }
  }

  const { filename, content, mime } = buildClientExportContent(
    format,
    dateKey,
    store
  )
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.rel = "noopener"
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { saved: true, filename }
}

export function syncWindowTitle(title: string) {
  if (typeof document !== "undefined") {
    document.title = title
  }
  if (isDesktopApp()) {
    void getInvoker()("set_window_title", { title }).catch(() => {
      // non-fatal UI polish
    })
  }
}

export async function openDataDirectory(): Promise<void> {
  if (!isDesktopApp()) {
    throw new Error("仅在桌面应用中支持打开 Finder 目录")
  }
  try {
    await getInvoker()("open_data_dir")
  } catch (error) {
    throw normalizeInvokeError(error, "无法在 Finder 中打开数据目录")
  }
}

export async function pickDataDirectory(): Promise<DaylogPayload | null> {
  if (!isDesktopApp()) {
    throw new Error("仅在桌面应用中支持切换本地数据目录")
  }
  try {
    return await getInvoker()<DaylogPayload | null>("pick_data_dir")
  } catch (error) {
    throw normalizeInvokeError(error, "切换数据目录失败")
  }
}

export async function resetDataDirectory(): Promise<DaylogPayload> {
  if (!isDesktopApp()) {
    throw new Error("仅在桌面应用中支持恢复默认数据目录")
  }
  try {
    return await getInvoker()<DaylogPayload>("reset_data_dir")
  } catch (error) {
    throw normalizeInvokeError(error, "恢复默认数据目录失败")
  }
}
