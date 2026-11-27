import { Injectable, signal, inject, computed } from '@angular/core';
import { 
  collection, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  doc, 
  query, 
  orderBy, 
  onSnapshot,
  setDoc,
} from 'firebase/firestore';
import { FirebaseService } from './firebase.service';
import { 
  ExpenseItem, 
  ExpenseSummary, 
  ExpenseCategory, 
  PaymentAccount, 
  NalanginLedger, 
  BalanceAdjustmentLog,
  BudgetCapWarning, 
  CategoryBudgetSetting,
  TimeframeTotals
} from '../models/expense.model';

import { SavingsTarget } from '../models/cashflow.model';
import { AccountTransfer, DatabaseBackup } from '../models/expense.model';

@Injectable({
  providedIn: 'root'
})
export class ExpenseService {
    readonly categoryBudgets = signal<CategoryBudgetSetting[]>([
    { id: 'b_food', key: 'food', label: '🥗 Food & Groceries', limitAmount: 2500000, period: 'monthly' },
    { id: 'b_electricity', key: 'fixed', label: '⚡ Electricity & Fixed', limitAmount: 1500000, period: 'monthly' },
    { id: 'b_utility', key: 'utility', label: '💧 Water & Utilities', limitAmount: 500000, period: 'monthly' },
    { id: 'b_entertainment', key: 'entertainment', label: '🎬 Entertainment', limitAmount: 800000, period: 'monthly' },
    { id: 'b_vehicle', key: 'vehicle', label: '🚗 Vehicle & Fuel', limitAmount: 600000, period: 'monthly' }
  ]);
  private firebaseService = inject(FirebaseService);

  readonly expenses = signal<ExpenseItem[]>([]);
  readonly accounts = signal<PaymentAccount[]>([
    { id: 'acc_jago', name: 'Bank Jago (Joint)', type: 'bank', balance: 12500000, updatedAt: Date.now() },
    { id: 'acc_bca', name: 'BCA', type: 'bank', balance: 8400000, updatedAt: Date.now() },
    { id: 'acc_emergency', name: 'Dana Darurat / Emergency Funds', type: 'bank', balance: 3500000, updatedAt: Date.now() },
    { id: 'acc_gopay', name: 'GoPay', type: 'e-wallet', balance: 450000, updatedAt: Date.now() },
    { id: 'acc_cash', name: 'Cash', type: 'cash', balance: 750000, updatedAt: Date.now() }
  ]);
  readonly nalanginLedgerRealtime = signal<NalanginLedger[]>([]);

  readonly nalanginList = computed(() => {
    const fromLedger = this.nalanginLedgerRealtime();
    const fromExpenses = this.expenses()
      .filter(e => this.isDebtEntry(e))
      .map(e => {
        const settled = this.isSettledDebtEntry(e);
        const isRec = (e.subCategory as string) === 'receivable' || /\[(?:Settled\s+)?Tagihan\]/i.test(e.title);
        const personMatch = e.title.match(/\[(?:Settled\s+)?(?:Tagihan|Hutang)\]\s*([^:]+):/i);
        const person = personMatch ? personMatch[1].trim() : (e.storeName?.replace('Nalangin:', '').trim() || 'Friend');
        const notes = e.title.replace(/\[(?:Settled\s+)?(?:Tagihan|Hutang)\]\s*[^:]+:\s*/i, '');
        return {
          id: e.id,
          type: isRec ? 'receivable' : 'payable',
          person,
          amount: e.amount,
          date: e.date,
          notes: notes || e.title,
          // BUG-005: a settled fallback entry must stay visible as settled
          // instead of dropping out of the ledger view.
          status: settled ? 'settled' : 'pending',
          createdAt: e.createdAt
        } as NalanginLedger;
      });

    return [...fromLedger, ...fromExpenses].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  });
  readonly savingsTargets = signal<SavingsTarget[]>([
    { id: 'sav_1', title: 'Dana Darurat Target', targetAmount: 30642900, currentAmount: 19917885, deadlineMonths: 6, monthlyAllocation: 5107150 },
    { id: 'sav_2', title: 'Sewa Apartemen Target', targetAmount: 20400000, currentAmount: 16320000, deadlineMonths: 12, monthlyAllocation: 1700000 }
  ]);
  readonly balanceLogs = signal<BalanceAdjustmentLog[]>([]);
  readonly transfers = signal<AccountTransfer[]>([]);
  readonly loading = signal<boolean>(true);

