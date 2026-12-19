import assert from "node:assert/strict"
import test from "node:test"

import {
  computeWorkoutStats,
  DaylogValidationError,
  extractTags,
  formatDayMarkdown,
  formatRangeMarkdown,
  getCurrentPeriod,
  getDateRailBuckets,
  isDailyTodo,
  isTodoDoneOnDate,
  moveItemInOrder,
  parsePastedLines,
  sanitizeImportedStore,
  validateAndParseBackupStore,
} from "../lib/daylog/utils.ts"
import {
  requestDaylogAction,
  setClientInvokerForTest,
} from "../lib/daylog/client.ts"

const emptyBackup = { schemaVersion: 1, entries: [], todos: [], days: {} }
const addDecemberEntry = {
  type: "addEntries",
  date: "2026-12-09",
  period: "morning",
  texts: ["保留原始记录"],
}

test("extractTags extracts Chinese and English hashtags while ignoring URLs", () => {
  const tags = extractTags(
    "推进 #Release 发布清单与 #周报整理 参考 https://example.com/a#hash 和 #design-system"
  )
  assert.deepEqual(tags, ["Release", "周报整理", "design-system"])
})

test("parsePastedLines strips numbered bullets and blank dashes", () => {
  const raw = `
  —
  1.排查本地缓存失效问题
  2. 整理季度复盘笔记模板
  3、更新发布说明文档
  - 优化 #Release 图标细节
  ---
  `
  assert.deepEqual(parsePastedLines(raw), [
    "排查本地缓存失效问题",
    "整理季度复盘笔记模板",
    "更新发布说明文档",
    "优化 #Release 图标细节",
  ])
})

test("getCurrentPeriod respects custom cutoff hours", () => {
  const settings = {
    afternoonStartHour: 13,
    eveningStartHour: 19,
    autoMirrorMarkdown: true,
    showReflection: true,
    promptLogOnTodoDone: true,
  }
  assert.equal(getCurrentPeriod(new Date(2026, 11, 9, 12, 30), settings), "morning")
  assert.equal(getCurrentPeriod(new Date(2026, 11, 9, 13, 0), settings), "afternoon")
  assert.equal(getCurrentPeriod(new Date(2026, 11, 9, 19, 0), settings), "evening")
})

