import * as React from "react"

import { DaylogWorkspace } from "@/components/daylog-workspace"
import { SettingsClient } from "@/components/settings-client"
import { Button } from "@/components/ui/button"
import { loadDaylogState } from "@/lib/daylog/client"
import type { DaylogPayload } from "@/lib/daylog/types"
import { formatDateKey } from "@/lib/daylog/utils"

type AppView = "workspace" | "settings"

function resolveInitialView(): AppView {
  if (typeof window === "undefined") return "workspace"
  const hash = window.location.hash.replace(/^#/, "")
  const pathname = window.location.pathname
  if (hash === "/settings" || hash === "settings" || pathname === "/settings") {
    return "settings"
  }
  return "workspace"
}

export function App() {
  const [view, setView] = React.useState<AppView>(() => resolveInitialView())
  const [payload, setPayload] = React.useState<DaylogPayload | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [initialTodayKey] = React.useState(() => formatDateKey(new Date()))

  const [reloadSeq, setReloadSeq] = React.useState(0)

  React.useEffect(() => {
    let active = true
    void loadDaylogState()
      .then((next) => {
        if (!active) return
        setPayload(next)
        setError(null)
        setLoading(false)
      })
      .catch((err) => {
        if (!active) return
        setError(err instanceof Error ? err.message : "读取本地数据失败")
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [reloadSeq])

  const handleRetry = React.useCallback(() => {
    setLoading(true)
    setError(null)
    setReloadSeq((n) => n + 1)
  }, [])

  React.useEffect(() => {
    function onHashChange() {
      setView(resolveInitialView())
    }
    window.addEventListener("hashchange", onHashChange)
    return () => window.removeEventListener("hashchange", onHashChange)
  }, [])

  const openSettings = React.useCallback(() => {
    setView("settings")
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0 })
    }
  }, [])

  const openWorkspace = React.useCallback(() => {
    setView("workspace")
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0 })
    }
  }, [])

  if (loading && !payload) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
        正在载入手账…
      </div>
    )
  }

  if (error || !payload) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-background p-6 text-foreground">
        <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-6">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">无法读取本地数据</h1>
            <p className="text-sm text-destructive">
              {error ?? "未知错误"}
            </p>
          </div>
          <Button type="button" size="sm" onClick={handleRetry}>
            重新加载
          </Button>
        </div>
      </div>
    )
  }

  if (view === "settings") {
    return (
      <SettingsClient
        payload={payload}
        onPayloadChange={setPayload}
        onBack={openWorkspace}
      />
    )
  }

  return (
    <DaylogWorkspace
      payload={payload}
      initialTodayKey={initialTodayKey}
      onPayloadChange={setPayload}
      onOpenSettings={openSettings}
    />
  )
}
