# Rupee

Rupee is a browser-based personal finance tracker for India. It records income, expenses and transfers across bank accounts, cash, wallets, credit cards and loans. It formats figures in INR and saves entries and appearance preferences in browser storage.

## Run locally

From the source directory, run `python3 -m http.server 3000 --bind 127.0.0.1` and visit <http://127.0.0.1:3000>. If working in the original workspace layout, add `--directory public`.

## Publish with GitHub Pages

1. Create a GitHub repository and extract the source archive.
2. Upload the HTML, CSS, JavaScript files and this README to the root of the repository's default branch. Commit the files.
3. Under **Settings → Pages**, choose **Deploy from a branch**, then select the default branch and **/ (root)**. Save and open the URL GitHub provides.

The app has no build step, server database or API key. Publish the source files and keep your backups and CSVs in private storage. Financial data lives in the browser profile and origin where it was entered. When moving to a new URL or browser, download a backup from your existing workspace and restore it in the new one.

## Filter the Overview

Choose a day, week, month or custom date range and check the categories you want to include. The activity totals, cash flow chart, spending breakdown and recent transactions reflect those filters. Net worth and total owed show current balances across all accounts. Weeks begin on Monday, and custom ranges include both endpoint dates.

## Export and projections

Open **Help & insights** and choose **Download CSV**. Google Sheets can load the file using **File → Import → Upload**. Keep spreadsheet formula conversion off when reviewing user-entered text. The CSV uses UTF-8, ISO dates and INR decimal amounts. The `record_type` field distinguishes metadata, accounts, categories and transactions. Account IDs link transactions and both sides of a transfer. The signed current balance uses the export date as its cutoff. Transaction rows may include future entries for planning.

The optional checkbox includes account names and transaction descriptions. With the checkbox off, the export uses generic account labels and omits descriptions. Category names, dates and amounts still appear. Review the export before sharing it. To request a projection, upload the CSV to a file-capable AI chat and use **Copy prompt**. The in-app suggestions use recorded data and run locally.

### Import a Rupee CSV

Choose **Help & insights → Import CSV** and select an original file downloaded from Rupee. Review the record counts and confirm to replace the current ledger. If names and descriptions were omitted from that export, the imported ledger uses the generic labels and transaction types. CSV import retains your current appearance settings. Use the original export file, since a spreadsheet editor can change column values when resaving a CSV.

### Import a MyMoney CSV

1. Choose **Help & insights → Import MyMoney** and select an export with the headers `TIME,TYPE,AMOUNT,CATEGORY,ACCOUNT,NOTES`. Rupee recognises month-name timestamps such as `Sep 30, 2025 11:55 PM` and type labels such as `(-) Expense`, `(+) Income` and `(*) Transfer`. For numeric dates such as `30/09/2025`, select the date order that matches your export. Year-first dates are read automatically.
2. The importer now handles trailing spaces after closing quotes before delimiters or line breaks, multiline notes with embedded newlines, literal double-quote characters inside notes (e.g., `12.7" 3K Display`), and transfer arrows including ASCII `->`, `-`, and Unicode `→`, `←`. Accounts from both transaction lines and transfers are auto-created with zero opening balance.
3. If a transfer lists only one account, choose the source and destination when prompted. For transfers with both accounts in a field such as `Savings->Cash`, Rupee uses the arrow to determine the direction.
4. Review the counts and confirm if you want to replace your ledger. The import treats amounts as INR, stores notes as transaction descriptions, and creates accounts with a zero opening balance. Update the account types and opening balances in **Accounts** using the balances before the first imported transaction.

#### Known Limitations
- CSV files must be saved from their original export source; editing in spreadsheets can alter column values or formatting that Rupee expects.

### Download and restore an encrypted backup

1. Open **Help & insights → Download backup**. Enter and confirm a password of at least 12 characters. Save the downloaded JSON file to your device or private storage and keep the password in your password manager.
2. To recover or move the workspace, choose **Restore backup**, select the JSON file, enter its password, and review the record counts. Confirm to replace the current ledger and appearance settings.
3. Take a new backup after important changes or as part of your monthly review. Keep a separate copy so you can recover if the device is lost. Password recovery is unavailable, so keep the password accessible to you.

Rupee encrypts and decrypts backup files locally in the browser using Web Crypto. Backup requires HTTPS or localhost. Routine browser storage and CSV exports contain readable financial data.
