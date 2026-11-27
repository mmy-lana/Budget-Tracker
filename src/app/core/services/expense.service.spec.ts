/**
 * BATCH-02 data-integrity vectors (BUG-001, BUG-003, BUG-005) and BATCH-03
 * money-math vectors (BUG-004, BUG-007, BUG-008) on the BATCH-01 test harness
 * (ng test / vitest).
 *
 * Firestore transport is mocked at the module boundary: these tests prove the
 * service's persistence, restore and totals logic — the live reload/import
 * checks are documented in SECURITY_RUNBOOK.md §E (they need the deployed app).
 */
vi.mock('firebase/firestore', () => {
  let seq = 0;
  return {
    collection: vi.fn((_db: any, name: string) => ({ kind: 'collection', name })),
    doc: vi.fn((...args: any[]) => {
      const segments = args.filter(a => typeof a === 'string');
      return {
        kind: 'doc',
        id: segments.length > 0 ? segments[segments.length - 1] : `auto_${++seq}`,
        path: segments.join('/') || `auto/${++seq}`
      };
    }),
    query: vi.fn((...args: any[]) => ({ kind: 'query', parts: args })),
    orderBy: vi.fn(() => ({ kind: 'orderBy' })),
    onSnapshot: vi.fn(() => () => {}),
    setDoc: vi.fn(async (..._args: any[]) => {}),
    addDoc: vi.fn(async (..._args: any[]) => ({ id: `gen_${++seq}` })),
    updateDoc: vi.fn(async (..._args: any[]) => {}),
    deleteDoc: vi.fn(async (..._args: any[]) => {})
  };
});

import { TestBed } from '@angular/core/testing';
import * as fs from 'firebase/firestore';
import { ExpenseService } from './expense.service';
import { FirebaseService } from './firebase.service';
import { ExpenseItem, DatabaseBackup, CategoryBudgetSetting } from '../models/expense.model';

const firebaseStub = { db: {}, auth: { currentUser: { uid: 'user-1' } } };

function makeService(): ExpenseService {
  TestBed.configureTestingModule({
    providers: [
      ExpenseService,
      { provide: FirebaseService, useValue: firebaseStub }
    ]
  });
  return TestBed.inject(ExpenseService);
}

function setDocMock(): any {
  return fs.setDoc as any;
}

function addDocMock(): any {
  return fs.addDoc as any;
}

function updateDocMock(): any {
  return fs.updateDoc as any;
}

function onSnapshotMock(): any {
  return fs.onSnapshot as any;
}

/** Invoke the registered snapshot listener for one collection (simulates a reload). */
function emitSnapshot(collectionName: string, rows: Array<{ id: string; data: any }>): void {
  const call = onSnapshotMock().mock.calls.find((c: any[]) => c[0]?.parts?.[0]?.name === collectionName);
  if (!call) throw new Error(`no listener registered for ${collectionName}`);
  const next = call[1] as (snap: any) => void;
  next({
    empty: rows.length === 0,
    docs: rows.map(r => ({ id: r.id, data: () => r.data }))
  });
}

const today = new Date().toISOString().split('T')[0];

