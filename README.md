# ฿ BudgetTracker 2026

BudgetTracker is a full-stack personal & household financial management web application built with **Angular (Signals & Standalone Components)**, **Tailwind CSS v4**, and **Firebase Firestore**.

🌐 **Live Web Application:** [https://budget-tracker-two-ruddy.vercel.app/](https://budget-tracker-two-ruddy.vercel.app/)

---

## 🚀 Key Features

### 📊 Dashboard & Expenditure Velocity
- **Timeframe Velocity Analytics:** Instant visibility into **Today's Spent**, **This Week's Spent**, **This Month's Spent**, and **This Year's Total** (Sunday-safe week boundaries).
- **Category & Utility Budget Caps:** Configure custom monthly limits for Food, Electricity, Water, Entertainment, and Fuel — each cap is evaluated against the **current month's** spending, never all-time totals.
- **Visual Budget Warnings:** Automatic red alert banners when the current month's expenditure reaches or exceeds the configured threshold (>80% of the monthly cap).
- **LIFO Sorting:** Real-time expense logs ordered by creation timestamp (`YYYY-MM-DD HH:mm:ss`).

### 💳 Multi-Account & Balance Audit
- **Account Ledger:** Track Joint Bank Accounts (Bank Jago Joint, BCA, Dana Darurat / Emergency Funds) and E-Wallets (GoPay, Cash).
- **Manual Balance Adjustments:** Adjust account nominals with mandatory reason logging — every adjustment is persisted to Firestore together with its reason and survives reloads (full audit trail).
- **Inter-Account Transfers:** Transfer funds between accounts (e.g. Dana Darurat to Bank Jago); transfers are persisted to Firestore and survive reloads.

### 🤝 Nalangin Ledger (Debts & Receivables)
- **Dedicated `/nalangin` Tab:** Manage shared purchases with real-time Firestore synchronization.
- **Tagihan (Receivables) & Hutang (Payables):** Track money owed by/to others with one-click **Settled** toggles (persisted for both ledger entries and bot-created entries).
- **Debt-aware totals:** Debts and receivables live only in the nalangin ledger and are **never counted in expense totals** (Today's / This Month's Spent, charts, and exports stay clean).

### 🎯 Interactive Target Savings
- **Goal Progress Tracking:** Real-time percentage progress bars for emergency funds and long-term commitments.
- **Freelance / Deposit Top-Ups:** Direct "+ Add Deposit (Freelance)" button to credit freelance earnings straight into savings targets.

### 🤖 2-Step Interactive Telegram Bot
- **Interactive Confirmations:** Bot parses text commands (`Pecel ayam 2 total 50rb`) and asks for confirmation (`yes` / `correct for ID123` / `cancel`) before committing to the database.
- **Amount parsing:** `50rb` / `50k` / `50.5k` parse to 50,500 and `50.000` to 50,000 (a dot is a thousands separator only when it groups exactly three digits; otherwise it is a decimal point). Explicit negative amounts are rejected with guidance instead of being silently logged.
- **Bot Nalangin Logging:** Create debts/receivables (`tagihan ilyas 50k pecel ayam`) and execute settlement (`tagihan ilyas lunas`).
- **Live Queries:** Ask bot for `today expense`, `list tagihan`, `list hutang`, `pending list`, or `/myid`.
- **Fail-Closed Security Guard:** Every webhook request must carry the `X-Telegram-Bot-Api-Secret-Token` header (403 otherwise), and messages are rejected when the `TELEGRAM_AUTHORIZED_CHAT_IDS` whitelist is empty or unset.

### 📁 Excel & Database Backup Engine
- **Categorized Excel Exports:** Generates multi-sheet Excel workbooks (`Monthly Summary & Buffer` and `Expenses Breakdown`). Income and buffer columns are clearly labelled **example** figures (income is not tracked by the app).
- **Template Download:** Pre-formatted `.xlsx` spreadsheet template for bulk data imports.
- **Full JSON DB Backup & Restore:** One-click export and restore of every data section — expenses, accounts, nalangin ledger, savings targets, transfers, and balance logs. Restores are idempotent (documents keep their ids), so re-importing the same backup never duplicates data.

---

## 🛠️ Environment Variables

Copy `.env.example` to `.env` (or configure Vercel Environment Variables) and fill in the values. `.env` is gitignored and `.env.example` documents every variable in full. Any `NG_APP_*` variable is inlined into the **public** client bundle at build time — never put a secret in one.

**Server-side secrets** (consumed by `api/telegram-webhook.js` and `supabase/functions/telegram-webhook`):

```env
TELEGRAM_BOT_TOKEN=your_telegram_bot_token
TELEGRAM_WEBHOOK_SECRET_TOKEN=your_webhook_shared_secret
TELEGRAM_AUTHORIZED_CHAT_IDS=123456789,987654321
FIREBASE_API_KEY=your_firebase_web_api_key
FIREBASE_PROJECT_ID=your_firebase_project_id
```

**Client build configuration** (consumed by `src/environments/environment.ts`):

```env
NG_APP_FIREBASE_API_KEY=your_firebase_api_key
NG_APP_FIREBASE_DATABASE_URL=your_firebase_database_url
NG_APP_FIREBASE_PROJECT_ID=your_firebase_project_id
NG_APP_FIREBASE_MESSAGING_SENDER_ID=your_messaging_sender_id
NG_APP_FIREBASE_APP_ID=your_firebase_app_id
NG_APP_TELEGRAM_AUTHORIZED_CHAT_IDS=123456789,987654321
```

`NG_APP_TELEGRAM_AUTHORIZED_CHAT_IDS` is shown in the client UI only (cosmetic); the server-side `TELEGRAM_AUTHORIZED_CHAT_IDS` is the authoritative security gate.

---

## 💻 Development Commands

Requires **Node.js ≥ 20.19** (see `engines` in `package.json`).

### Start Local Development Server
```bash
npm start
```
Navigates to `http://localhost:4200/`.

### Build Production Bundle
```bash
npm run build
```

### Run Unit Tests
```bash
npm test
```

---

## 💾 Data & Persistence Semantics

All user data lives in **Cloud Firestore** and is per-user: the security rules require authentication and scope every document to its owner (`userId` field), so personal financial data is readable and writable only by its owner.

| Section | Firestore collection(s) |
|---|---|
| Expenses | `expenses` |
| Payment accounts & balances | `accounts` |
| Inter-account transfers | `transfers` |
| Balance-adjustment audit log | `balance_logs` |
| Nalangin debts / receivables | `nalangin_ledger` |
| Savings targets | `savings_targets` |

- Balances, transfers, and the balance-adjustment audit log persist across reloads (they are not in-memory).
- Spreadsheet imports add only new rows — re-importing the same file does not duplicate documents.
- Sign-in uses Firebase Auth (email / Google) with optional TOTP two-factor authentication; 2FA codes are validated server-side by Firebase Auth.

## ⚠️ Known Limitations

- Income and buffer figures on the cashflow page and in the Excel `Monthly Summary & Buffer` sheet are fixed **example** values (income is not tracked by the app); they are labelled as such everywhere they appear.
- The Telegram bot works on **text commands only** — there is no OCR/receipt-image recognition, and photos without a caption are ignored by the webhook.
- The Supabase Edge Function (`supabase/functions/telegram-webhook`) is an alternative webhook implementation; the deployed target is Vercel (`api/telegram-webhook.js`).

## 🔒 Security

Operational hardening steps (bot token rotation, webhook secret registration, Firestore rules publishing) are documented in [`SECURITY_RUNBOOK.md`](./SECURITY_RUNBOOK.md). Report security issues privately to the repository maintainer (see the copyright holder in [`LICENSE`](./LICENSE)).

---

## 📑 Tech Stack
- **Frontend:** Angular 22 (Signals, Standalone Components, Control Flow)
- **Styling:** Tailwind CSS v4, SCSS
- **Database & Auth:** Firebase Firestore & Firebase Auth
- **Serverless Webhook:** Vercel Node.js Serverless Functions / Supabase Edge Functions (Deno)
- **Visualization:** Chart.js
- **Spreadsheets:** SheetJS (@e965/xlsx)
- **Testing:** Vitest

---

## 📄 License

Released under the [MIT License](./LICENSE) — © 2026 Muhammad Maulana Yusuf.
