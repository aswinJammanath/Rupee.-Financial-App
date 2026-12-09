# Workspace Rules
- Repo: Rupee.-Financial-App (`D:\aswinjammanath\Workspaces\AI\Rupee.-Financial-App`).
- Token Economy: Read only `@`-tagged files and their direct state/helper modules; never scan `node_modules` or `csv-import.js`/`mymoney-import.js` unless needed for account types.
- Accounting Accuracy: Treat credit card limits separately from cash/bank assets. Never count an unused credit limit as owned cash or debt.
- UI Standard: Keep Indian Rupee (`₹`) formatting, responsive layout, and zero regression on existing CSV import or transaction timestamps.