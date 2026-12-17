import * as React from "react"
import { createRoot } from "react-dom/client"

import "./globals.css"
import { App } from "./App"
import { initThemeBeforeRender, ThemeProvider } from "@/components/theme-provider"

initThemeBeforeRender()

const rootEl = document.getElementById("root")
if (!rootEl) {
  throw new Error("未找到应用挂载节点 #root")
}

createRoot(rootEl).render(
  <React.StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </React.StrictMode>
)