function expense(overrides: Partial<ExpenseItem>): ExpenseItem {
  return {
    id: 'e1',
    title: 'Groceries',
    amount: 100000,
    quantity: 1,
    unitPrice: 100000,
    category: 'food',
    subCategory: 'ingredients',
    date: today,
    createdBy: 'me',
    paymentMethod: 'cash',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

/** The 50k fallback debt row the bot writes into `expenses` (BUG-005 vector). */
function debtRow(overrides: Partial<ExpenseItem>): ExpenseItem {
  return expense({
    id: 'd1',
    title: '[Tagihan] Ilyas: Pecel ayam',
    amount: 50000,
    quantity: 1,
    unitPrice: 50000,
    category: 'other',
    subCategory: 'receivable',
    createdBy: 'telegram_1',
    createdAt: 2,
    updatedAt: 2,
    ...overrides
  });
}

beforeEach(() => {
  (fs.setDoc as any).mockClear();
  (fs.addDoc as any).mockClear();
  (fs.onSnapshot as any).mockClear();
  (fs.updateDoc as any).mockClear();
});

describe('BUG-005 — debt rows never move expense totals', () => {
  it('a 50k pending debt leaves every total unchanged', () => {
    const svc = makeService();

    svc.expenses.set([expense({})]);
    const before = svc.calculateSummary();

    svc.expenses.set([expense({}), debtRow({})]);
    const after = svc.calculateSummary();

    expect(after.totalAmount).toBe(before.totalAmount);
    expect(after.totalAmount).toBe(100000);
    expect(after.totalItems).toBe(1);
    expect(after.timeframeTotals.todaySpent).toBe(100000);
    expect(after.timeframeTotals.thisMonthSpent).toBe(100000);
    expect(after.categoryBreakdown.other).toBe(0);
  });

  it('a settled debt row stays out of totals after settlement', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({}),
      debtRow({ id: 'd2', title: '[Settled Tagihan] Ilyas: Pecel ayam', subCategory: 'settled_nalangin' })
    ]);

    const summary = svc.calculateSummary();
    expect(summary.totalAmount).toBe(100000);
    expect(summary.totalItems).toBe(1);
    expect(summary.timeframeTotals.todaySpent).toBe(100000);
  });

  it('covers payable, [Hutang] and settled_nalangin markers alike', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({}),
      debtRow({ id: 'a', subCategory: 'payable', title: '[Hutang] Budi: Pizza' }),
      debtRow({ id: 'b', title: '[Settled Hutang] Budi: Pizza', subCategory: 'settled_nalangin' }),
      debtRow({ id: 'c', title: '[Tagihan] Ilyas: Pecel ayam', subCategory: undefined })
    ]);

    const summary = svc.calculateSummary();
    expect(summary.totalAmount).toBe(100000);
    expect(summary.totalItems).toBe(1);
  });

  it('keeps settled fallback debts visible in the ledger as settled', () => {
    const svc = makeService();
    svc.expenses.set([
      debtRow({}),
      debtRow({ id: 'd2', title: '[Settled Tagihan] Ilyas: Pecel ayam', subCategory: 'settled_nalangin' })
    ]);

    const list = svc.nalanginList();
    expect(list).toHaveLength(2);
    expect(list.find(i => i.id === 'd2')!.status).toBe('settled');
    expect(list.find(i => i.id === 'd2')!.type).toBe('receivable');
    expect(list.find(i => i.id === 'd1')!.status).toBe('pending');
  });
});

describe('BUG-001 — accounts, transfers and balance logs persist', () => {
  it('persists balance adjustments together with their audit entry', async () => {
    const svc = makeService();
    await svc.adjustAccountBalance('acc_gopay', 9999999, 'Bank interest');

    const calls = setDocMock().mock.calls;
    const paths = calls.map((c: any[]) => c[0].path);
    expect(paths).toContain('accounts/acc_gopay');
    expect(paths.filter((p: string) => p.startsWith('balance_logs/'))).toHaveLength(1);

    const logCall = calls.find((c: any[]) => c[0].path.startsWith('balance_logs/'));
    const logData = logCall[1];
    expect(logData.previousBalance).toBe(450000);
    expect(logData.newBalance).toBe(9999999);
    expect(logData.difference).toBe(9999999 - 450000);
    expect(logData.reason).toBe('Bank interest');
    expect(logData.userId).toBe('user-1');
    expect(svc.balanceLogs()).toHaveLength(1);
  });

  it('persists transfers and both moved balances', async () => {
    const svc = makeService();
    await svc.transferFunds('acc_jago', 'acc_gopay', 1000000, 'Top-up');

    const calls = setDocMock().mock.calls;
    const paths = calls.map((c: any[]) => c[0].path);
    expect(paths).toContain('accounts/acc_jago');
    expect(paths).toContain('accounts/acc_gopay');
    expect(paths.filter((p: string) => p.startsWith('transfers/'))).toHaveLength(1);

    expect(svc.accounts().find(a => a.id === 'acc_jago')!.balance).toBe(11500000);
    expect(svc.accounts().find(a => a.id === 'acc_gopay')!.balance).toBe(1450000);

    const trCall = calls.find((c: any[]) => c[0].path.startsWith('transfers/'));
    expect(trCall[1].amount).toBe(1000000);
    expect(trCall[1].notes).toBe('Top-up');
  });

  it('rehydrates accounts, transfers and balance logs from Firestore (reload)', () => {
    const svc = makeService();

    emitSnapshot('accounts', [{ id: 'acc_jago', data: { id: 'acc_jago', name: 'Bank Jago (Joint)', type: 'bank', balance: 11500000, updatedAt: 5 } }]);
    emitSnapshot('transfers', [{ id: 'tr_1', data: { amount: 1000000, fromAccountId: 'acc_jago', toAccountId: 'acc_gopay' } }]);
    emitSnapshot('balance_logs', [{ id: 'log_1', data: { accountId: 'acc_gopay', difference: 9549999, reason: 'Bank interest' } }]);

    expect(svc.accounts().find(a => a.id === 'acc_jago')!.balance).toBe(11500000);
    expect(svc.transfers()).toHaveLength(1);
    expect(svc.transfers()[0].amount).toBe(1000000);
    expect(svc.balanceLogs()).toHaveLength(1);
    expect(svc.balanceLogs()[0].reason).toBe('Bank interest');
  });

  it('keeps the seed accounts while the accounts collection is still empty', () => {
    const svc = makeService();
    emitSnapshot('accounts', []);
    expect(svc.accounts()).toHaveLength(5);
    expect(svc.accounts().find(a => a.id === 'acc_jago')!.balance).toBe(12500000);
  });
});

