/**
 * BATCH-02 import-duplication vectors (BUG-002) and BATCH-03 category-taxonomy
 * vectors (BUG-007) on the BATCH-01 harness.
 * The BUG-002 acceptance criterion: importing the same sheet twice must leave
 * the document count stable — only genuinely new rows may be persisted.
 */
import * as XLSX from '@e965/xlsx';
import { ExcelService } from './excel.service';
import { ExpenseItem, ExpenseCategory } from '../models/expense.model';

// BUG-010/BUG-012 export vectors inspect the produced workbook without
// triggering a browser download — only writeFile is stubbed, the rest of the
// module stays real.
vi.mock('@e965/xlsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@e965/xlsx')>();
  return { ...actual, writeFile: vi.fn() };
});

type NewRow = Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>;

describe('ExcelService.findNewExpenseRows (BUG-002)', () => {
  const service = new ExcelService();

  const existing: ExpenseItem[] = [
    { id: 'e1', date: '2026-01-05', title: 'Groceries', amount: 100000, quantity: 1, unitPrice: 100000, category: 'food', createdBy: 'me', paymentMethod: 'cash', createdAt: 1, updatedAt: 1 },
    { id: 'e2', date: '2026-01-06', title: 'Fuel', amount: 50000, quantity: 1, unitPrice: 50000, category: 'vehicle', createdBy: 'me', paymentMethod: 'cash', createdAt: 1, updatedAt: 1 }
  ];

  const sheet: NewRow[] = [
    // one row that is already persisted …
    { date: '2026-01-06', title: 'Fuel', amount: 50000, quantity: 1, unitPrice: 50000, category: 'vehicle', createdBy: 'excel_import', paymentMethod: 'qris' },
    // … and one genuinely new row
    { date: '2026-01-07', title: 'Coffee', amount: 25000, quantity: 1, unitPrice: 25000, category: 'food', createdBy: 'excel_import', paymentMethod: 'qris' }
  ];

  it('returns only rows that are not already persisted', () => {
    const rows = service.findNewExpenseRows(existing, sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('Coffee');
  });

  it('keeps the document count stable when the same sheet is imported twice', () => {
    const first = service.findNewExpenseRows(existing, sheet);
    expect(first).toHaveLength(1);

    // second import sees the previously imported row as already persisted
    const afterFirst = [...existing, ...(first.map((r, i) => ({ ...r, id: `n${i}` })) as ExpenseItem[])];
    const second = service.findNewExpenseRows(afterFirst, sheet);
    expect(second).toHaveLength(0);
  });

  it('deduplicates identical rows within one file', () => {
    const rows = service.findNewExpenseRows([], [sheet[1], { ...sheet[1] }]);
    expect(rows).toHaveLength(1);
  });

  it('matches rows case-insensitively on title', () => {
    const rows = service.findNewExpenseRows(existing, [{ ...sheet[0], title: 'FUEL' }]);
    expect(rows).toHaveLength(0);
  });

  it('treats different amounts on the same day as distinct rows', () => {
    const rows = service.findNewExpenseRows(existing, [{ ...sheet[0], amount: 75000 }]);
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(75000);
  });
});

describe('ExcelService.normalizeCategory (BUG-007)', () => {
  const service = new ExcelService();
  const union: ExpenseCategory[] = ['food', 'entertainment', 'fixed', 'vehicle', 'utility', 'other'];

  it('round-trips every exported category back to the same union member', () => {
    // export writes Category.toUpperCase(); the import normalization must land
    // on the exact same ExpenseCategory key for all six members.
    for (const c of union) {
      expect(service.normalizeCategory(c.toUpperCase())).toBe(c);
      expect(service.normalizeCategory(c)).toBe(c);
    }
  });

  it('maps the old editor dead keys onto union members', () => {
    expect(service.normalizeCategory('daily')).toBe('other');
    expect(service.normalizeCategory('DAILY')).toBe('other');
    expect(service.normalizeCategory('bills')).toBe('utility');
    expect(service.normalizeCategory('Bills')).toBe('utility');
  });

  it('falls back to other for missing or unknown values', () => {
    expect(service.normalizeCategory('')).toBe('other');
    expect(service.normalizeCategory(undefined as any)).toBe('other');
    expect(service.normalizeCategory('nonsense')).toBe('other');
    expect(service.normalizeCategory('food ')).toBe('food');
  });

  it('a real imported sheet always carries union categories', async () => {
    const rows = [
      { Date: '2026-01-05', Title: 'A', Category: 'FOOD', Quantity: 1, UnitPrice: 1000, TotalAmount: 1000, PaymentMethod: 'qris' },
      { Date: '2026-01-06', Title: 'B', Category: 'daily', Quantity: 1, UnitPrice: 2000, TotalAmount: 2000, PaymentMethod: 'qris' },
      { Date: '2026-01-07', Title: 'C', Category: 'bills', Quantity: 1, UnitPrice: 3000, TotalAmount: 3000, PaymentMethod: 'qris' },
      { Date: '2026-01-08', Title: 'D', Quantity: 1, UnitPrice: 4000, TotalAmount: 4000, PaymentMethod: 'qris' }
    ];
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1');
    const buffer = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
    const file = new File([buffer], 'categories.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });

    const items = await service.importExpensesFromExcel(file);
    expect(items.map(i => i.category)).toEqual(['food', 'other', 'utility', 'other']);
    for (const item of items) {
      expect(union).toContain(item.category);
    }
  });
});

describe('BUG-010/BUG-012 — exported figures are labelled and integral', () => {
  const service = new ExcelService();
  const row = (overrides: Partial<ExpenseItem>): ExpenseItem => ({
    id: 'e1', date: '2026-01-05', title: 'Groceries', amount: 100000,
    quantity: 1, unitPrice: 100000, category: 'food', createdBy: 'me',
    paymentMethod: 'cash', createdAt: 1, updatedAt: 1, ...overrides
  });

  function exportedSheets(expenses: ExpenseItem[]): { summary: any[]; breakdown: any[] } {
    (XLSX.writeFile as any).mockClear();
    service.exportExpensesToExcel(expenses);
    const workbook = (XLSX.writeFile as any).mock.calls[0][0];
    return {
      summary: XLSX.utils.sheet_to_json(workbook.Sheets['Monthly Summary & Buffer']) as any[],
      breakdown: XLSX.utils.sheet_to_json(workbook.Sheets['Expenses Breakdown']) as any[]
    };
  }

  it('labels the income/buffer columns as example data (income is not tracked)', () => {
    const { summary } = exportedSheets([row({})]);
    expect(summary).toHaveLength(1);
    const s = summary[0];

    // The old TotalIncome/MoneyLeftBuffer columns presented a fixed constant
    // as computed finance data — the export must now say it is an example.
    expect(s.TotalIncome).toBeUndefined();
    expect(s.MoneyLeftBuffer).toBeUndefined();
    expect(s.TotalIncomeExample).toBe(15750000);
    expect(s.MoneyLeftBufferExample).toBe(15750000 - 100000);
    expect(String(s.Status)).toContain('Example');
    expect(String(s.Status)).toContain('income not tracked');
    expect(String(s.Note)).toContain('not user-entered data');
  });

  it('exports integer-Rupiah money cells (BUG-012)', () => {
    const { summary, breakdown } = exportedSheets([
      row({ amount: 50000 / 3, unitPrice: 50000 / 3, quantity: 3 })
    ]);

    expect(summary[0].TotalSpent).toBe(16667);
    expect(Number.isInteger(summary[0].TotalSpent)).toBe(true);
    expect(Number.isInteger(summary[0].TotalIncomeExample)).toBe(true);
    expect(Number.isInteger(summary[0].MoneyLeftBufferExample)).toBe(true);
    expect(breakdown[0].UnitPrice).toBe(16667);
    expect(breakdown[0].TotalAmount).toBe(16667);
    expect(Number.isInteger(breakdown[0].UnitPrice)).toBe(true);
    expect(Number.isInteger(breakdown[0].TotalAmount)).toBe(true);
  });

  it('debt rows still never reach the monthly TotalSpent (BUG-005 kept green)', () => {
    const { summary } = exportedSheets([
      row({}),
      row({ id: 'd1', title: '[Tagihan] Ilyas: Pecel ayam', amount: 50000, subCategory: 'receivable' })
    ]);
    expect(summary[0].TotalSpent).toBe(100000);
  });
});
