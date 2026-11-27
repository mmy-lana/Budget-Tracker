# Security Runbook — Telegram Bot Token Rotation & Firestore Rules

Operational checklist for the console-side actions of BATCH-01 (SEC-001, SEC-002, SEC-003).
These steps cannot be done from the repository; they are performed in the Telegram /
Firebase consoles and the deployment dashboard. Do them in order.

## A. Rotate the exposed Telegram bot token (SEC-002)

The old token shipped in the public production bundle (`main-*.js`) and must be treated
as compromised — anyone could read bot traffic or control the bot.

- [ ] Open Telegram → **@BotFather** → `/mybots` → select the bot → **API Token** →
      **Revoke current token** (or `/revoke`).
- [ ] Copy the new token. Never paste it into client code, `NG_APP_*` variables, or chat.
- [ ] Update `TELEGRAM_BOT_TOKEN` in Vercel (Project → Settings → Environment Variables)
      and/or Supabase (Edge Functions → Secrets) with the new value.
- [ ] Confirm no `NG_APP_TELEGRAM_BOT_TOKEN` variable exists anywhere (build inputs included).
      It was removed from `src/environments/environment.ts` (SEC-002; the file moved
      from the old `src/src/environments/` double-nesting in BATCH-06) and must stay gone.
- [ ] Redeploy the project so the serverless handler picks up the new token.
- [ ] Treat all past bot updates/`getUpdates` traffic as potentially read by a third party.

## B. Register the webhook secret token (SEC-003)

- [ ] Generate a strong random secret, e.g. `openssl rand -hex 32`.
- [ ] Store it as `TELEGRAM_WEBHOOK_SECRET_TOKEN` (Vercel env vars and/or Supabase secrets).
- [ ] Re-register the webhook so Telegram sends it on every update (use the *new* bot token):

      curl -X POST "https://api.telegram.org/bot<NEW_BOT_TOKEN>/setWebhook" \
        -d "url=https://<your-domain>/api/telegram-webhook" \
        -d "secret_token=<TELEGRAM_WEBHOOK_SECRET_TOKEN>"

- [ ] Verify: `curl "https://api.telegram.org/bot<NEW_BOT_TOKEN>/getWebhookInfo"` shows the
      expected URL and a non-empty `pending_update_count` of 0/low.

Both webhook implementations (`api/telegram-webhook.js`,
`supabase/functions/telegram-webhook/index.ts`) now reject every request with **403** unless
the `X-Telegram-Bot-Api-Secret-Token` header matches, and reject **every** message with 403
when `TELEGRAM_AUTHORIZED_CHAT_IDS` is empty or unset (fail closed). Set the whitelist
(comma-separated chat ids) in the same place as the secrets; a user can discover their chat
id by messaging the bot once it is whitelisted, or via
`curl "https://api.telegram.org/bot<NEW_BOT_TOKEN>/getUpdates"`.

## C. Lock down Firestore rules (SEC-001)

The `expenses` collection is currently readable by anyone with the public Firebase web API
key. The intended rules live in [`firestore.rules`](./firestore.rules) (authenticated,
owner-scoped via the `userId` field on each document).

- [ ] **Before deploying**, make the writers compliant (otherwise bot/app writes break):
  - [ ] Client writes (`src/app/core/services/expense.service.ts` etc.) must stamp
        `userId: <Firebase Auth uid>` on create/update (planned with BATCH-02 changes).
  - [ ] The Telegram webhook writes to Firestore over unauthenticated REST; give it an
        authenticated path (dedicated service account, or a Firebase Auth custom token for
        a bot user) and have it stamp the same `userId`.
- [ ] Firebase console → **Firestore Database → Rules** → paste `firestore.rules` → **Publish**.
- [ ] Note: everything outside the matched collections falls to default deny under
      this file; extend it for `users` and any future collection before those
      features need live reads/writes. (BATCH-02 landed `accounts`, `transfers`,
      `balance_logs`, `nalangin_ledger`, `savings_targets` — see section E.)
- [ ] Verify the SEC-001 probe now fails (expect **403**):

      curl "https://firestore.googleapis.com/v1/projects/<project-id>/databases/(default)/documents/expenses?pageSize=1&key=<public-web-api-key>"

- [ ] Verify the app still works for a signed-in user (login → dashboard → add expense).

## D. Post-change smoke test