describe('BUG-003 — JSON backup restores every section, exactly once', () => {
  function seedState(svc: ExpenseService): void {
    svc.expenses.set([
      expense({}),
      debtRow({})
    ]);
    svc.nalanginLedgerRealtime.set([
      { id: 'nal_1', type: 'payable', person: 'Budi', amount: 20000, date: today, notes: 'Pizza', status: 'pending', createdAt: 3 }
    ]);
    svc.savingsTargets.set([
      { id: 'sav_1', title: 'Dana Darurat Target', targetAmount: 30642900, currentAmount: 19917885, deadlineMonths: 6, monthlyAllocation: 5107150 }
    ]);
    svc.transfers.set([
      { id: 'tr_1', fromAccountId: 'acc_jago', fromAccountName: 'Bank Jago (Joint)', toAccountId: 'acc_gopay', toAccountName: 'GoPay', amount: 1000000, notes: 'Top-up', createdAt: 4 }
    ]);
    svc.balanceLogs.set([
      { id: 'log_1', accountId: 'acc_gopay', accountName: 'GoPay', previousBalance: 450000, newBalance: 1450000, difference: 1000000, reason: 'Bank interest', createdAt: 5 }
    ]);
  }

  it('exports balanceLogs and keeps derived debt rows out of the ledger section', () => {
    const svc = makeService();
    seedState(svc);

    const backup = svc.buildFullBackup();
    expect(backup.balanceLogs).toHaveLength(1);
    expect(backup.transfers).toHaveLength(1);
    expect(backup.accounts).toHaveLength(5);
    expect(backup.expenses).toHaveLength(2);
    // Only the raw ledger travels under nalanginLedger — the derived d1 row is
    // already carried by the expenses section and would duplicate on restore.
    expect(backup.nalanginLedger.map(n => n.id)).toEqual(['nal_1']);
  });

  it('round-trips every section idempotently (restore twice adds nothing)', async () => {
    const svc = makeService();
    seedState(svc);
    const backup: DatabaseBackup = svc.buildFullBackup();

    setDocMock().mockClear();
    await svc.restoreFullBackupJson(backup);
    const afterFirst = new Set<string>(setDocMock().mock.calls.map((c: any[]) => c[0].path));
    const firstCount = setDocMock().mock.calls.length;

    await svc.restoreFullBackupJson(backup);
    const afterSecond = new Set<string>(setDocMock().mock.calls.map((c: any[]) => c[0].path));

    // every section restored under its original id …
    expect(afterFirst.has('accounts/acc_jago')).toBe(true);
    expect(afterFirst.has('transfers/tr_1')).toBe(true);
    expect(afterFirst.has('balance_logs/log_1')).toBe(true);
    expect(afterFirst.has('nalangin_ledger/nal_1')).toBe(true);
    expect(afterFirst.has('savings_targets/sav_1')).toBe(true);
    expect(afterFirst.has('expenses/e1')).toBe(true);
    expect(afterFirst.has('expenses/d1')).toBe(true);
    // … and the second restore created no new documents.
    expect(afterSecond.size).toBe(afterFirst.size);
    expect(setDocMock().mock.calls.length).toBe(firstCount * 2);

    // round-trip preserves the payload, owner stamp included
    const transferCall = setDocMock().mock.calls.find((c: any[]) => c[0].path === 'transfers/tr_1');
    expect(transferCall[1].amount).toBe(1000000);
    expect(transferCall[1].notes).toBe('Top-up');
    expect(transferCall[1].userId).toBe('user-1');
    const logCall = setDocMock().mock.calls.find((c: any[]) => c[0].path === 'balance_logs/log_1');
    expect(logCall[1].reason).toBe('Bank interest');
  });

  it('rejects non-backup payloads with a schema error before any write', async () => {
    const svc = makeService();
    setDocMock().mockClear();

    await expect(svc.restoreFullBackupJson({} as DatabaseBackup)).rejects.toThrow(/Invalid backup file format/);
    await expect(svc.restoreFullBackupJson(null as any)).rejects.toThrow(/Invalid backup file format/);
    await expect(svc.restoreFullBackupJson({ hello: 'world' } as any)).rejects.toThrow(/Invalid backup file format/);
    expect(setDocMock().mock.calls).toHaveLength(0);
    expect(addDocMock().mock.calls).toHaveLength(0);
  });

  it('surfaces write failures distinctly from schema errors', async () => {
    const svc = makeService();
    seedState(svc);
    const backup = svc.buildFullBackup();

    setDocMock().mockClear();
    setDocMock().mockRejectedValueOnce(new Error('permission denied'));

    let caught: any = null;
    try {
      await svc.restoreFullBackupJson(backup);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeTruthy();
    expect(caught.message).toContain('permission denied');
    expect(caught.message.startsWith('Invalid backup file format')).toBe(false);
  });

  it('deduplicates id-less legacy rows by stable key on restore', async () => {
    const svc = makeService();
    svc.expenses.set([expense({ id: 'e1' })]);

    const legacyBackup = {
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      expenses: [
        // same date_title_amount as e1 → duplicate, must be skipped
        { date: today, title: 'Groceries', amount: 100000, quantity: 1, unitPrice: 100000, category: 'food', createdBy: 'legacy', paymentMethod: 'cash' },
        // genuinely new row → inserted
        { date: today, title: 'Coffee', amount: 25000, quantity: 1, unitPrice: 25000, category: 'food', createdBy: 'legacy', paymentMethod: 'cash' }
      ]
    } as any;

    addDocMock().mockClear();
    await svc.restoreFullBackupJson(legacyBackup);
    expect(addDocMock().mock.calls).toHaveLength(1);
    expect(addDocMock().mock.calls[0][1].title).toBe('Coffee');
  });
});

describe('BUG-004 — budget caps evaluate current-month spend, not all-time', () => {
  const now = new Date();
  const monthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 10)).toISOString().split('T')[0];
  const prevMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString().split('T')[0];
  const prev2MonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 15)).toISOString().split('T')[0];

  function withFoodCap(svc: ExpenseService, limit: number): void {
    const caps: CategoryBudgetSetting[] = [
      { id: 'b_food', key: 'food', label: '🥗 Food & Groceries', limitAmount: limit, period: 'monthly' }
    ];
    svc.categoryBudgets.set(caps);
  }

  it('audit vector: 400 (Jan) + 400 (Feb) + 100 (current) under a 1000 cap is 10% — no alarm', () => {
    const svc = makeService();
    withFoodCap(svc, 1000);
    svc.expenses.set([
      expense({ id: 'a', amount: 400, date: prev2MonthDate }),
      expense({ id: 'b', amount: 400, date: prevMonthDate }),
      expense({ id: 'c', amount: 100, date: monthDate })
    ]);

    const summary = svc.calculateSummary();
    // all-time food spend is 900 (90% of the cap) — that must NOT drive a
    // monthly cap. Current-month spend is 100 (10%), below the 80% threshold.
    expect(summary.totalAmount).toBe(900);
    expect(summary.warnings).toHaveLength(0);
  });

  it('a warning that fires reflects the current-month share of the cap', () => {
    const svc = makeService();
    withFoodCap(svc, 1000);
    svc.expenses.set([
      expense({ id: 'a', amount: 400, date: prev2MonthDate }),
      expense({ id: 'b', amount: 400, date: prevMonthDate }),
      expense({ id: 'c', amount: 950, date: monthDate })
    ]);

    const warnings = svc.calculateSummary().warnings;
    expect(warnings).toHaveLength(1);
    expect(warnings[0].type).toBe('category_cap');
    // 950/1000 for the month — not the 1750/1000 all-time figure
    expect(warnings[0].percentage).toBe(95);
    expect(warnings[0].message).toContain('950');
  });

  it('old-month spend alone never trips the current monthly cap', () => {
    const svc = makeService();
    withFoodCap(svc, 1000);
    svc.expenses.set([
      expense({ id: 'a', amount: 500, date: prevMonthDate }),
      expense({ id: 'b', amount: 450, date: prev2MonthDate })
    ]);

    const summary = svc.calculateSummary();
    expect(summary.totalAmount).toBe(950);
    expect(summary.timeframeTotals.thisMonthSpent).toBe(0);
    expect(summary.warnings).toHaveLength(0);
  });

  it('per-category caps each see their own month slice', () => {
    const svc = makeService();
    svc.categoryBudgets.set([
      { id: 'b_food', key: 'food', label: '🥗 Food & Groceries', limitAmount: 1000, period: 'monthly' },
      { id: 'b_vehicle', key: 'vehicle', label: '🚗 Vehicle & Fuel', limitAmount: 1000, period: 'monthly' }
    ]);
    svc.expenses.set([
      expense({ id: 'a', category: 'food', amount: 900, date: monthDate }),
      expense({ id: 'b', category: 'vehicle', amount: 950, date: monthDate }),
      expense({ id: 'c', category: 'food', amount: 900, date: prevMonthDate })
    ]);

    const warnings = svc.calculateSummary().warnings;
    expect(warnings).toHaveLength(2);
    expect(warnings.find(w => w.title.includes('Food'))!.percentage).toBe(90);
    expect(warnings.find(w => w.title.includes('Vehicle'))!.percentage).toBe(95);
  });
});