  constructor() {
    this.listenToExpenses();
    this.listenToNalangin();
    this.listenToSavingsTargets();
    this.listenToAccounts();
    this.listenToTransfers();
    this.listenToBalanceLogs();
  }

  // BUG-005: money that is owed (or already settled back) is not spending.
  // These rows live solely in the nalangin ledger and must never enter expense
  // totals — covered sub-categories plus the bot's [Tagihan]/[Hutang] fallback
  // titles (including the [Settled …] rewrites written on settlement).
  private isDebtEntry(item: ExpenseItem): boolean {
    const sub = (item.subCategory as string) || '';
    return sub === 'receivable' || sub === 'payable' || sub === 'settled_nalangin'
      || /^\[(?:Settled\s+)?(?:Tagihan|Hutang)\]/i.test(item.title || '');
  }

  private isSettledDebtEntry(item: ExpenseItem): boolean {
    const sub = (item.subCategory as string) || '';
    // BUG-008: the UI settle toggle marks fallback rows with a reversible
    // `settledAt` field (see toggleNalanginStatus) on top of the bot's
    // title/subCategory rewrite conventions.
    const settledMarker = (item as ExpenseItem & { settledAt?: number | null }).settledAt;
    return sub === 'settled_nalangin' || /^\[Settled\s+(?:Tagihan|Hutang)\]/i.test(item.title || '') || settledMarker != null;
  }

  // Stable identity key for deduplicating expense rows on import/restore
  // (BUG-002/BUG-003) — must match ExcelService's key convention.
  private expenseRowKey(x: { date?: string; title?: string; amount?: number }): string {
    return `${x.date ?? ''}_${(x.title ?? '').toLowerCase()}_${x.amount ?? 0}`;
  }

  // BUG-012: Rupiah is an integer currency — round half-up at write time so
  // floats (e.g. unitPrice = 50000/3 = 16666.666…) can never reach Firestore.
  private roundMoney<T extends { amount?: number; unitPrice?: number }>(row: T): T {
    const out = { ...row };
    if (typeof out.amount === 'number') out.amount = Math.round(out.amount);
    if (typeof out.unitPrice === 'number') out.unitPrice = Math.round(out.unitPrice);
    return out;
  }

  // SECURITY_RUNBOOK §C: the rules are owner-scoped, so every write stamps the
  // creator's Firebase Auth uid when a session exists (see firestore.rules).
  private withOwner<T extends object>(data: T): T & { userId?: string } {
    const uid = this.firebaseService.auth?.currentUser?.uid;
    return uid ? { ...data, userId: uid } : { ...data };
  }

