#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_DIR = path.resolve(__dirname, "..")
const APP_NAME = "Daylog"
const APP_BUNDLE_ID = "com.local.daylog"
const TARGET_APP = `/Applications/${APP_NAME}.app`
const BUILT_APP = path.join(
  PROJECT_DIR,
  "src-tauri",
  "target",
  "release",
  "bundle",
  "macos",
  `${APP_NAME}.app`
)
const APP_SUPPORT_DIR = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  APP_BUNDLE_ID
)
const APP_CONFIG_PATH = path.join(APP_SUPPORT_DIR, "config.json")
const LOCAL_DATA_DIR = path.join(PROJECT_DIR, "data")

const args = new Set(process.argv.slice(2))
const cargoBinDir = path.join(os.homedir(), ".cargo", "bin")
const envWithCargo = {
  ...process.env,
  PATH: `${cargoBinDir}:${process.env.PATH ?? ""}`,
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, {
    cwd: PROJECT_DIR,
    stdio: "inherit",
    env: envWithCargo,
    ...options,
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

function quitRunningApp() {
  const check = spawnSync("pgrep", ["-x", "daylog"], { encoding: "utf8" })
  const checkCaps = spawnSync("pgrep", ["-x", APP_NAME], { encoding: "utf8" })
  if (check.status !== 0 && checkCaps.status !== 0) return

  console.log(`正在关闭运行中的 ${APP_NAME}...`)
  spawnSync("osascript", ["-e", `tell application "${APP_NAME}" to quit`], {
    stdio: "ignore",
  })

  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const alive =
      spawnSync("pgrep", ["-x", "daylog"], { stdio: "ignore" }).status === 0 ||
      spawnSync("pgrep", ["-x", APP_NAME], { stdio: "ignore" }).status === 0
    if (!alive) return
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200)
  }

  spawnSync("pkill", ["-TERM", "-x", "daylog"], { stdio: "ignore" })
  spawnSync("pkill", ["-TERM", "-x", APP_NAME], { stdio: "ignore" })
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500)
}

function ensureLocalDataDirConfig() {
  if (args.has("--default-data-dir")) return
  if (fs.existsSync(APP_CONFIG_PATH)) return
  if (!fs.existsSync(path.join(LOCAL_DATA_DIR, "daylog.json"))) return

  fs.mkdirSync(APP_SUPPORT_DIR, { recursive: true })
  fs.writeFileSync(
    APP_CONFIG_PATH,
    `${JSON.stringify({ customDataDir: LOCAL_DATA_DIR }, null, 2)}\n`,
    "utf8"
  )
  console.log(`已写入本机数据目录指向：${LOCAL_DATA_DIR}`)
}

if (args.has("--uninstall")) {
  quitRunningApp()
  if (fs.existsSync(TARGET_APP)) {
    fs.rmSync(TARGET_APP, { recursive: true, force: true })
    console.log(`已卸载 ${TARGET_APP}（本地数据与配置保留不受影响）。`)
  } else {
    console.log(`未检测到 ${TARGET_APP}。`)
  }
  process.exit(0)
}

if (!args.has("--skip-build")) {
  console.log("开始构建 Daylog 原生桌面应用（Vite + Tauri/Rust）...")
  run("npx", ["tauri", "build", "--bundles", "app"])
}

if (!fs.existsSync(BUILT_APP)) {
  console.error(`未找到构建产物：${BUILT_APP}`)
  process.exit(1)
}

if (args.has("--build-only")) {
  console.log(`仅构建完成：${BUILT_APP}`)
  process.exit(0)
}

quitRunningApp()

if (fs.existsSync(TARGET_APP)) {
  fs.rmSync(TARGET_APP, { recursive: true, force: true })
}
run("ditto", [BUILT_APP, TARGET_APP])
run("codesign", ["--force", "--deep", "--sign", "-", TARGET_APP])
ensureLocalDataDirConfig()

if (!args.has("--keep-bundle") && fs.existsSync(BUILT_APP)) {
  spawnSync(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
    ["-u", BUILT_APP],
    { stdio: "ignore" }
  )
  fs.rmSync(BUILT_APP, { recursive: true, force: true })
}

const binPath = path.join(TARGET_APP, "Contents", "MacOS", "daylog")
const stat = fs.statSync(binPath)
const appSize = execFileSync("du", ["-sh", TARGET_APP], { encoding: "utf8" })
  .trim()
  .split(/\s+/)[0]

console.log(`已安装 ${TARGET_APP}（体积 ${appSize}，可执行文件更新于 ${stat.mtime.toLocaleString("zh-CN")}）`)

const verify = spawnSync("codesign", ["--verify", "--deep", "--strict", TARGET_APP], {
  encoding: "utf8",
})
if (verify.status === 0) {
  console.log("代码签名校验：通过（ad-hoc / 本地签名有效）")
} else {
  console.log(`代码签名状态：${(verify.stderr || verify.stdout || "未签名").trim()}`)
}