- [ ] Send a real message to the bot from a whitelisted chat → expense is created.
- [ ] POST a forged update to `/api/telegram-webhook` **without** the secret header → **403**.
- [ ] Temporarily clear `TELEGRAM_AUTHORIZED_CHAT_IDS` → any message → **403** (fail closed).
- [ ] Production bundle scan: `grep -rE "[0-9]{8,10}:AA" dist/` and
      `grep -r "telegramBotToken" dist/` both return **no matches**.

## E. BATCH-02 — data-integrity persistence (BUG-001/002/003/005)

Repository-side fixes are in place: accounts, transfers and the balance-adjustment
audit log persist to Firestore (`accounts`, `transfers`, `balance_logs`); JSON
export/restore covers every section (including `balanceLogs`) with idempotent,
duplicate-free restores; re-importing a spreadsheet no longer re-creates existing
documents; and debt/receivable rows (`receivable`/`payable`/`settled_nalangin`
and `[Tagihan]`/`[Hutang]` titles) no longer move any expense total. The steps
below are console-side and cannot be done from the repository.

- [ ] Publish the updated [`firestore.rules`](./firestore.rules) (step C) — it now
      also matches `accounts`, `transfers`, `balance_logs`, `nalangin_ledger`
      and `savings_targets` (signed-in reads, owner-scoped writes).
- [ ] Backfill `userId` on pre-existing documents in all collections. The rules
      are owner-scoped, so documents written before BATCH-02 (no `userId` field)
      cannot be updated or deleted; stamp the owner's Firebase Auth uid on each
      with a one-off admin script or manually in the console.
- [ ] No composite indexes are required for the new listeners (single-field
      `createdAt` ordering only).
- [ ] Live acceptance checks after deployment (these need the deployed app and
      were NOT run from the repository):
  - [ ] Execute an inter-account transfer and a manual balance adjustment →
        reload the dashboard → balances, the transfer and the audit-log entry
        (reason included) survive the reload.
  - [ ] Import the same `.xlsx` sheet twice → the expense document count stays
        stable (the second import reports 0 new items).
  - [ ] Export Full DB (JSON) → Restore that file → every section (expenses,
        accounts, nalangin ledger, savings targets, transfers, balance logs)
        round-trips; restoring the same file again adds no duplicates.
  - [ ] Log a 50k fallback debt via the bot (`tagihan ilyas 50k …` with the
        `nalangin_ledger` write denied) → "Today's/Month's Spent" figures and the
        chart do not move; then settle it (`tagihan ilyas … lunas`) → totals are
        still unchanged and the entry shows as **Settled** in the ledger.

## F. BATCH-03 — money-math correctness (BUG-004/006/007/008)

