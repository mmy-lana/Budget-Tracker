/**
 * BATCH-05 BUG-009 vectors (audit §6): on Sunday 2026-11-01 both the Sunday
 * item and that week's Monday item must pass the table's "This Week" filter —
 * the old `now.getDay()` math (without `|| 7`, mutating `now`) slid the window
 * to 2026-11-02..08 and dropped both rows.
 */
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { DataTableComponent } from './data-table.component';
import { ExpenseItem } from '../../../../core/models/expense.model';

function expense(overrides: Partial<ExpenseItem>): ExpenseItem {
  return {
    id: 'e1',
    title: 'Groceries',
    amount: 100000,
    quantity: 1,
    unitPrice: 100000,
    category: 'food',
    subCategory: 'ingredients',
    date: '2026-11-01',
    createdBy: 'me',
    paymentMethod: 'cash',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

describe('BUG-009 — data-table "This Week" filter on Sundays (audit §6 vectors)', () => {
  let fixture: ComponentFixture<DataTableComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DataTableComponent]
    }).compileComponents();
    // Sunday 2026-11-01, noon local (the audit's demo date).
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 1, 12, 0, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createWith(rows: ExpenseItem[]): DataTableComponent {
    fixture = TestBed.createComponent(DataTableComponent);
    const comp = fixture.componentInstance;
    fixture.componentRef.setInput('expenses', rows);
    fixture.detectChanges();
    return comp;
  }

  it('includes the Sunday item and the week\'s Monday (both failed before)', () => {
    const comp = createWith([
      expense({ id: 'sun', date: '2026-11-01', amount: 100000 }),
      expense({ id: 'mon', date: '2026-10-26', amount: 50000 })
    ]);
    comp.activeTimeframe.set('week');

    const ids = comp.filteredExpenses().map(e => e.id).sort();
    expect(ids).toEqual(['mon', 'sun']);
  });

  it('the weekly window is Mon 2026-10-26 .. Sun 2026-11-01 — nothing outside', () => {
    const comp = createWith([
      expense({ id: 'sun', date: '2026-11-01', amount: 100000 }),
      expense({ id: 'mon', date: '2026-10-26', amount: 50000 }),
      expense({ id: 'prev', date: '2026-10-25', amount: 70000 }),
      expense({ id: 'next', date: '2026-11-02', amount: 80000 })
    ]);
    comp.activeTimeframe.set('week');

    const ids = comp.filteredExpenses().map(e => e.id).sort();
    expect(ids).toEqual(['mon', 'sun']);
  });

  it('agrees with ExpenseService.calculateSummary on the same Sunday', () => {
    // The audit's complaint was the table disagreeing with the stat card; the
    // shared formula (getDay() || 7 on a clone) now keeps them in step.
    const comp = createWith([
      expense({ id: 'sun', date: '2026-11-01', amount: 100000 }),
      expense({ id: 'mon', date: '2026-10-26', amount: 50000 })
    ]);
    comp.activeTimeframe.set('week');
    const tableIds = comp.filteredExpenses().map(e => e.id).sort();

    // Mirror calculateSummary's window math verbatim.
    const now = new Date();
    const startOfWeek = new Date(now);
    const day = startOfWeek.getDay() || 7;
    startOfWeek.setDate(startOfWeek.getDate() - day + 1);
    startOfWeek.setHours(0, 0, 0, 0);
    const summaryIds = comp.expenses()
      .filter(e => new Date(e.date) >= startOfWeek && new Date(e.date) <= now)
      .map(e => e.id)
      .sort();

    expect(tableIds).toEqual(summaryIds);
  });
});