describe('BUG-007 — category taxonomy feeds the right budget caps', () => {
  it("'utility' spend reaches the 💧 Water & Utilities cap (the old 'bills' never could)", () => {
    const svc = makeService();
    svc.categoryBudgets.set([
      { id: 'b_utility', key: 'utility', label: '💧 Water & Utilities', limitAmount: 500000, period: 'monthly' }
    ]);
    svc.expenses.set([expense({ id: 'u1', category: 'utility', amount: 480000 })]);

    const summary = svc.calculateSummary();
    expect(summary.categoryBreakdown.utility).toBe(480000);
    expect(summary.warnings).toHaveLength(1);
    expect(summary.warnings[0].percentage).toBe(96);
  });

  it('entertainment is a first-class bucket with its own cap', () => {
    const svc = makeService();
    svc.categoryBudgets.set([
      { id: 'b_entertainment', key: 'entertainment', label: '🎬 Entertainment', limitAmount: 800000, period: 'monthly' }
    ]);
    svc.expenses.set([expense({ id: 'x1', category: 'entertainment', amount: 700000 })]);

    const summary = svc.calculateSummary();
    expect(summary.categoryBreakdown.entertainment).toBe(700000);
    expect(summary.warnings).toHaveLength(1);
  });

  it('legacy dead keys from rows saved by the old editor land in the union buckets', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({ id: 'l1', category: 'daily' as any, amount: 100 }),
      expense({ id: 'l2', category: 'bills' as any, amount: 200 }),
      expense({ id: 'l3', category: 'food', amount: 400 })
    ]);

    const summary = svc.calculateSummary();
    expect(summary.categoryBreakdown.food).toBe(400);
    expect(summary.categoryBreakdown.other).toBe(300);
    expect(summary.totalAmount).toBe(700);
  });
});

