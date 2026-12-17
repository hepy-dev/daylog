import * as React from "react"

export type ThemePreference = "light" | "dark" | "system"
export type ResolvedTheme = "light" | "dark"

const THEME_STORAGE_KEY = "daylog-theme"
const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)"

interface ThemeContextValue {
  theme: ThemePreference
  resolvedTheme: ResolvedTheme
  setTheme: (next: ThemePreference) => void
}

const ThemeContext = React.createContext<ThemeContextValue>({
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => {},
})

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system"
}

function readStoredTheme(): ThemePreference {
  if (typeof window === "undefined") return "system"
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    return isThemePreference(raw) ? raw : "system"
  } catch {
    return "system"
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined" || !window.matchMedia) return "light"
  return window.matchMedia(DARK_MEDIA_QUERY).matches ? "dark" : "light"
}

export function applyThemeToDocument(theme: ThemePreference): ResolvedTheme {
  const resolved: ResolvedTheme =
    theme === "system" ? getSystemTheme() : theme
  if (typeof document === "undefined") return resolved

  const root = document.documentElement
  const style = document.createElement("style")
  style.appendChild(
    document.createTextNode(
      "*,*::before,*::after{transition:none!important;animation:none!important}"
    )
  )
  document.head.appendChild(style)

  root.classList.toggle("dark", resolved === "dark")

  void window.getComputedStyle(document.body)
  window.setTimeout(() => {
    style.remove()
  }, 1)

  return resolved
}

export function initThemeBeforeRender() {
  const stored = readStoredTheme()
  const resolved: ResolvedTheme =
    stored === "system" ? getSystemTheme() : stored
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", resolved === "dark")
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<ThemePreference>(() =>
    readStoredTheme()
  )
  const [systemTheme, setSystemTheme] = React.useState<ResolvedTheme>(() =>
    getSystemTheme()
  )

  const resolvedTheme: ResolvedTheme =
    theme === "system" ? systemTheme : theme

  const setTheme = React.useCallback((next: ThemePreference) => {
    setThemeState(next)
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next)
    } catch {
      // ignore storage quota / privacy mode errors
    }
    applyThemeToDocument(next)
  }, [])

  React.useEffect(() => {
    applyThemeToDocument(theme)
    if (theme !== "system" || !window.matchMedia) return

    const media = window.matchMedia(DARK_MEDIA_QUERY)
    const onChange = () => {
      const nextSystem = getSystemTheme()
      setSystemTheme(nextSystem)
      applyThemeToDocument("system")
    }
    media.addEventListener("change", onChange)
    return () => media.removeEventListener("change", onChange)
  }, [theme])

  const value = React.useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeContextValue {
  return React.useContext(ThemeContext)
}
