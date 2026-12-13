# Changes by William

Every pull request William (or Claude on his behalf) opens, newest first. Jia Yee reviews and merges all of them.

| Date | Branch | What | Status |
|---|---|---|---|
| 2026-12-13 | william/job-labour-budget | [schema] Labour budget: planned man-days per trade, `Job labour budget` tab, budget vs actual days with Watch/Over (on top of job-labour) | Open for review |
| 2026-12-13 | william/job-labour | [data] Own labour from timesheets on the Summary (by trade and worker) and in cost, profit, margin and the flag; read-only feed sheet | Open for review |
| 2026-12-05 | william/backdate-past-jobs | Past jobs invoiced on the client-accepted date (before this month); due from today | Merged |
| 2026-12-05 | william/line-service-from-wording | Lines default to the quote's Trade; General lines get their service from wording; one-click "set the trade" | Merged |
| 2026-12-05 | william/suggest-by-service | "Quoted before" suggestions follow the line's service; repeated past prices folded | Merged |
| 2026-12-04 | william/paste-price-columns | Paste from Excel: ask which set of prices when a paste has several (hidden columns too); TBC takes the billed amount | Merged |
| 2026-12-02 | william/insights-3 | Insights 3/3: confirmed work ahead and variation orders billed vs unbilled, read-only (on top of insights-2) | Open for review |
| 2026-12-02 | william/insights-2 | Insights 2/3: money owed by age and quote win rate, read-only (on top of insights-1) | Open for review |
| 2026-12-02 | william/insights-1 | Insights 1/3: where the margin is (by service, by property type), read-only | Open for review |
| 2026-12-02 | william/overview-fixes | Overview fixes: "Not yet invoiced" can no longer go negative; Completed sorted by real close date (read-only) | Open for review |
| 2026-12-02 | william/money-3-receipts | Money 3/3: tap an expense to see its receipt, read-only (on top of money-2-invoices) | Merged #25 |
| 2026-12-02 | william/money-2-invoices | Money 2/3: Xero invoices tab on the Money screen, read-only (on top of money-1-expenses) | Merged #24 |
| 2026-12-02 | william/money-1-expenses | Money 1/3: every expense across projects, with search and filters, read-only (replaces #22 with 2/3 and 3/3) | Merged #23 |
| 2026-12-02 | william/overview | Overview: every project on one screen (dashboard checkpoint 2), read-only | Merged #21 |
| 2026-12-01 | william/paste-from-excel | "Paste from Excel" on the quote screen, with a column-check preview (no Sheet change) | Merged #20 |
| 2026-12-01 | william/shared-sheet-reads | Fix "Could not load costs": page loads share identical Sheets reads for 15 s (Google read quota) | Merged #19 |
| 2026-11-08 | william/quote-costing | [schema] Quotes table on the Summary; Quote field on costs (Project costs O quote_id) | Merged #18 |
| 2026-11-08 | william/several-quotes-screens | Several quotes per project, screens: quote tabs, name and trade, per-quote billing panel (on top of several-quotes) | Merged #17 |
| 2026-11-08 | william/several-quotes | [schema] Several quotes per project, server side: Quotes AD:AF, VOs per quote, per-quote billing summary | Merged #16 |
| 2026-11-08 | william/live-billed-amounts | Billed amounts read live from Xero (edited, voided, shared-invoice mismatch); "outside this quote" figure on the Summary (on top of bill-in-full-default) | Merged #14, re-opened onto main as #15 (merged) |
| 2026-11-08 | william/bill-in-full-default | Bill in full by default; payment plan only when added; no $0 stages on the Summary (on top of final-invoice-lines) | Merged #13 |
| 2026-11-06 | william/final-invoice-lines | Final payment invoice in Xero lists all quote lines instead of one balance line | Merged #12 |
| 2026-10-28 | william/progress-claims | [data][schema] Progress claims: bill by % of work done | Merged #11 |
| 2026-10-28 | william/bill-together | [data] Bill several payment stages together on one invoice | Merged #10 |
| 2026-10-28 | william/cost-receipts | Tap a cost to see its receipt and details | Merged #9 |
| 2026-10-28 | william/quotes-page | Quotes page | Merged #8 |
| 2026-10-26 | william/project-invoices | Xero invoices on the project page: stage, PDF download, drafts listed not counted; Invoices screen to link invoices; `Xero links` tab | Merged #6 |
| 2026-10-26 | william/collab-docs | CONTRIBUTING.md, PR template, CODEOWNERS, this list | Merged #7 |