describe('BUG-008 — settle toggle dispatches by source collection', () => {
  it('toggles a nalangin_ledger entry through the ledger collection', async () => {
    const svc = makeService();
    svc.nalanginLedgerRealtime.set([
      { id: 'nal_1', type: 'payable', person: 'Budi', amount: 20000, date: today, notes: 'Pizza', status: 'pending', createdAt: 3 }
    ]);

    await svc.toggleNalanginStatus('nal_1');

    const calls = updateDocMock().mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0].path).toBe('nalangin_ledger/nal_1');
    expect(calls[0][1].status).toBe('settled');
    expect(calls[0][1].settledAt).toBeGreaterThan(0);
  });

  it('toggles an expense-derived fallback entry through the expenses collection', async () => {
    const svc = makeService();
    svc.expenses.set([debtRow({})]);

    await svc.toggleNalanginStatus('d1');

    const calls = updateDocMock().mock.calls;
    expect(calls).toHaveLength(1);
    // BUG-008: never nalangin_ledger/<expensesDocId> — that silently no-ops.
    expect(calls[0][0].path).toBe('expenses/d1');
    expect(calls[0][1].settledAt).toBeGreaterThan(0);
  });

  it('the settled marker round-trips and toggling back restores pending', async () => {
    const svc = makeService();
    // simulate the Firestore round-trip after settling d1
    svc.expenses.set([{ ...debtRow({}), settledAt: 123 } as ExpenseItem]);

    const settled = svc.nalanginList().find(i => i.id === 'd1')!;
    expect(settled.status).toBe('settled');
    // the type survives settlement (no title/subCategory rewrite)
    expect(settled.type).toBe('receivable');

    await svc.toggleNalanginStatus('d1');
    expect(updateDocMock().mock.calls[0][1].settledAt).toBeNull();

    svc.expenses.set([{ ...debtRow({}), settledAt: null } as ExpenseItem]);
    expect(svc.nalanginList().find(i => i.id === 'd1')!.status).toBe('pending');
  });

  it('a settled fallback entry still never moves expense totals (BUG-005 kept green)', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({}),
      { ...debtRow({}), settledAt: 123 } as ExpenseItem
    ]);

    const summary = svc.calculateSummary();
    expect(summary.totalAmount).toBe(100000);
    expect(summary.totalItems).toBe(1);
  });
});