Repository-side fixes are in place: budget caps are evaluated against
current-month spend (not all-time totals); the bot's amount parser treats '.'
as a thousands separator only when it groups exactly three digits (`50.5k` →
50,500; `50.000` → 50,000) and explicitly rejects negative amounts instead of
dropping the minus (`refund -50000`); the expense editor and the Excel import
now emit only model `ExpenseCategory` values (`Utility Bills`→`utility`,
`Daily Needs`→`other`, legacy `daily`/`bills` rows normalized on edit/import);
and the nalangin settle toggle dispatches to the entry's source collection
(`nalangin_ledger` vs the bot's fallback `expenses` rows) with a reversible
`settledAt` marker and visible failure feedback. The steps below are
console-side and cannot be done from the repository.

- [ ] Live acceptance checks after deployment (these need the deployed app /
      Telegram bot and were NOT run from the repository):
  - [ ] Seed historical spending (e.g. 400 Jan + 400 Feb) plus 100 in the
        current month under a 1,000 monthly food cap → no cap warning fires
        (10% of cap, not the old false 90% alarm); raise current-month spend to
        950 → the warning reports 95%.
  - [ ] Replay the bot vectors: `beli snack 50.5k` → pending total 50,500;
        `beli teh total 33.5` → 33.5; `refund -50000` → explicit "negative
        amounts not supported" reply and NO pending entry; `50rb` / `50k` /
        `rp 50.000` still parse to 50,000.
  - [ ] Add a "Utility Bills" expense from the editor → it lands in the
        `utility` bucket and the 💧 Water & Utilities cap warning can fire for
        it; "Entertainment" is selectable and reaches its cap.
  - [ ] Create a fallback debt (rules-denied `nalangin_ledger`) and settle it
        from the UI Settle toggle → status persists as **Settled** across a
        reload (previously the button silently no-opped); toggle back → pending
        again; repeat for a `nalangin_ledger` entry to cover both sources.

## G. BATCH-05 — correctness polish, SEO & small UI fixes (BUG-009/010/011/012, SEO-001/002)

Repository-side fixes are in place: the "This Week" filter now uses the
`getDay() || 7` Sunday-safe math on a cloned date (matching
`ExpenseService.calculateSummary`, so the table and the stat card agree on
Sundays); income/buffer figures are labelled as fixed EXAMPLES everywhere they
appear (cashflow page, Excel "Monthly Summary & Buffer" sheet — columns are now
`TotalIncomeExample` / `MoneyLeftBufferExample` + a `Note`), and the fictional
`monthlyBuffer: 2,135,700` constant is gone (reported as 0 = "none computed");
the expense editor rejects empty titles and non-positive amounts with visible
inline messages; MFA failures are reported by their real class (a missing
session now says the session expired instead of "Invalid authentication
code."); all write paths and exports store/emit integer Rupiah (round half-up);
`index.html` carries description/OG/Twitter metadata plus a deliberate
`noindex, nofollow` (private finance tool); `robots.txt` (Disallow: /) and
`sitemap.xml` are real static files served before the SPA catch-all. The two
remaining `alert()` dialogs in `ExpenseService` were replaced with thrown
errors that surface through the existing inline aria-live channels, and the
swallowed persistence catches (accounts/transfer/balance-log/budget-cap/reset
writes) now surface failures to the same channels. Unit vectors: 70/70 green.

The steps below are console/live-side and cannot be done from the repository.

- [ ] Live acceptance checks after deployment (these need the deployed app):
  - [ ] `curl -I https://budget-tracker-two-ruddy.vercel.app/robots.txt` →
        HTTP 200 `text/plain` with `User-agent: * / Disallow: /` (previously
        the SPA shell, `text/html`); `/sitemap.xml` → 200 `application/xml`.
  - [ ] View-source the live page → `meta description`, `og:*`, `twitter:*`
        and `meta robots="noindex, nofollow"` are present.
  - [ ] On a Sunday, open Expenses → "This Week" shows that Sunday's and the
        week's Monday's rows and matches the dashboard "This Week's Spent"
        card (the audit §6 BUG-009 vector).
  - [ ] Add Expense modal: try an empty title, then a negative amount →
        visible inline validation error and nothing is written; a valid save
        shows whole-Rupiah unit prices (e.g. Rp 50,000 ÷ 3 → 16,667).
  - [ ] MFA sign-in with an expired/lost challenge → "Your verification
        session has expired…" (not "Invalid authentication code."); a wrong
        TOTP code still reports "Invalid authentication code."
  - [ ] Export Excel → "Monthly Summary & Buffer" shows
        `TotalIncomeExample`/`MoneyLeftBufferExample` + the Note column (no
        bare `TotalIncome`), and every money cell is a whole Rupiah.
  - [ ] Force a write failure (e.g. offline) while transferring funds,
        adjusting a balance, toggling Settle, saving a budget cap or resetting
        expenses → inline error message appears; no browser alert() dialogs.

Residuals recorded for BATCH-07 (outside BATCH-05's bounded file scope):
`api/telegram-webhook.js:621` (`const unitPrice = totalAmount / quantity`)
still stores unrounded doubles — round half-up there (or drop the duplicate bot
implementation under REL-006) so bot-written rows are integer Rupiah too; the
`ExpenseSummary.monthlyBuffer` field itself remains in
`src/app/core/models/expense.model.ts` (now always 0) pending model cleanup.
→ Both residuals are resolved in BATCH-07 (see §I): `unitPrice` is rounded
half-up at write and the dead `monthlyBuffer` field is removed.

## H. BATCH-06 — documentation & license accuracy (DOC-001/002/003, LIC-001)

Repository-side fixes are in place: README claims now describe the repaired
behavior (monthly cap evaluation, persisted transfers/balance audit log,
debt-aware totals, idempotent full-section backup/restore, fail-closed bot
guard, example-labelled income/buffer), all consumed env vars (serverless +
`NG_APP_*`, incl. `NG_APP_FIREBASE_DATABASE_URL`) are documented, the
`src/src/environments` double-nesting was normalized to
`src/environments/environment.ts`, the in-app Telegram page no longer claims
OCR/photo parsing and its status badge is wired to the real health GET, and
`package.json`/README carry MIT license metadata consistent with `LICENSE`.
The steps below are console/live-side and cannot be done from the repository.

- [ ] Live acceptance checks after deployment (these need the deployed app):
  - [ ] `curl -i https://budget-tracker-two-ruddy.vercel.app/api/telegram-webhook`
        → HTTP 200 `{"status":"active",...}` (this is what the in-app
        "Webhook Status" badge now queries; any non-200 shows "Unreachable").
  - [ ] Open the Telegram Sync page in the deployed app → the badge shows
        **Active** only when the endpoint answers; no OCR/photo claim remains.
  - [ ] Vercel → Project → Settings → Environment Variables: confirm the
        configured names match the README/`.env.example` reference exactly
        (serverless: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET_TOKEN`,
        `TELEGRAM_AUTHORIZED_CHAT_IDS`, `FIREBASE_API_KEY`,
        `FIREBASE_PROJECT_ID`; client: the `NG_APP_*` set) and that no
        `NG_APP_TELEGRAM_BOT_TOKEN` exists anywhere.

## I. BATCH-07 — cleanup & hardening (REL-002/003/004/006, INFRA-001)

Repository-side fixes are in place: `strict` enabled in `tsconfig.json`
(build + 70-test suite green under it), unused deps removed
(`@angular/fire`, `@lucide/angular`) and `@ngx-env/builder` bumped to v22,
`legacy-peer-deps` dropped by deleting `.npmrc` (clean peer resolution),
`resetAllExpensesToZero` now aggregates per-document failures, restores
un-deleted rows to local state and throws an honest error (REL-006), the two
bot implementations carry REL-004 parity notices and integer-Rupiah
`unitPrice` (BUG-012), the dead `ExpenseSummary.monthlyBuffer` field is
removed (BUG-010), and `vercel.json` sends `X-Content-Type-Options`,
`Referrer-Policy`, `X-Frame-Options: DENY` and a CSP with
`frame-ancestors 'none'` (INFRA-001). The steps below are console/live-side
and cannot be done from the repository.

- [ ] Live header check after deployment:
      `curl -sI https://budget-tracker-two-ruddy.vercel.app/` → expect
      `X-Content-Type-Options: nosniff`, `Referrer-Policy:
      strict-origin-when-cross-origin`, `X-Frame-Options: DENY` and a
      `Content-Security-Policy` containing `frame-ancestors 'none'`
      (HSTS stays the Vercel default).
- [ ] Forged clickjack test: serve a page from another origin containing
      `<iframe src="https://budget-tracker-two-ruddy.vercel.app/">` → the
      app must NOT render inside the frame (blocked by `frame-ancestors
      'none'` + `X-Frame-Options: DENY`).
- [ ] Firebase auth proxy regression (CSP compatibility): sign in to the
      deployed app with email/password, Google and TOTP MFA → the
      `/__/auth/*` proxy must keep working. CSP is intentionally NOT attached
      to `__` paths (only `nosniff` + `Referrer-Policy` there) so Firebase's
      auth handler pages run under their own policy.
- [ ] CSP smoke test: open the deployed app with DevTools → zero CSP
      violations and the app renders fully styled. Both `script-src` hashes
      are content hashes of the built `index.html` and must be recomputed if
      that content ever changes: `sha256-2/tOEQ…` = the inline bootstrap
      `window.process = …` script; `sha256-MhtP…` (with `'unsafe-hashes'`) =
      the builder-injected stylesheet `onload="this.media='all'"` handler
      (without it the async stylesheet never activates and the SPA renders
      unstyled).
- [ ] REL-004 deployment-state determination: check Vercel → Project →
      Functions (is `api/telegram-webhook` deployed and serving the webhook?)
      and Supabase → Edge Functions (is `telegram-webhook` deployed?). The
      platform that is NOT serving the live webhook should have its variant
      deleted from the repo — that fully closes REL-004. Until then both
      copies stay in parity (REL-004 parity notices at the top of both
      files). Full unification into one shared module was deliberately NOT
      done: the Vercel variant is Node.js/CommonJS and the Supabase variant is
      a Deno Edge TypeScript function, and the two runtimes share no build or
      module system — extracting common code would require build-pipeline
      changes beyond BATCH-07's bounded file scope, so the smaller hardening
      pass (parity notices + mirroring the BUG-007/BUG-012 fixes into the
      Supabase copy, which had been writing `undefined` unitPrice/subCategory)
      was applied instead.
- [ ] `npm audit` after the dep prune: the production audit surface has
      shrunk (no more `@angular/fire` → `@schematics/angular`/`firebase`
      advisory drag-in). Record the remaining count at release time.
