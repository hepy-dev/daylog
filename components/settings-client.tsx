import * as React from "react"
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  FolderOpen,
  FolderSync,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react"

import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Separator } from "@/components/ui/separator"
import { Switch } from "@/components/ui/switch"
import {
  exportDaylog,
  isDesktopApp,
  openDataDirectory,
  pickDataDirectory,
  requestDaylogAction,
  resetDataDirectory,
  syncWindowTitle,
} from "@/lib/daylog/client"
import type {
  DaylogAction,
  DaylogExportFormat,
  DaylogPayload,
  DaylogSettings,
  DaylogStore,
} from "@/lib/daylog/types"
import {
  DaylogValidationError,
  formatDateKey,
  formatPeriodRangeHint,
  validateAndParseBackupStore,
} from "@/lib/daylog/utils"

interface SettingsClientProps {
  payload: DaylogPayload
  onPayloadChange: (next: DaylogPayload) => void
  onBack: () => void
}

const THEME_OPTIONS = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
] as const

const emptySubscribe = () => () => {}

export function SettingsClient({
  payload,
  onPayloadChange,
  onBack,
}: SettingsClientProps) {
  const { theme, setTheme } = useTheme()
  const mounted = React.useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
  const store = payload.store
  const desktop = isDesktopApp()
  const [afternoonInput, setAfternoonInput] = React.useState(
    String(payload.store.settings.afternoonStartHour)
  )
  const [eveningInput, setEveningInput] = React.useState(
    String(payload.store.settings.eveningStartHour)
  )
  const [busy, setBusy] = React.useState(false)
  const [feedback, setFeedback] = React.useState<{
    message: string
    tone: "default" | "error"
  } | null>(null)
  const [copiedPath, setCopiedPath] = React.useState(false)
  const [resetDialogOpen, setResetDialogOpen] = React.useState(false)
  const [pendingImport, setPendingImport] = React.useState<DaylogStore | null>(null)
  const [mirrorWarning, setMirrorWarning] = React.useState<string | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const copyTimerRef = React.useRef<number | null>(null)

  function syncHourInputs(next: DaylogPayload) {
    setAfternoonInput(String(next.store.settings.afternoonStartHour))
    setEveningInput(String(next.store.settings.eveningStartHour))
  }

  React.useEffect(() => {
    syncWindowTitle("Daylog")
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  function notify(message: string, tone: "default" | "error" = "default") {
    setFeedback({ message, tone })
  }

  async function handleExport(format: DaylogExportFormat, label: string) {
    setBusy(true)
    try {
      const result = await exportDaylog(format, todayKey, store)
      if (result.saved) {
        notify(
          result.path
            ? `已导出${label}：${result.path}`
            : `已导出${label}（${result.filename}）`
        )
      }
    } catch (error) {
      notify(
        error instanceof Error ? error.message : `导出${label}失败`,
        "error"
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleOpenDataDir() {
    try {
      await openDataDirectory()
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "无法在 Finder 中打开目录",
        "error"
      )
    }
  }

  async function handlePickDataDir() {
    setBusy(true)
    setMirrorWarning(null)
    try {
      const next = await pickDataDirectory()
      if (next) {
        onPayloadChange(next)
        syncHourInputs(next)
        notify(`数据目录已切换至：${next.dataDir}`)
      }
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "切换数据目录失败",
        "error"
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleResetDataDir() {
    setBusy(true)
    setMirrorWarning(null)
    try {
      const next = await resetDataDirectory()
      onPayloadChange(next)
      syncHourInputs(next)
      notify(`已恢复默认数据目录：${next.dataDir}`)
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "恢复默认数据目录失败",
        "error"
      )
    } finally {
      setBusy(false)
    }
  }

  async function dispatchAction(action: DaylogAction): Promise<DaylogPayload | null> {
    setBusy(true)
    setMirrorWarning(null)
    try {
      const data = await requestDaylogAction(action, setMirrorWarning)
      onPayloadChange(data)
      syncHourInputs(data)
      return data
    } catch (error) {
      notify(
        error instanceof Error ? error.message : "保存失败，请检查本地数据权限",
        "error"
      )
      return null
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveHours(event: React.FormEvent) {
    event.preventDefault()
    const afternoon = Number(afternoonInput)
    const evening = Number(eveningInput)
    if (
      !Number.isInteger(afternoon) ||
      afternoon < 9 ||
      afternoon > 15 ||
      !Number.isInteger(evening) ||
      evening < 15 ||
      evening > 23 ||
      evening < afternoon + 2
    ) {
      notify("下午开始时间需在 9–15 点，晚上开始时间需晚于下午至少 2 小时且不超过 23 点。", "error")
      return
    }
    const ok = await dispatchAction({
      type: "updateSettings",
      settings: {
        afternoonStartHour: afternoon,
        eveningStartHour: evening,
      },
    })
    if (ok) notify("时段分界已保存")
  }

  async function handleToggleSetting(
    key: keyof Pick<
      DaylogSettings,
      "autoMirrorMarkdown" | "showReflection" | "promptLogOnTodoDone"
    >,
    value: boolean,
    label: string
  ) {
    const ok = await dispatchAction({
      type: "updateSettings",
      settings: { [key]: value },
    })
    if (ok) notify(`${label}已${value ? "开启" : "关闭"}`)
  }

  async function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setBusy(true)
    setFeedback(null)
    try {
      const text = await file.text()
      setPendingImport(validateAndParseBackupStore(JSON.parse(text)))
    } catch (error) {
      notify(
        error instanceof DaylogValidationError
          ? error.message
          : "无法解析所选 JSON 备份文件，请检查文件内容",
        "error"
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmImport() {
    if (!pendingImport || busy) return
    const result = await dispatchAction({ type: "importStore", store: pendingImport })
    setPendingImport(null)
    if (result) {
      notify(
        result.backupCreated
          ? "导入成功，原数据已自动备份到数据目录下的 backups 文件夹。"
          : "导入成功，已创建本地数据文件。"
      )
    }
  }

  async function handleCopyStoragePath() {
    try {
      await navigator.clipboard.writeText(payload.storagePath)
      setCopiedPath(true)
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedPath(false), 1500)
    } catch {
      notify("剪贴板不可用，请手动复制路径", "error")
    }
  }

  async function handleResetAll() {
    const ok = await dispatchAction({ type: "resetStore" })
    if (ok) {
      setResetDialogOpen(false)
      notify("已清空全部待办与手账记录")
    }
  }

  const previewSettings: DaylogSettings = {
    ...store.settings,
    afternoonStartHour: Number(afternoonInput) || store.settings.afternoonStartHour,
    eveningStartHour: Number(eveningInput) || store.settings.eveningStartHour,
  }
  const todayKey = formatDateKey()
  const activeThemeIndex = Math.max(
    0,
    THEME_OPTIONS.findIndex((item) => item.value === (theme ?? "system"))
  )

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="daylog-glass sticky top-0 z-30 border-b">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10 gap-1.5 px-2.5 text-foreground-secondary sm:h-8"
              onClick={onBack}
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              <span>返回手账</span>
            </Button>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums whitespace-nowrap">
            共 {store.entries.length} 条记录 · {store.todos.length} 项待办
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            设置
          </h1>
          <p className="text-sm text-muted-foreground">
            调整主题外观、早中晚时段分界与本地文件备份。
          </p>
        </div>

        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={
              feedback.tone === "error"
                ? "sticky top-16 z-20 mb-6 rounded-lg border border-destructive/30 bg-card px-3.5 py-2.5 text-sm text-destructive"
                : "sticky top-16 z-20 mb-6 rounded-lg border border-border bg-card px-3.5 py-2.5 text-sm text-foreground"
            }
          >
            {feedback.message}
            {mirrorWarning && <p className="mt-1 text-destructive">{mirrorWarning}</p>}
          </div>
        )}

        <div className="space-y-8">
          <section className="grid gap-4 md:grid-cols-12 md:gap-8">
            <div className="space-y-1 md:col-span-5">
              <h2 className="text-sm font-semibold text-foreground">外观主题</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                选择浅色、深色或跟随系统，实时同步当前系统外观。
              </p>
            </div>
            <div className="md:col-span-7">
              <div
                role="tablist"
                aria-label="主题模式"
                data-count="3"
                data-index={String(activeThemeIndex)}
                data-ready={mounted ? "true" : "false"}
                className="daylog-segment-track inline-grid w-full max-w-xs grid-cols-3 rounded-lg p-1"
              >
                <span aria-hidden="true" className="daylog-segment-thumb" />
                {THEME_OPTIONS.map((option) => {
                  const active = mounted && theme === option.value
                  return (
                    <Button
                      key={option.value}
                      type="button"
                      variant="ghost"
                      size="sm"
                      role="tab"
                      aria-selected={active}
                      className={
                        active
                          ? "relative z-10 h-11 text-xs font-medium text-foreground hover:bg-transparent sm:h-8"
                          : "relative z-10 h-11 text-xs font-medium text-muted-foreground hover:bg-transparent hover:text-foreground sm:h-8"
                      }
                      onClick={() => setTheme(option.value)}
                    >
                      {option.label}
                    </Button>
                  )
                })}
              </div>
            </div>
          </section>

          <Separator />

          <section className="grid gap-4 md:grid-cols-12 md:gap-8">
            <div className="space-y-1 md:col-span-5">
              <h2 className="text-sm font-semibold text-foreground">时段分界</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                决定打开页面时默认高亮哪个时段，以及待办一键记入的默认去向。
              </p>
            </div>
            <form onSubmit={handleSaveHours} className="space-y-4 md:col-span-7">
              <div className="grid max-w-sm grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="afternoon-hour" className="text-xs">
                    下午开始（点）
                  </Label>
                  <Input
                    id="afternoon-hour"
                    type="number"
                    min={9}
                    max={15}
                    value={afternoonInput}
                    onChange={(event) => setAfternoonInput(event.target.value)}
                    className="h-9 bg-card tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="evening-hour" className="text-xs">
                    晚上开始（点）
                  </Label>
                  <Input
                    id="evening-hour"
                    type="number"
                    min={15}
                    max={23}
                    value={eveningInput}
                    onChange={(event) => setEveningInput(event.target.value)}
                    className="h-9 bg-card tabular-nums"
                  />
                </div>
              </div>

              <p className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <span className="whitespace-nowrap">
                  早上 {formatPeriodRangeHint("morning", previewSettings)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  下午 {formatPeriodRangeHint("afternoon", previewSettings)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  晚上 {formatPeriodRangeHint("evening", previewSettings)}
                </span>
              </p>

              <Button
                type="submit"
                size="sm"
                className="h-9 px-4 sm:h-8"
                disabled={busy}
              >
                保存时段分界
              </Button>
            </form>
          </section>

          <Separator />

          <section className="grid gap-4 md:grid-cols-12 md:gap-8">
            <div className="space-y-1 md:col-span-5">
              <h2 className="text-sm font-semibold text-foreground">记录偏好</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                开关类偏好修改后立即生效并写入本地配置。
              </p>
            </div>
            <div className="space-y-4 md:col-span-7">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="opt-markdown" className="text-sm font-medium">
                    自动镜像月度 Markdown
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    每次改动同步写入可读的月度 .md 文件，方便直接翻看或归档。
                  </p>
                </div>
                <Switch
                  id="opt-markdown"
                  checked={store.settings.autoMirrorMarkdown}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    void handleToggleSetting(
                      "autoMirrorMarkdown",
                      checked,
                      "自动镜像月度 Markdown"
                    )
                  }
                />
              </div>

              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="opt-reflection" className="text-sm font-medium">
                    显示底部「今日一句」
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    在每日三段下方保留一行可选复盘随笔，不写时保持安静。
                  </p>
                </div>
                <Switch
                  id="opt-reflection"
                  checked={store.settings.showReflection}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    void handleToggleSetting(
                      "showReflection",
                      checked,
                      "底部「今日一句」"
                    )
                  }
                />
              </div>

              <div className="flex items-start justify-between gap-4">
                <div className="space-y-0.5">
                  <Label htmlFor="opt-todo-prompt" className="text-sm font-medium">
                    勾选待办时提示记入当前时段
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    待办与手账保持独立，勾完待办后弹出 5 秒轻提示供一键同步。
                  </p>
                </div>
                <Switch
                  id="opt-todo-prompt"
                  checked={store.settings.promptLogOnTodoDone}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    void handleToggleSetting(
                      "promptLogOnTodoDone",
                      checked,
                      "待办完成同步提示"
                    )
                  }
                />
              </div>
            </div>
          </section>

          <Separator />

          <section className="grid gap-4 md:grid-cols-12 md:gap-8">
            <div className="space-y-1 md:col-span-5">
              <h2 className="text-sm font-semibold text-foreground">
                本地数据与备份
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                所有数据直接读写本机磁盘，默认存放在系统应用目录，也可切换到自定义本地目录。
              </p>
            </div>
            <div className="space-y-4 md:col-span-7">
              <div className="space-y-2 rounded-lg border border-border bg-card p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    主数据文件{payload.isCustomDataDir ? "（自定义目录）" : "（默认目录）"}
                  </span>
                  <div className="flex items-center gap-1">
                    {desktop && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="h-7 gap-1.5 px-2 text-xs"
                        disabled={busy}
                        onClick={() => void handleOpenDataDir()}
                      >
                        <FolderOpen aria-hidden="true" className="size-3.5" />
                        <span>打开目录</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="h-7 gap-1.5 px-2 text-xs"
                      onClick={() => void handleCopyStoragePath()}
                    >
                      <span className="relative inline-flex size-3.5 items-center justify-center">
                        <Copy
                          aria-hidden="true"
                          className={
                            copiedPath
                              ? "size-3.5 scale-75 opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                              : "size-3.5 scale-100 opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                          }
                        />
                        <Check
                          aria-hidden="true"
                          className={
                            copiedPath
                              ? "absolute size-3.5 scale-100 text-brand opacity-100 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                              : "absolute size-3.5 scale-75 text-brand opacity-0 transition-[opacity,transform] duration-[var(--ui-dur-fast)] ease-[var(--ui-ease-out)]"
                          }
                        />
                      </span>
                      <span>{copiedPath ? "已复制" : "复制路径"}</span>
                    </Button>
                  </div>
                </div>
                <code className="block font-mono text-xs text-foreground-secondary break-all">
                  {payload.storagePath}
                </code>
                <p className="text-xs text-muted-foreground">
                  Markdown 目录：
                  <code className="font-mono break-all">
                    {payload.markdownDir}
                  </code>
                </p>
                {desktop && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      className="h-7 gap-1.5 px-2.5 text-xs"
                      disabled={busy}
                      onClick={() => void handlePickDataDir()}
                    >
                      <FolderSync aria-hidden="true" className="size-3.5" />
                      <span>切换数据目录</span>
                    </Button>
                    {payload.isCustomDataDir && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
                        disabled={busy}
                        onClick={() => void handleResetDataDir()}
                      >
                        <RotateCcw aria-hidden="true" className="size-3.5" />
                        <span>恢复默认目录</span>
                      </Button>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 sm:h-8"
                  disabled={busy}
                  onClick={() => void handleExport("json", " JSON 备份")}
                >
                  <Download aria-hidden="true" className="size-3.5" />
                  导出 JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 sm:h-8"
                  disabled={busy}
                  onClick={() => void handleExport("markdown-all", "全部 Markdown")}
                >
                  <Download aria-hidden="true" className="size-3.5" />
                  导出 Markdown
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 sm:h-8"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload aria-hidden="true" className="size-3.5" />
                  导入 JSON
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  aria-label="选择 JSON 备份文件"
                  onChange={(event) => void handleImportFile(event)}
                />
              </div>
            </div>
          </section>

          <Separator />

          <section className="grid gap-4 md:grid-cols-12 md:gap-8">
            <div className="space-y-1 md:col-span-5">
              <h2 className="text-sm font-semibold text-foreground">危险操作</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                清空全部待办与历史手账且无法撤销，建议操作前先导出备份。
              </p>
            </div>
            <div className="md:col-span-7">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-9 gap-1.5 sm:h-8"
                disabled={busy}
                onClick={() => setResetDialogOpen(true)}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
                清空全部数据
              </Button>
            </div>
          </section>
        </div>
      </main>

      <Dialog
        open={pendingImport !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setPendingImport(null)
        }}
      >
        <DialogContent showCloseButton={false} className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>确认覆盖本地数据？</DialogTitle>
            <DialogDescription>
              导入将替换全部记录、待办、今日一句和设置。已有的本地数据文件会先自动备份。
            </DialogDescription>
          </DialogHeader>
          {pendingImport && (
            <div className="space-y-1 text-sm tabular-nums">
              <p>当前本地：{store.entries.length} 条记录 · {store.todos.length} 项待办</p>
              <p>即将导入：{pendingImport.entries.length} 条记录 · {pendingImport.todos.length} 项待办</p>
            </div>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 sm:h-8"
              disabled={busy}
              onClick={() => setPendingImport(null)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-9 sm:h-8"
              disabled={busy}
              onClick={() => void handleConfirmImport()}
            >
              {busy ? "正在导入…" : "确认覆盖并导入"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={resetDialogOpen} onOpenChange={setResetDialogOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>确认清空全部数据</DialogTitle>
            <DialogDescription>
              将永久删除本地保存的{" "}
              <span className="whitespace-nowrap">
                {store.entries.length} 条
              </span>
              手账记录与{" "}
              <span className="whitespace-nowrap">
                {store.todos.length} 项
              </span>
              待办，时段偏好会保留。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 sm:h-8"
              onClick={() => setResetDialogOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              className="h-9 sm:h-8"
              disabled={busy}
              onClick={() => void handleResetAll()}
            >
              确认清空
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