describe('BUG-009 — weekly math on Sundays (audit §6 vectors)', () => {
  // Audit §6 BUG-009: "on Sunday 2026-11-01, both a Sunday item and that
  // week's Monday item fail the table's This Week filter, while
  // calculateSummary's formula correctly includes the Sunday item". The
  // window must be Mon 2026-10-26 .. Sun 2026-11-01 — never next week.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 1, 12, 0, 0)); // Sunday 2026-11-01, noon local
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calculateSummary's This Week includes the Sunday item and the week's Monday", () => {
    const svc = makeService();
    svc.expenses.set([
      expense({ id: 'sun', date: '2026-11-01', amount: 100000 }),
      expense({ id: 'mon', date: '2026-10-26', amount: 50000 }),
      expense({ id: 'last', date: '2026-10-25', amount: 70000 })
    ]);

    const s = svc.calculateSummary();
    // Sunday item is included (the audit's true vector) …
    expect(s.timeframeTotals.thisWeekSpent).toBe(150000);
    // … so is that week's Monday; last week's Sunday stays out of the window.
    expect(s.timeframeTotals.todaySpent).toBe(100000);
    expect(s.timeframeTotals.thisMonthSpent).toBe(100000);
    expect(s.timeframeTotals.thisYearSpent).toBe(220000);
    expect(s.totalAmount).toBe(220000);
  });
});

describe('BUG-012 — integer-Rupiah at write and in totals', () => {
  it('addExpense stores whole-Rupiah amount/unitPrice (round half-up)', async () => {
    const svc = makeService();
    addDocMock().mockClear();
    await svc.addExpense({
      title: 'Rice', amount: 50000 / 3, quantity: 3, unitPrice: 50000 / 3,
      category: 'food', subCategory: 'ingredients', date: today,
      createdBy: 'me', paymentMethod: 'cash'
    });

    const written = addDocMock().mock.calls[0][1];
    // 50000/3 = 16666.666… can never reach Firestore.
    expect(written.amount).toBe(16667);
    expect(written.unitPrice).toBe(16667);
    expect(Number.isInteger(written.amount)).toBe(true);
    expect(Number.isInteger(written.unitPrice)).toBe(true);
  });

  it('updateExpense rounds fractional money fields at write', async () => {
    const svc = makeService();
    updateDocMock().mockClear();
    await svc.updateExpense('e1', { amount: 100.5, unitPrice: 33.333 });

    const written = updateDocMock().mock.calls[0][1];
    expect(written.amount).toBe(101);
    expect(written.unitPrice).toBe(33);
  });

  it('calculateSummary totals stay integers even for legacy float rows', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({ id: 'a', amount: 0.1 }),
      expense({ id: 'b', amount: 0.2 }),
      expense({ id: 'c', amount: 0.3 })
    ]);

    const s = svc.calculateSummary();
    // 0.1 + 0.2 + 0.3 = 0.6000000000000001 without rounding — every output
    // must be a whole Rupiah instead.
    expect(Number.isInteger(s.totalAmount)).toBe(true);
    expect(s.totalAmount).toBe(0);
    expect(Number.isInteger(s.timeframeTotals.todaySpent)).toBe(true);
    expect(Number.isInteger(s.categoryBreakdown.food)).toBe(true);
  });

  it('fractional legacy rows round half-up into the totals', () => {
    const svc = makeService();
    svc.expenses.set([
      expense({ id: 'a', amount: 50000 / 3 }),
      expense({ id: 'b', amount: 50000 / 3 }),
      expense({ id: 'c', amount: 50000 / 3 })
    ]);

    const s = svc.calculateSummary();
    expect(s.totalAmount).toBe(50001); // 3 × 16667
    expect(Number.isInteger(s.totalAmount)).toBe(true);
    expect(Number.isInteger(s.categoryBreakdown.food)).toBe(true);
  });

  it('monthlyBuffer is gone entirely — no fictional constant (BUG-010)', () => {
    const svc = makeService();
    svc.expenses.set([expense({})]);
    // The app tracks no income, so no buffer can be derived. Rather than report
    // an invented figure (the old hard-coded 2,135,700) or a dead 0, the field
    // was removed from ExpenseSummary (BATCH-07) — assert it no longer exists.
    expect('monthlyBuffer' in svc.calculateSummary()).toBe(false);
  });
});