test("formatDayMarkdown and formatRangeMarkdown render expected Chinese structure", () => {
  const entries = [
    {
      id: "e1",
      date: "2026-12-09",
      period: "afternoon",
      text: "完善 #Release 发布说明",
      tags: ["Release"],
      createdAt: "2026-12-09T06:00:00.000Z",
      updatedAt: "2026-12-09T06:00:00.000Z",
    },
    {
      id: "e2",
      date: "2026-12-09",
      period: "evening",
      text: "完善 #Release 发布说明",
      tags: ["Release"],
      continuationCount: 2,
      createdAt: "2026-12-09T12:00:00.000Z",
      updatedAt: "2026-12-09T12:00:00.000Z",
    },
  ]

  const dayMd = formatDayMarkdown("2026-12-09", entries, "今天节奏稳定，主线推进顺利。")
  assert.match(dayMd, /## 2026-12-09（周三）/)
  assert.match(dayMd, /### 早上\n—/)
  assert.match(dayMd, /### 下午\n1\. 完善 #Release 发布说明/)
  assert.match(dayMd, /### 晚上\n1\. 完善 #Release 发布说明（延续第 2 次）/)
  assert.match(dayMd, /> 今日一句：今天节奏稳定，主线推进顺利。/)

  const store = {
    schemaVersion: 1,
    updatedAt: "2026-12-09T12:00:00.000Z",
    settings: {
      afternoonStartHour: 12,
      eveningStartHour: 18,
      autoMirrorMarkdown: true,
      showReflection: true,
      promptLogOnTodoDone: true,
    },
    todos: [],
    entries,
    days: {
      "2026-12-09": {
        reflection: "今天节奏稳定",
        updatedAt: "2026-12-09T12:00:00.000Z",
      },
    },
  }
  const rangeMd = formatRangeMarkdown(["2026-12-09"], store, "2026-12 工作手账")
  assert.match(rangeMd, /^# 2026-12 工作手账/)
  assert.match(rangeMd, /## 2026-12-09（周三）/)
})

test("sanitizeImportedStore and validateAndParseBackupStore filter and reject malformed data", () => {
  const sanitized = sanitizeImportedStore({
    entries: [
      { id: "ok", date: "2026-12-09", period: "evening", text: "整理 #daylog" },
      { id: "bad", date: "invalid", period: "evening", text: "坏日期" },
    ],
    todos: [{ id: "t1", text: "提交版本", done: true }],
  })
  assert.equal(sanitized.entries.length, 1)
  assert.equal(sanitized.todos.length, 1)
  assert.throws(() => sanitizeImportedStore("not-an-object"), /格式无效/)

  for (const invalid of [
    {},
    { ...emptyBackup, schemaVersion: 99 },
    { ...emptyBackup, entries: [{ id: "e1", date: "2026-02-30", period: "morning", text: "坏日期" }] },
    { ...emptyBackup, todos: [{ id: "t1", text: "坏循环", recurrence: "weekly" }] },
    { ...emptyBackup, todos: [{ id: "t1", text: "重复" }, { id: "t1", text: "重复" }] },
  ]) {
    assert.throws(() => validateAndParseBackupStore(invalid), DaylogValidationError)
  }

  const valid = validateAndParseBackupStore({
    ...emptyBackup,
    todos: [
      {
        id: "d1",
        text: "喝水",
        done: true,
        recurrence: "daily",
        lastCompletedDate: "2026-12-15",
      },
    ],
  })
  assert.equal(isDailyTodo(valid.todos[0]), true)
  assert.equal(valid.todos[0].done, false)
  assert.equal(isTodoDoneOnDate(valid.todos[0], "2026-12-15"), true)
  assert.equal(isTodoDoneOnDate(valid.todos[0], "2026-12-16"), false)
})

test("client propagates Rust IPC errors and forwards mirror warnings", async (t) => {
  t.after(() => setClientInvokerForTest(null))
  const results = [
    () => Promise.reject("操作无效"),
    () => Promise.resolve({}),
    () =>
      Promise.resolve({
        store: emptyBackup,
        dataDir: "/tmp/daylog",
        defaultDataDir: "/tmp/daylog",
        isCustomDataDir: false,
        storagePath: "/tmp/daylog/daylog.json",
        markdownDir: "/tmp/daylog/markdown",
        warning: "镜像未同步",
      }),
  ]
  setClientInvokerForTest(async () => {
    const next = results.shift()
    return next()
  })

  const warnings = []
  const save = () =>
    requestDaylogAction(addDecemberEntry, (message) => warnings.push(message))
  await assert.rejects(save(), /操作无效/)
  await assert.rejects(save(), /响应异常/)
  assert.deepEqual((await save()).store, emptyBackup)
  assert.deepEqual(warnings, ["镜像未同步"])
})

test("getDateRailBuckets surfaces future dates with continued entries above today and keeps them out of archives", () => {
  const todayKey = "2026-12-09"
  const makeEntry = (id, date) => ({
    id,
    date,
    period: "morning",
    text: "推进任务",
    tags: [],
    createdAt: "2026-12-09T12:00:00.000Z",
    updatedAt: "2026-12-09T12:00:00.000Z",
  })

  const withTomorrow = getDateRailBuckets(
    {
      entries: [
        makeEntry("e1", "2026-12-10"),
        makeEntry("e2", "2026-12-01"),
      ],
      days: {},
    },
    todayKey,
    todayKey
  )
  assert.equal(withTomorrow.recentDates[0], "2026-12-10")
  assert.equal(withTomorrow.recentDates[1], "2026-12-09")
  assert.equal(withTomorrow.recentDates.length, 8)
  assert.deepEqual(withTomorrow.olderDates, ["2026-12-01"])

  const withMultipleFuture = getDateRailBuckets(
    {
      entries: [makeEntry("e1", "2026-12-10")],
      days: {
        "2026-12-11": {
          reflection: "提前记一句明后天计划",
          updatedAt: "2026-12-09T12:00:00.000Z",
        },
      },
    },
    todayKey,
    "2026-12-01"
  )
  assert.deepEqual(withMultipleFuture.recentDates.slice(0, 3), [
    "2026-12-11",
    "2026-12-10",
    "2026-12-09",
  ])
  assert.deepEqual(withMultipleFuture.olderDates, ["2026-12-01"])

  const emptySelectedFuture = getDateRailBuckets(
    { entries: [], days: {} },
    todayKey,
    "2026-12-10"
  )
  assert.equal(emptySelectedFuture.recentDates[0], "2026-12-10")
  assert.deepEqual(emptySelectedFuture.olderDates, [])

  const clearedFuture = getDateRailBuckets(
    { entries: [], days: {} },
    todayKey,
    todayKey
  )
  assert.equal(clearedFuture.recentDates[0], "2026-12-09")
  assert.equal(clearedFuture.recentDates.length, 7)
  assert.deepEqual(clearedFuture.olderDates, [])
})

test("moveItemInOrder reorders items accurately across positions", () => {
  assert.deepEqual(moveItemInOrder(["a", "b", "c", "d"], "a", "c", "after"), [
    "b",
    "c",
    "a",
    "d",
  ])
  assert.deepEqual(moveItemInOrder(["a", "b", "c", "d"], "d", "b", "before"), [
    "a",
    "d",
    "b",
    "c",
  ])
  assert.deepEqual(moveItemInOrder(["a", "b", "c"], "b", "b", "after"), [
    "a",
    "b",
    "c",
  ])
})

test("computeWorkoutStats summarizes counts, days since split, and 12-week heatmap", () => {
  // 2026-12-19 is Saturday
  const workouts = [
    {
      id: "w1",
      date: "2026-12-19",
      split: "chest",
      note: "状态稳",
      createdAt: "2026-12-19T10:00:00.000Z",
      updatedAt: "2026-12-19T10:00:00.000Z",
    },
    {
      id: "w2",
      date: "2026-12-16",
      split: "back",
      createdAt: "2026-12-16T10:00:00.000Z",
      updatedAt: "2026-12-16T10:00:00.000Z",
    },
    {
      id: "w3",
      date: "2026-11-25",
      split: "legs",
      createdAt: "2026-11-25T10:00:00.000Z",
      updatedAt: "2026-11-25T10:00:00.000Z",
    },
    {
      id: "w4",
      date: "2026-10-01",
      split: "chest",
      createdAt: "2026-10-01T10:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    },
  ]
  const stats = computeWorkoutStats(workouts, "2026-12-19")
  assert.equal(stats.totalCount, 4)
  assert.equal(stats.thisWeekCount, 2)
  assert.equal(stats.thisMonthCount, 2)
  assert.equal(stats.last30DaysCount, 3)
  assert.deepEqual(stats.allSplitCounts, { chest: 2, back: 1, legs: 1 })
  assert.deepEqual(stats.last30SplitCounts, { chest: 1, back: 1, legs: 1 })
  assert.deepEqual(stats.daysSinceSplit.chest, { date: "2026-12-19", daysAgo: 0 })
  assert.deepEqual(stats.daysSinceSplit.back, { date: "2026-12-16", daysAgo: 3 })
  assert.deepEqual(stats.daysSinceSplit.legs, { date: "2026-11-25", daysAgo: 24 })
  assert.equal(stats.heatmapCells.length, 84)
  assert.equal(stats.heatmapCells[82].isToday, true)
  assert.equal(stats.heatmapCells[82].split, "chest")
  assert.equal(stats.heatmapCells[83].isFuture, true)
})

test("workout markdown formatting, date rail buckets, and backup validation", () => {
  const workout = {
    id: "w1",
    date: "2026-12-01",
    split: "legs",
    note: "深蹲发力顺",
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
  }
  const dayMd = formatDayMarkdown("2026-12-01", [], "早睡", workout)
  assert.ok(dayMd.includes("> 今日训练：腿（深蹲发力顺）\n\n> 今日一句：早睡"))

  const rangeMd = formatRangeMarkdown(
    ["2026-12-01"],
    { ...emptyBackup, settings: undefined, workouts: [workout] },
    "测试"
  )
  assert.ok(rangeMd.includes("## 2026-12-01（周二）"))
  assert.ok(rangeMd.includes("> 今日训练：腿（深蹲发力顺）"))

  const buckets = getDateRailBuckets(
    { entries: [], days: {}, workouts: [workout] },
    "2026-12-19",
    "2026-12-19"
  )
  assert.deepEqual(buckets.olderDates, ["2026-12-01"])

  const parsed = validateAndParseBackupStore({ ...emptyBackup, workouts: [workout] })
  assert.equal(parsed.workouts.length, 1)
  assert.equal(parsed.workouts[0].note, "深蹲发力顺")

  assert.throws(
    () =>
      validateAndParseBackupStore({
        ...emptyBackup,
        workouts: [workout, { ...workout, id: "w2" }],
      }),
    DaylogValidationError
  )
  assert.throws(
    () =>
      validateAndParseBackupStore({
        ...emptyBackup,
        workouts: [{ ...workout, split: "arms" }],
      }),
    DaylogValidationError
  )
  assert.equal(
    sanitizeImportedStore({
      ...emptyBackup,
      workouts: [{ ...workout, note: "x".repeat(320) }],
    }).workouts[0].note.length,
    300
  )
})
