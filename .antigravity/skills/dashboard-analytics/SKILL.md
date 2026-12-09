---
name: dashboard-analytics
description: Credit card limit vs utilized debt accounting, inline dashboard category drill-down, scrollable multi-month cash flow, income/expense breakdowns, and past-present-future financial insights.
---
1. **Credit Card Math:**
   - `Credit Limit` = initial card limit (never added to owned assets).
   - `Amount Used (Total Owed)` = amount needed to pay back to restore the original `Credit Limit` (`Credit Limit - Available Credit`, or cumulative unpaid card expenses minus card payments/transfers).
   - `Available Credit` = `Credit Limit - Amount Used`.
   - `Net Worth` = `(Cash + Bank/Savings + Investments) - Amount Used`. Never deduct the full `Credit Limit` from Net Worth.
2. **Per-Card Pie Chart:** Render an individual pie/donut chart per credit card showing `Amount Used` vs `Available Credit`.
3. **Inline Category Drill-Down:** Selecting a category within the active date range expands/renders all matching transactions directly inside the Overview Dashboard (do NOT route "View All" to the global unfiltered transaction history).
4. **Cash Flow & Dual Breakdowns:** Make the cash flow chart horizontally scrollable across all available months (not truncated to 3–6 months), and provide both an **Income Breakdown** and an **Expense Breakdown** toggle/view.
5. **Past → Present → Future Narrative:** Structure the dashboard hierarchy clearly around Past (historical monthly trend & savings rate), Present (live Net Worth, Total Owed, Available Credit, active range cash flow), and Future (run-rate savings projection, credit payoff timeline, and projected 3/6/12-month net worth).