  private listenToNalangin(): void {
    try {
      const q = query(
        collection(this.firebaseService.db, 'nalangin_ledger'),
        orderBy('createdAt', 'desc')
      );
      onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as NalanginLedger));
          this.nalanginLedgerRealtime.set(items);
        } else {
          this.nalanginLedgerRealtime.set([]);
        }
      }, () => {
        this.nalanginLedgerRealtime.set([]);
      });
    } catch (e) {
      this.nalanginLedgerRealtime.set([]);
    }
  }

  private listenToSavingsTargets(): void {
    try {
      const q = query(collection(this.firebaseService.db, 'savings_targets'));
      onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as SavingsTarget));
          this.savingsTargets.set(items);
        }
      }, () => {});
    } catch (e) {}
  }

  // BUG-001: accounts, transfers and balance-adjustment logs are persisted in
  // Firestore collections mirroring `savings_targets`, so balances, transfers
  // and the audit trail survive a reload instead of resetting to the seeds.
  private listenToAccounts(): void {
    try {
      const q = query(collection(this.firebaseService.db, 'accounts'));
      onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as PaymentAccount));
          this.accounts.set(items);
        }
      }, () => {});
    } catch (e) {}
  }

  private listenToTransfers(): void {
    try {
      const q = query(
        collection(this.firebaseService.db, 'transfers'),
        orderBy('createdAt', 'desc')
      );
      onSnapshot(q, (snapshot) => {
        const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as AccountTransfer));
        this.transfers.set(items);
      }, () => {});
    } catch (e) {}
  }

  private listenToBalanceLogs(): void {
    try {
      const q = query(
        collection(this.firebaseService.db, 'balance_logs'),
        orderBy('createdAt', 'desc')
      );
      onSnapshot(q, (snapshot) => {
        const items = snapshot.docs.map(d => ({ id: d.id, ...d.data() } as BalanceAdjustmentLog));
        this.balanceLogs.set(items);
      }, () => {});
    } catch (e) {}
  }

  private listenToExpenses(): void {
    this.expenses.set([]);

    try {
      const q = query(
        collection(this.firebaseService.db, 'expenses'), 
        orderBy('createdAt', 'desc')
      );

      onSnapshot(q, (snapshot) => {
        if (!snapshot.empty) {
          const items: ExpenseItem[] = snapshot.docs.map(d => ({
            id: d.id,
            ...d.data()
          } as ExpenseItem));
          this.expenses.set(items);
        } else {
          this.expenses.set([]);
        }
        this.loading.set(false);
      }, () => {
        this.loading.set(false);
      });
    } catch (e) {
      this.loading.set(false);
    }
  }

  async addExpense(item: Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>): Promise<string> {
    const now = Date.now();
    const docRef = await addDoc(collection(this.firebaseService.db, 'expenses'), this.withOwner({
      ...this.roundMoney(item),
      createdAt: now,
      updatedAt: now
    }));
    return docRef.id;
  }

  async updateExpense(id: string, updates: Partial<ExpenseItem>): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'expenses', id);
    await updateDoc(docRef, {
      ...this.roundMoney(updates),
      updatedAt: Date.now()
    });
  }

  async deleteExpense(id: string): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'expenses', id);
    await deleteDoc(docRef);
  }

  async resetAllExpensesToZero(): Promise<void> {
    const currentList = this.expenses();
    this.expenses.set([]);
    const failedItems: ExpenseItem[] = [];
    for (const item of currentList) {
      try {
        const docRef = doc(this.firebaseService.db, 'expenses', item.id);
        await deleteDoc(docRef);
      } catch (e) {
        failedItems.push(item);
      }
    }
    // REL-006: surface partial-reset failures instead of silently reporting
    // success. Rows whose delete failed are restored to local state so the UI
    // cannot claim "reset to 0" while Firestore still holds them.
    if (failedItems.length > 0) {
      this.expenses.set(failedItems);
      throw new Error(`Failed to delete ${failedItems.length} of ${currentList.length} expense records. Please retry the reset.`);
    }
  }

  async adjustAccountBalance(accountId: string, newBalance: number, reason: string): Promise<void> {
    const currentAccs = this.accounts();
    const target = currentAccs.find(a => a.id === accountId);
    if (!target) return;

    // BUG-012: balances are integer Rupiah too — round half-up at write time.
    newBalance = Math.round(newBalance);
    const previousBalance = target.balance;
    const diff = newBalance - previousBalance;

    const updatedAccs = currentAccs.map(a => 
      a.id === accountId ? { ...a, balance: newBalance, updatedAt: Date.now() } : a
    );
    this.accounts.set(updatedAccs);

    const newLog: BalanceAdjustmentLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      accountId,
      accountName: target.name,
      previousBalance,
      newBalance,
      difference: diff,
      reason,
      createdAt: Date.now()
    };

    this.balanceLogs.update(logs => [newLog, ...logs]);

    // BUG-001: persist the new balances and the audit entry so they survive a
    // reload instead of silently resetting to the seed values.
    await this.persistAccounts();
    await this.persistBalanceLog(newLog);
  }

  private async persistAccounts(): Promise<void> {
    try {
      await Promise.all(this.accounts().map(a =>
        setDoc(doc(this.firebaseService.db, 'accounts', a.id), this.withOwner({ ...a }))
      ));
    } catch (e) {
      console.error('Failed to persist account balances:', e);
      // Surface the failure to the caller's inline (aria-live) error channel.
      throw e;
    }
  }

  private async persistBalanceLog(log: BalanceAdjustmentLog): Promise<void> {
    try {
      await setDoc(doc(this.firebaseService.db, 'balance_logs', log.id), this.withOwner({ ...log }));
    } catch (e) {
      console.error('Failed to persist balance adjustment log:', e);
      throw e;
    }
  }

  private async persistTransfer(transfer: AccountTransfer): Promise<void> {
    try {
      await setDoc(doc(this.firebaseService.db, 'transfers', transfer.id), this.withOwner({ ...transfer }));
    } catch (e) {
      console.error('Failed to persist account transfer:', e);
      throw e;
    }
  }

  async addNalanginItem(item: Omit<NalanginLedger, 'id' | 'createdAt'>): Promise<string> {
    const now = Date.now();
    const docRef = await addDoc(collection(this.firebaseService.db, 'nalangin_ledger'), this.withOwner({
      ...item,
      createdAt: now
    }));
    return docRef.id;
  }

  async updateNalanginItem(id: string, updates: Partial<NalanginLedger>): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'nalangin_ledger', id);
    await updateDoc(docRef, updates);
  }

  async toggleNalanginStatus(id: string): Promise<void> {
    const item = this.nalanginList().find(i => i.id === id);
    if (!item) return;
    const newStatus = item.status === 'pending' ? 'settled' : 'pending';

    // BUG-008: nalanginList merges two sources — `nalangin_ledger` documents
    // and rows derived from `expenses` documents (the bot's fallback path).
    // Toggle the collection the entry actually came from; writing
    // `nalangin_ledger/<expensesDocId>` silently no-ops for fallback rows.
    const fromLedger = this.nalanginLedgerRealtime().some(l => l.id === id);
    const fromExpenses = !fromLedger && this.expenses().some(e => e.id === id);

    try {
      if (fromExpenses) {
        const settled = newStatus === 'settled';
        // Reversible marker on the source expense row: the [Tagihan]/[Hutang]
        // title and subCategory stay intact, so toggling back restores pending.
        await this.updateExpense(id, {
          settledAt: settled ? Date.now() : null
        } as unknown as Partial<ExpenseItem>);
      } else {
        const docRef = doc(this.firebaseService.db, 'nalangin_ledger', id);
        await updateDoc(docRef, { status: newStatus, settledAt: newStatus === 'settled' ? Date.now() : null });
      }
    } catch (e) {
      // Surface write failures to the callers' inline (aria-live) error
      // channels instead of a blocking alert() dialog.
      console.error('Failed to update settlement status:', e);
      throw new Error('Failed to update settlement status. Please try again.');
    }
  }

  async deleteNalanginItem(id: string): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'nalangin_ledger', id);
    await deleteDoc(docRef);
  }

  async addSavingsTarget(target: Omit<SavingsTarget, 'id'>): Promise<string> {
    const docRef = await addDoc(collection(this.firebaseService.db, 'savings_targets'), this.withOwner({ ...target }));
    return docRef.id;
  }

  async updateSavingsTarget(id: string, updates: Partial<SavingsTarget>): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'savings_targets', id);
    await updateDoc(docRef, updates);
  }

  async deleteSavingsTarget(id: string): Promise<void> {
    const docRef = doc(this.firebaseService.db, 'savings_targets', id);
    await deleteDoc(docRef);
  }

  async transferFunds(fromAccountId: string, toAccountId: string, amount: number, notes: string): Promise<void> {
    const accs = this.accounts();
    const fromAcc = accs.find(a => a.id === fromAccountId);
    const toAcc = accs.find(a => a.id === toAccountId);

    // BUG-012: moved money is integer Rupiah as well.
    amount = Math.round(amount);
    if (!fromAcc || !toAcc || amount <= 0 || fromAcc.balance < amount) {
      // Validation failure is surfaced through the caller's inline
      // (aria-live) error channel — never a blocking alert() dialog.
      throw new Error('Invalid transfer details or insufficient balance.');
    }

    const updated = accs.map(a => {
      if (a.id === fromAccountId) return { ...a, balance: a.balance - amount, updatedAt: Date.now() };
      if (a.id === toAccountId) return { ...a, balance: a.balance + amount, updatedAt: Date.now() };
      return a;
    });

    this.accounts.set(updated);

    const newTransfer: AccountTransfer = {
      id: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      fromAccountId,
      fromAccountName: fromAcc.name,
      toAccountId,
      toAccountName: toAcc.name,
      amount,
      notes,
      createdAt: Date.now()
    };
    this.transfers.update(t => [newTransfer, ...t]);

    // BUG-001: persist the moved balances and the transfer record so neither is
    // lost on reload.
    await this.persistAccounts();
    await this.persistTransfer(newTransfer);
  }

  // BUG-001/BUG-003: one pure builder for the full backup payload (kept
  // side-effect free so round-trips are unit-testable). The nalangin section
  // stores the real ledger only — rows derived from `expenses` already travel
  // in the `expenses` section and would duplicate on restore otherwise.
  buildFullBackup(): DatabaseBackup {
    return {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      expenses: this.expenses(),
      accounts: this.accounts(),
      nalanginLedger: this.nalanginLedgerRealtime(),
      savingsTargets: this.savingsTargets(),
      transfers: this.transfers(),
      balanceLogs: this.balanceLogs()
    };
  }

  exportFullBackupJson(): void {
    const backup = this.buildFullBackup();

    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(backup, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `budget_tracker_backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  }

  // BUG-003: restore EVERY section of the backup (not just expenses). Documents
  // keep their original ids as idempotent upserts, so restoring twice never
  // duplicates anything. Schema problems throw 'Invalid backup file format: …'
  // BEFORE any write; write failures propagate untouched, so callers can tell
  // "bad file" apart from "write failed".
  async restoreFullBackupJson(backupObj: DatabaseBackup): Promise<void> {
    if (!backupObj || typeof backupObj !== 'object' || Array.isArray(backupObj)) {
      throw new Error('Invalid backup file format: expected a JSON object.');
    }
    const hasSection = [
      backupObj.expenses,
      backupObj.accounts,
      backupObj.nalanginLedger,
      backupObj.savingsTargets,
      backupObj.transfers,
      backupObj.balanceLogs
    ].some(v => Array.isArray(v));
    if (!hasSection) {
      throw new Error('Invalid backup file format: no recognizable data sections.');
    }

    const db = this.firebaseService.db;

    // BUG-012: restored rows land in Firestore as integer Rupiah too.
    for (const item of backupObj.accounts ?? []) {
      if (!item?.id) continue;
      await setDoc(doc(db, 'accounts', item.id), this.withOwner({ ...item }));
    }

    for (const item of backupObj.nalanginLedger ?? []) {
      if (!item?.id) continue;
      await setDoc(doc(db, 'nalangin_ledger', item.id), this.withOwner({ ...item }));
    }

    for (const item of backupObj.savingsTargets ?? []) {
      if (!item?.id) continue;
      await setDoc(doc(db, 'savings_targets', item.id), this.withOwner({ ...item }));
    }

    for (const item of backupObj.transfers ?? []) {
      if (!item?.id) continue;
      await setDoc(doc(db, 'transfers', item.id), this.withOwner({ ...item }));
    }

    for (const item of backupObj.balanceLogs ?? []) {
      if (!item?.id) continue;
      await setDoc(doc(db, 'balance_logs', item.id), this.withOwner({ ...item }));
    }

    // Expenses: upsert by original document id. Rows without an id (foreign or
    // malformed backups) fall back to a stable-key dedupe before insert.
    const seenKeys = new Set(this.expenses().map(e => this.expenseRowKey(e)));
    for (const item of backupObj.expenses ?? []) {
      if (!item) continue;
      if (item.id) {
        await setDoc(doc(db, 'expenses', item.id), this.withOwner(this.roundMoney({ ...item })));
        continue;
      }
      const key = this.expenseRowKey(item);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      await addDoc(collection(db, 'expenses'), this.withOwner(this.roundMoney({ ...item })));
    }
  }

  async updateCategoryBudget(id: string, newLimit: number): Promise<void> {
    const updated = this.categoryBudgets().map(b => 
      b.id === id ? { ...b, limitAmount: newLimit } : b
    );
    this.categoryBudgets.set(updated);
    try {
      const docRef = doc(this.firebaseService.db, 'budget_settings', id);
      await setDoc(docRef, { limitAmount: newLimit }, { merge: true });
    } catch (e) {
      // Surface persistence failures instead of swallowing them.
      console.error('Failed to persist budget cap:', e);
      throw e;
    }
  }

  calculateSummary(): ExpenseSummary {
    const currentList = this.expenses();
    const now = new Date();
    const todayStr = now.toISOString().split('T')[0];
    const currentYM = now.toISOString().substring(0, 7);
    const currentY = now.getFullYear().toString();

    // Start of current week (Monday)
    const startOfWeek = new Date(now);
    const day = startOfWeek.getDay() || 7;
    startOfWeek.setDate(startOfWeek.getDate() - day + 1);
    startOfWeek.setHours(0, 0, 0, 0);

    const initialBreakdown: Record<ExpenseCategory, number> = {
      food: 0,
      entertainment: 0,
      fixed: 0,
      vehicle: 0,
      utility: 0,
      other: 0
    };

    let total = 0;
    let totalItems = 0;
    let todaySpent = 0;
    let thisWeekSpent = 0;
    let thisMonthSpent = 0;
    let thisYearSpent = 0;

    const categoryBreakdown = { ...initialBreakdown };
    // BUG-004: budget caps are MONTHLY, so they must be evaluated against the
    // current-month slice of spending — never the all-time category breakdown.
    const monthCategoryBreakdown = { ...initialBreakdown };

    for (const item of currentList) {
      // BUG-005: debt/receivable rows (pending or settled) represent money that
      // is owed — not money spent — and are tracked solely in the nalangin
      // ledger. They must never move any expense total.
      if (this.isDebtEntry(item)) continue;

      // BUG-012: accumulate integer Rupiah — legacy float rows are rounded
      // half-up here so every total stays a whole number (no 0.6000000000000001
      // drift reaching the stat cards, charts or exports).
      const amt = Math.round(item.amount);
      totalItems += 1;
      total += amt;
      const itemDate = new Date(item.date);

      if (item.date === todayStr) {
        todaySpent += amt;
      }
      if (itemDate >= startOfWeek && itemDate <= now) {
        thisWeekSpent += amt;
      }
      const inCurrentMonth = !!item.date?.startsWith(currentYM);
      if (inCurrentMonth) {
        thisMonthSpent += amt;
      }
      if (item.date?.startsWith(currentY)) {
        thisYearSpent += amt;
      }

      const bucket: ExpenseCategory = categoryBreakdown[item.category] !== undefined ? item.category : 'other';
      categoryBreakdown[bucket] += amt;
      if (inCurrentMonth) {
        monthCategoryBreakdown[bucket] += amt;
      }
    }

    const timeframeTotals: TimeframeTotals = {
      todaySpent,
      thisWeekSpent,
      thisMonthSpent,
      thisYearSpent
    };

    const warnings: BudgetCapWarning[] = [];
    
    // BUG-004: evaluate configured category budgets against CURRENT-MONTH
    // spend. Comparing a monthly cap against all-time totals made warnings fire
    // earlier every month history accumulated.
    for (const budget of this.categoryBudgets()) {
      const spent = monthCategoryBreakdown[budget.key as ExpenseCategory] || 0;
      if (budget.limitAmount > 0 && spent > budget.limitAmount * 0.8) {
        const pct = Math.round((spent / budget.limitAmount) * 100);
        warnings.push({
          type: 'category_cap',
          title: `${budget.label} Near/Over Cap (${pct}%)`,
          percentage: pct,
          message: `${budget.label} spent Rp ${spent.toLocaleString('id-ID')} out of Rp ${budget.limitAmount.toLocaleString('id-ID')} monthly cap.`
        });
      }
    }

    return {
      totalAmount: total,
      totalItems,
      categoryBreakdown,
      // BUG-010 (BATCH-07): the former `monthlyBuffer` field is gone — the app
      // tracks no income, so no buffer can be derived; the old hard-coded
      // 2,135,700 was fictional "computed" data and nothing read the 0
      // replacement, so the field was removed from ExpenseSummary entirely.
      timeframeTotals,
      warnings
    };
  }
}