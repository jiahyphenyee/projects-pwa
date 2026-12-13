# Architecture decisions

Changes to the shared data contract: a tab, a column, or what a column means
(CONTRIBUTING.md, "Shared data contract"). Newest first. Earlier changes are noted in
`docs/SYSTEM_REFERENCE.md`.

## 2026-12-13 — `Job labour budget` tab (planned man-days per trade)

**Tab:** `Job labour budget` in the main workbook, name from System config
`TAB_JOB_LABOUR_BUDGET` (default "Job labour budget"). Created by
`node scripts/setup-job-labour-budget-tab.mjs` (idempotent; `--dry-run` first).

| Col | Header | Meaning |
|---|---|---|
| A | `budget_id` | `LBB-0001`…, max+1 |
| B | `project_code` | `PRJ-…` |
| C | `quote_id` | Blank = the whole job. This app writes whole-job rows only |
| D | `trade` | A worker trade (Painter, Electrician, Plumber…), as in Workers / the timesheets |
| E | `planned_days` | Man-days, whole or half. Blank or 0 = budget removed |
| F | `set_by` | Who saved it (session name) |
| G | `set_at` | ISO 8601 with +08:00 |
| H | `note` | Optional |

**Rules.** Append-only: a change is a new row, and the latest row per
(`project_code`, `quote_id`, `trade`) wins, trade compared without case. Rows are never
rewritten or deleted. Header row only, no ℹ note row, data from row 2. **Days only, never
money**: this workbook is shared by link.

**Who reads and writes it.** The Projects PWA owns it: the Summary's "Labour budget"
screen writes it, and the Summary shows budget against actual days per trade, Watch at
`WATCH_LEVEL_PCT` and Over past `OVER_LEVEL_PCT` (80% / 100% by default). The WhatsApp bot
reads it for its Weekly job report (budget_days, actual_days_to_date, days_left, flag); a
missing tab reads as no budgets in both.

**Why a new tab and not columns on Projects:** a job has a budget per trade, and Projects
has a protected column and is read by index by the expense app.

## 2026-12-13 — Timesheet labour feed (read-only, outside the workbook)

Not a workbook change, listed so the contract is in one place. The Projects PWA reads tab
`Job labour` of the private feed sheet the WhatsApp bot writes (`LABOUR_FEED_SHEET_ID`,
default the live feed): `project_code, trade, worker_name, worker_days, ot_hours,
day_cost, ot_cost, total_cost, first_date, last_date, status, updated_at`, by header name.
`status` other than `ok` is shown as an estimate. The app never writes that sheet, and
its figures are never copied into the workbook.
