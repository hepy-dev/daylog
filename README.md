# Daylog

English | [简体中文](./README.zh-CN.md)

[![CI](https://github.com/hepy-dev/daylog/actions/workflows/ci.yml/badge.svg)](https://github.com/hepy-dev/daylog/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/macOS-13%2B%20%7C%20Tauri%20v2%20%2B%20Rust-111827)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](./LICENSE)

A lightweight, local-first daily work journal and todo desktop app for macOS, built with **React 19 + Vite + Tauri v2 (Rust)** — ~7.7 MB native `.app`, zero background daemons, zero open ports, and zero idle memory when closed.

**Light Mode**

![Daylog Light Mode](./docs/preview-light.png)

**Dark Mode**

![Daylog Dark Mode](./docs/preview-dark.png)

**Workout Check-In & Stats**

![Daylog Workout Tracking](./docs/preview-workout.png)

## Key Features

- **Separated Todo Pool & 3-Period Daily Journal**: Keep upcoming tasks and daily recurring habits in the todo pool with within-group drag-and-drop reordering (zero extra dependencies), while logging completed progress across **Morning / Afternoon / Evening** periods. Log any todo directly into the active period or carry unfinished work forward to the next period or tomorrow with automatic continuation counts.
- **Minimal Strength Workout Check-In & Stats**: Track daily **Chest / Back / Legs** split sessions (with optional one-line notes, no timers or heavy forms) from a quiet strip inside the journal view. Review weekly, monthly, and 30-day totals, days since each split, split distribution, and a 12-week weekday-aligned check-in grid in the dedicated Training view; dates with workouts also show subtle dots in the sidebar and mirror to Markdown exports (`> 今日训练：...`).
- **Zero-Friction Capture**: Press Enter to save (with `WKWebView`-hardened CJK IME composition guards), paste numbered lists (`1. 2. 3.`) to split automatically into multiple entries, filter across days with inline `#tags`, search history with `/`, and copy or save daily / 7-day / full Markdown exports.
- **Daily Recurring Routines**: Mark habits as daily recurring so they reset automatically each day, surface a calm reminder banner until completed, and survive clearing completed one-off tasks.
- **Local-First Atomic Storage + Monthly Markdown Mirrors**: A Rust backend atomically persists `daylog.json` and mirrors readable monthly files (`markdown/YYYY-MM.md`). Switch data directories or open the active folder in Finder anytime from Settings.

## Quick Start

**Requirements**: macOS 13+, Node.js 22+, Rust toolchain (`rustup` / `cargo`), and Xcode Command Line Tools.

```bash
# 1. Install frontend dependencies
npm install

# 2. Build and install /Applications/Daylog.app (ad-hoc signed locally)
npm run app:install

# 3. Launch from Spotlight or /Applications/Daylog.app
```

> **Note on signing**: Local builds are ad-hoc signed (`codesign --force --deep --sign -`) rather than Apple Developer ID notarized, so building from source with `npm run app:install` avoids Gatekeeper quarantine prompts completely.

### Development & Uninstall

```bash
# Desktop dev mode (Vite HMR + Tauri window)
npm run dev

# Build bundle only (without installing to /Applications)
npm run app:build

# Remove /Applications/Daylog.app (keeps all local data intact)
npm run app:uninstall
```

### Verification

```bash
npm run typecheck
npm run lint
npm run test:all
```

## Data Storage & Privacy

All data stays strictly on your local disk — no accounts, no telemetry, and no network requests:

- **Default directory**: `~/Library/Application Support/com.local.daylog/data`
  - `daylog.json` — primary structured store
  - `markdown/YYYY-MM.md` — automatic human-readable monthly Markdown mirrors
  - `backups/` — automatic byte-for-byte backup created before any JSON import overwrite
- **Custom directory**: Switch folders anytime in **Settings → Local Data & Backup** (persisted in `~/Library/Application Support/com.local.daylog/config.json`) or override via `DAYLOG_DATA_DIR`.
- **Safety boundaries**: Symlinks and iCloud Drive paths (`/Library/Mobile Documents/`) are explicitly rejected to prevent cloud-sync conflicts on structured JSON state.

## Design Decisions

- **Tauri v2 (Rust) over Electron or a persistent local web server**: A personal journal should never require a background daemon, a reserved localhost port, or a 150 MB bundled Chromium runtime. Moving all 22 state mutations, validation, and file I/O into Rust produces a ~7.7 MB native macOS `.app` that starts instantly and exits to 0 processes and 0 MB RAM when closed. Using `lto = "thin"` with parallel codegen trades ~2 MB of bundle size for much faster, lower-memory incremental release rebuilds.
- **Zero extra frontend packages for sorting & stats**: Within-group todo drag reordering uses Pointer Events directly, and workout distribution bars / 12-week grids use semantic CSS and inline SVG — keeping dependencies, bundle size, and maintenance minimal.
- **Atomic JSON writes paired with decoupled monthly Markdown mirrors**: Structured state (`daylog.json`) is written via exclusive temp file + `fsync` + atomic rename under a serialized mutex, then mirrored to `markdown/YYYY-MM.md`. Mirror failures surface a non-destructive warning without rolling back or losing the primary save, and explicit JSON imports strictly validate schema v1 and back up existing bytes before replacing anything.
- **Explicit cloud-drive & symlink guards**: Writing structured JSON atomically into cloud-synced directories often produces conflicted copies or partial reads. Rejecting iCloud Drive paths and symlinks at the Rust storage boundary keeps local persistence predictable.
- **Hardened CJK IME & paste ergonomics inside `WKWebView`**: macOS `WKWebView` can emit `compositionend` right before `keydown("Enter")` when confirming Chinese input candidates. Pairing `isComposing` / `keyCode === 229` checks with a short post-composition timestamp guard eliminates accidental submissions while preserving instant Enter-to-save.

## License

[MIT](./LICENSE)
