# Daylog

[English](./README.md) | 简体中文

[![CI](https://github.com/hepy-dev/daylog/actions/workflows/ci.yml/badge.svg)](https://github.com/hepy-dev/daylog/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/macOS-13%2B%20%7C%20Tauri%20v2%20%2B%20Rust-111827)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)

基于 **React 19 + Vite + Tauri v2（Rust）** 构建的 macOS 本地轻量待办与每日三段工作手账应用——整包约 7.7 MB，无后台常驻进程、不占本地端口，关闭窗口即退出（0 进程、0 内存占用）。

**浅色模式**

![Daylog 浅色模式](./docs/preview-light.png)

**深色模式**

![Daylog 深色模式](./docs/preview-dark.png)

**训练打卡与统计视图**

![Daylog 训练打卡与统计视图](./docs/preview-workout.png)

## 核心特性

- **待办池与每日三段手账分离**：待办池管理计划事项与每日循环习惯，支持组内拖拽排序（零新增依赖）；每日手账按 **早上 / 下午 / 晚上** 三段记录已完成与推进的事实，支持从待办一键记入当前时段，以及把跨时段工作一键续记到下一时段或次日并自动累计延续次数。
- **极简力量训练打卡与统计**：在每日手账顶部轻点 **胸 / 背 / 腿** 即可完成当日打卡（可选单行备注，无时长与繁琐表单）。独立的「训练」视图提供本周 / 本月 / 近 30 天次数、各主项距上次训练天数、三分化分布条与带 `一 / 四 / 日` 标识的近 12 周打卡格；侧栏日期会标出训练小圆点，导出与月度 Markdown 镜像自动附带 `> 今日训练：...`。
- **零阻力记录体验**：回车即存（针对 `WKWebView` 补强中文输入法防误发）、粘贴备忘录 `1. 2. 3.` 多行自动拆分、行内 `#标签` 跨天脉络筛选、按 `/` 秒开全量检索、一键复制或原生保存当日 / 近 7 日 / 全部 Markdown。
- **每日循环提醒**：将固定习惯设为每日循环后跨日自动重置，未完成时在顶部给出克制的提醒横幅，且清理已完成待办时自动保留。
- **纯本地 Rust 原子落盘 + 月度 Markdown 镜像**：Rust 后端串行原子写入 `daylog.json`，并自动镜像可读的 `markdown/YYYY-MM.md` 月度文档；设置页支持一键在 Finder 中打开目录或随时切换自定义本地存储目录。

## 快速开始

**环境要求**：macOS 13+、Node.js 22+、Rust 工具链（`rustup` / `cargo`）与 Xcode Command Line Tools。

```bash
# 1. 安装前端依赖
npm install

# 2. 编译并安装 /Applications/Daylog.app（自动完成本地 ad-hoc 签名）
npm run app:install

# 3. 从 Spotlight 或 /Applications/Daylog.app 启动
```

> **关于代码签名**：本地构建默认使用自签（`codesign --force --deep --sign -`），未经 Apple Developer ID 公证；通过上述命令从源码本地编译安装可直接跳过下载隔离弹窗。

### 开发调试与卸载

```bash
# 桌面端开发模式（Vite 热更新 + Tauri 窗口）
npm run dev

# 仅编译桌面包（不安装到 /Applications）
npm run app:build

# 卸载 /Applications/Daylog.app（保留全部本地数据与配置）
npm run app:uninstall
```

### 校验命令

```bash
npm run typecheck
npm run lint
npm run test:all
```

## 本地存储与隐私边界

所有数据仅保存在本机磁盘，无账号登录、无遥测上报、无外部网络请求：

- **默认数据目录**：`~/Library/Application Support/com.local.daylog/data`
  - `daylog.json`：主结构化数据文件
  - `markdown/YYYY-MM.md`：自动同步的可读月度 Markdown 镜像
  - `backups/`：执行 JSON 覆盖导入前自动生成的原字节备份
- **自定义数据目录**：可在 **设置 → 本地数据与备份** 中随时切换（保存于 `~/Library/Application Support/com.local.daylog/config.json`），也可通过环境变量 `DAYLOG_DATA_DIR` 覆盖。
- **防误操作边界**：底层明确拒绝符号链接与 iCloud 云盘路径（`/Library/Mobile Documents/`），避免云盘同步冲突导致结构化 JSON 损坏。

## 设计取舍（Design Decisions）

- **用 Tauri v2（Rust）替代 Electron 与常驻本地服务**：个人本地手账既不需要开机常驻一个 Web 服务占用本地端口，也不必打包上百 MB 的独立 Chromium。把 22 种状态变更、严格校验与落盘逻辑收进 Rust 后，整包约 7.7 MB，双击秒开，关闭即彻底退出（0 后台进程、0 内存）；release 配置选用 `lto = "thin"` 与默认并行代码生成，用约 2 MB 体积换取明显更轻快的日常增量重编体验。
- **拖拽排序与训练统计零新增前端重依赖**：组内拖拽排序直接基于 Pointer Events，分布条与 12 周打卡格仅用语义 CSS 与内联 SVG 实现，保持依赖树、包体积与维护成本极简。
- **主文件原子写入与月度 Markdown 镜像解耦**：主数据通过互斥锁串行执行「独占临时文件 + `fsync` + 原子重命名」，落盘成功后再同步月度 `.md` 镜像；即使镜像目录异常，也只返回非破坏性提醒而绝不丢失主记录。显式 JSON 导入则强制校验 v1 结构，并在覆写前自动备份原始字节。
- **存储边界主动拦截符号链接与云盘同步目录**：在 Rust 存储层统一拦截 iCloud 路径与符号链接（含解析上层真实路径），从源头规避云盘双向同步造成的数据竞争与隐蔽丢数。
- **面向 `WKWebView` 的中文输入法与粘贴细节打磨**：macOS `WKWebView` 在中文输入法按回车确认候选词时可能先触发 `compositionend` 再触发 `keydown("Enter")`。将 `isComposing` / `keyCode === 229` 与 `compositionend` 短时间窗口守卫结合，既彻底防止候选误提交，又保持无延迟的回车即存手感。

## 开源协议

[MIT](./LICENSE)
