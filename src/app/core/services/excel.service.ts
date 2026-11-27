import { Injectable } from '@angular/core';
import * as XLSX from '@e965/xlsx';
import { ExpenseItem, ExpenseCategory } from '../models/expense.model';

@Injectable({
  providedIn: 'root'
})
export class ExcelService {

  downloadExcelTemplate(): void {
    const templateData = [
      {
        Date: '2026-07-30 14:30',
        Title: 'Sample Groceries Purchase',
        Category: 'food',
        SubCategory: 'ingredients',
        Quantity: 2,
        UnitPrice: 25000,
        TotalAmount: 50000,
        PaymentMethod: 'qris',
        StoreName: 'Supermarket Jaya'
      }
    ];

    const worksheet = XLSX.utils.json_to_sheet(templateData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Expense_Template');
    XLSX.writeFile(workbook, 'budget_tracker_template.xlsx');
  }

  // BUG-005: debt/receivable rows (pending or settled) are tracked solely in the
  // nalangin ledger — same convention as ExpenseService.isDebtEntry. They must
  // never contribute to exported expense totals.
  private isDebtRow(exp: { subCategory?: string; title?: string }): boolean {
    const sub = exp.subCategory || '';
    return sub === 'receivable' || sub === 'payable' || sub === 'settled_nalangin'
      || /^\[(?:Settled\s+)?(?:Tagihan|Hutang)\]/i.test(exp.title || '');
  }

  exportExpensesToExcel(expenses: ExpenseItem[], filename: string = 'expenses-report.xlsx'): void {
    // 1. Group Summary By Month & Calculate Remaining Buffer (BUG-005: debts
    // never move the monthly "TotalSpent" figures)
    const monthlyGroups = new Map<string, number>();
    for (const exp of expenses) {
      if (this.isDebtRow(exp)) continue;
      const ym = exp.date?.substring(0, 7) || 'Unknown';
      monthlyGroups.set(ym, (monthlyGroups.get(ym) || 0) + exp.amount);
    }

    // BUG-010: the app tracks no income data — the 15,750,000 figure is a
    // fixed EXAMPLE (8,000,000 + 7,750,000), not user-entered income. It is
    // labelled as such in the workbook so the export can never be mistaken
    // for real income/buffer accounting.
    const exampleIncome = 15750000;
    const summaryRows = Array.from(monthlyGroups.entries()).map(([month, spent]) => {
      // BUG-012: exported money is integer Rupiah (round half-up).
      const spentRupiah = Math.round(spent);
      const exampleBuffer = exampleIncome - spentRupiah;
      return {
        Month: month,
        TotalIncomeExample: exampleIncome,
        TotalSpent: spentRupiah,
        MoneyLeftBufferExample: exampleBuffer,
        Status: exampleBuffer >= 0 ? 'Example Surplus (income not tracked)' : 'Example Deficit (income not tracked)',
        Note: 'Income is a fixed example figure (Rp 15.750.000), not user-entered data; the buffer is illustrative.'
      };
    });

    // 2. All Expenses Log Sheet
    const breakdownRows = expenses.map(e => ({
      Month: e.date?.substring(0, 7) || '',
      Date: e.date,
      Title: e.title,
      Category: e.category.toUpperCase(),
      SubCategory: e.subCategory || e.category,
      Quantity: e.quantity,
      // BUG-012: exported money is integer Rupiah (round half-up).
      UnitPrice: typeof e.unitPrice === 'number' ? Math.round(e.unitPrice) : e.unitPrice,
      TotalAmount: Math.round(e.amount),
      PaymentMethod: e.paymentMethod,
      StoreName: e.storeName || '-',
      CreatedBy: e.createdBy
    }));

    const workbook = XLSX.utils.book_new();

    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(workbook, summarySheet, 'Monthly Summary & Buffer');

    const breakdownSheet = XLSX.utils.json_to_sheet(breakdownRows);
    XLSX.utils.book_append_sheet(workbook, breakdownSheet, 'Expenses Breakdown');

    XLSX.writeFile(workbook, filename);
  }

  // BUG-007: imported category cells are normalized onto the model
  // ExpenseCategory union. The old fallback 'daily' (and the editor's legacy
  // 'bills') are not union members — they map to 'other'/'utility' so every
  // imported row lands in a real budget-cap bucket. Export writes
  // `category.toUpperCase()`, so normalizing an exported value must round-trip
  // back to the exact same union member.
  normalizeCategory(raw: string): ExpenseCategory {
    const value = String(raw ?? '').toLowerCase().trim();
    if (value === 'bills') return 'utility';
    if (value === 'daily') return 'other';
    const valid: ExpenseCategory[] = ['food', 'entertainment', 'fixed', 'vehicle', 'utility', 'other'];
    return valid.includes(value as ExpenseCategory) ? (value as ExpenseCategory) : 'other';
  }

  async importExpensesFromExcel(file: File): Promise<Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>[]> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = (e: any) => {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          const firstSheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[firstSheetName];
          const rawRows: any[] = XLSX.utils.sheet_to_json(worksheet);

          const parsedItems: Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>[] = rawRows.map(row => ({
            date: row.Date || row.date || new Date().toISOString().split('T')[0],
            title: row.Title || row.title || row.Item || 'Imported Expense',
            // BUG-007: was `(… || 'daily')` — a category outside the model union.
            category: this.normalizeCategory(row.Category || row.category || 'other'),
            quantity: Number(row.Quantity || row.qty || 1),
            unitPrice: Number(row.UnitPrice || row.price || row.Amount || 0),
            amount: Number(row.TotalAmount || row.amount || 0),
            paymentMethod: (row.PaymentMethod || 'qris').toLowerCase(),
            createdBy: 'excel_import'
          }));

          resolve(parsedItems);
        } catch (err) {
          reject(err);
        }
      };

      reader.onerror = (error) => reject(error);
      reader.readAsArrayBuffer(file);
    });
  }

  // BUG-002: stable identity key of an expense row (date + lowercased title +
  // amount). Import treats rows sharing this key as the same record — the same
  // convention ExpenseService uses when deduplicating restore payloads.
  private expenseRowKey(exp: { date?: string; title?: string; amount?: number }): string {
    return `${exp.date ?? ''}_${(exp.title ?? '').toLowerCase()}_${exp.amount ?? 0}`;
  }

  /**
   * BUG-002: returns ONLY the imported rows that are not already persisted
   * (upsert keyed by date_title_amount), deduplicated within the file itself.
   * Importing the same sheet twice therefore yields an empty list the second
   * time, so re-importing can no longer duplicate the existing dataset.
   */
  findNewExpenseRows(
    existingExpenses: ExpenseItem[], 
    importedExpenses: Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>[]
  ): Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>[] {
    const seen = new Set(existingExpenses.map(exp => this.expenseRowKey(exp)));
    const newRows: Omit<ExpenseItem, 'id' | 'createdAt' | 'updatedAt'>[] = [];

    for (const imp of importedExpenses) {
      const key = this.expenseRowKey(imp);
      if (seen.has(key)) continue;
      seen.add(key);
      newRows.push(imp);
    }

    return newRows;
  }
}