describe('BATCH-04 residuals — no alert() dialogs, persistence failures surface', () => {
  let alertSpy: any;

  beforeEach(() => {
    alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => {});
    (fs.deleteDoc as any).mockClear();
  });

  afterEach(() => {
    alertSpy.mockRestore();
  });

  it('transferFunds rejects on unknown accounts instead of alert()-ing', async () => {
    const svc = makeService();
    await expect(svc.transferFunds('acc_jago', 'acc_missing', 1000, 'x'))
      .rejects.toThrow(/Invalid transfer details/);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(svc.accounts().find(a => a.id === 'acc_jago')!.balance).toBe(12500000);
  });

  it('transferFunds rejects on insufficient balance instead of alert()-ing', async () => {
    const svc = makeService();
    await expect(svc.transferFunds('acc_gopay', 'acc_jago', 999999999, 'x'))
      .rejects.toThrow(/Invalid transfer details/);
    expect(alertSpy).not.toHaveBeenCalled();
    expect(svc.accounts().find(a => a.id === 'acc_gopay')!.balance).toBe(450000);
  });

  it('toggleNalanginStatus rethrows write failures for the inline error channel', async () => {
    const svc = makeService();
    svc.nalanginLedgerRealtime.set([
      { id: 'nal_1', type: 'payable', person: 'Budi', amount: 20000, date: today, notes: 'Pizza', status: 'pending', createdAt: 3 }
    ]);
    updateDocMock().mockRejectedValueOnce(new Error('permission denied'));

    await expect(svc.toggleNalanginStatus('nal_1')).rejects.toThrow(/Failed to update settlement status/);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it('adjustAccountBalance surfaces persistence failures (no swallowed catch)', async () => {
    const svc = makeService();
    setDocMock().mockRejectedValueOnce(new Error('permission denied'));
    await expect(svc.adjustAccountBalance('acc_gopay', 9999999, 'Bank interest'))
      .rejects.toThrow(/permission denied/);
  });

  it('updateCategoryBudget surfaces persistence failures', async () => {
    const svc = makeService();
    setDocMock().mockRejectedValueOnce(new Error('permission denied'));
    await expect(svc.updateCategoryBudget('b_food', 1000)).rejects.toThrow(/permission denied/);
  });

  it('resetAllExpensesToZero reports partial delete failures', async () => {
    const svc = makeService();
    svc.expenses.set([expense({ id: 'a' }), expense({ id: 'b' })]);
    (fs.deleteDoc as any).mockRejectedValueOnce(new Error('permission denied'));

    await expect(svc.resetAllExpensesToZero()).rejects.toThrow(/Failed to delete 1 of 2/);
    expect((fs.deleteDoc as any).mock.calls).toHaveLength(2);
  });

  it('resetAllExpensesToZero stays quiet when every delete succeeds', async () => {
    const svc = makeService();
    svc.expenses.set([expense({ id: 'a' })]);
    await expect(svc.resetAllExpensesToZero()).resolves.toBeUndefined();
    expect(svc.expenses()).toHaveLength(0);
  });
});
