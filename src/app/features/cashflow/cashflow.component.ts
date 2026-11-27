import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CurrencyIdrPipe } from '../../shared/pipes/currency-idr.pipe';
import { ExpenseService } from '../../core/services/expense.service';

@Component({
  selector: 'app-cashflow',
  standalone: true,
  imports: [CommonModule, CurrencyIdrPipe],
  template: `
    <div class="space-y-8">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-3xl font-extrabold text-slate-900 dark:text-white">Monthly Cash Flow</h1>
          <p class="text-xs text-slate-500 mt-1">Example income allocation vs actual logged expenses & monthly savings allocation (income is not tracked in-app)</p>
        </div>

        <!-- Dynamic Month & Year Selector -->
        <div class="flex items-center gap-2 bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs font-bold">
          <span>📅 Period:</span>
          <select [value]="selectedMonth()" (change)="selectedMonth.set($any($event.target).value)" aria-label="Select month" class="bg-transparent outline-none px-2 py-1.5 min-h-[24px] rounded-lg">
            <option value="01">Jan</option>
            <option value="02">Feb</option>
            <option value="03">Mar</option>
            <option value="04">Apr</option>
            <option value="05">May</option>
            <option value="06">Jun</option>
            <option value="07">Jul</option>
            <option value="08">Aug</option>
            <option value="09">Sep</option>
            <option value="10">Oct</option>
            <option value="11">Nov</option>
            <option value="12">Dec</option>
          </select>
          <select [value]="selectedYear()" (change)="selectedYear.set($any($event.target).value)" aria-label="Select year" class="bg-transparent outline-none px-2 py-1.5 min-h-[24px] rounded-lg">
            <option value="2025">2025</option>
            <option value="2026">2026</option>
            <option value="2027">2027</option>
            <option value="2028">2028</option>
          </select>
        </div>
      </div>

      <!-- Cashflow Card Matrix -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
        <!-- Income Panel -->
        <!-- BUG-010: these income figures are fixed examples, not user data —
             label them honestly instead of presenting them as computed finance
             figures. The app has no income tracking feature. -->
        <div class="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 class="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span class="w-3 h-3 rounded-full bg-emerald-500"></span> Total Monthly Income (example)
            </h2>
            <span class="text-xl font-bold text-emerald-700">{{ exampleIncome | currencyIdr }}</span>
          </div>

          <p class="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2" role="note">
            ⚠️ Example figures — the app does not track income. The salaries below are fixed demo values, not your data.
          </p>

          <div class="space-y-3 text-sm">
            <div class="flex justify-between py-2 border-b border-slate-50 dark:border-slate-800">
              <span class="text-slate-600 dark:text-slate-400">Husband Salary (Suami) — example</span>
              <span class="font-semibold">{{ 8000000 | currencyIdr }}</span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-slate-600 dark:text-slate-400">Wife Salary (Istri) — example</span>
              <span class="font-semibold">{{ 7750000 | currencyIdr }}</span>
            </div>
          </div>
        </div>

        <!-- Expenses & Savings Panel -->
        <div class="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
          <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <h2 class="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span class="w-3 h-3 rounded-full bg-rose-500"></span> Total Logged Expenses
            </h2>
            <span class="text-xl font-bold text-rose-700">{{ monthlyTotalSpent() | currencyIdr }}</span>
          </div>

          <div class="space-y-3 text-sm">
            <div class="flex justify-between py-2 border-b border-slate-50 dark:border-slate-800">
              <span class="text-slate-600 dark:text-slate-400">Fixed Expenses</span>
              <span class="font-semibold text-rose-700">{{ fixedExpensesSpent() | currencyIdr }}</span>
            </div>
            <div class="flex justify-between py-2 border-b border-slate-50 dark:border-slate-800">
              <span class="text-slate-600 dark:text-slate-400">Variable / Daily Needs</span>
              <span class="font-semibold text-amber-700">{{ variableExpensesSpent() | currencyIdr }}</span>
            </div>
            <div class="flex justify-between py-2">
              <span class="text-slate-600 dark:text-slate-400">Fixed Monthly Saving Allocation</span>
              <span class="font-semibold text-sky-700">{{ totalSavingsAllocation() | currencyIdr }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Net Monthly Buffer Banner -->
      <!-- BUG-010: the surplus derives from the EXAMPLE income above — say so. -->
      <div class="p-6 rounded-3xl bg-emerald-900 text-white flex items-center justify-between shadow-xl">
        <div>
          <span class="text-xs font-bold uppercase tracking-wider text-emerald-400">Net Monthly Surplus (example income)</span>
          <h3 class="text-3xl font-extrabold mt-1">{{ netSurplus() | currencyIdr }}</h3>
          <p class="text-xs text-slate-300 mt-1">Example buffer for {{ selectedMonth() }}/{{ selectedYear() }}: example income minus real logged expenses & savings allocations</p>
        </div>
        <div class="p-4 rounded-2xl bg-emerald-800/80 text-2xl">
          🛡️
        </div>
      </div>
    </div>
  `
})
export class CashflowComponent {
  expenseService = inject(ExpenseService);

  selectedMonth = signal<string>(new Date().toISOString().split('-')[1]);
  selectedYear = signal<string>(new Date().getFullYear().toString());

  // BUG-010: fixed EXAMPLE income (8,000,000 + 7,750,000). The app tracks no
  // user-entered income, so this constant is labelled as an example everywhere
  // it is shown — it must never read as computed finance data.
  exampleIncome = 15750000;

  filteredExpenses = computed(() => {
    const ym = `${this.selectedYear()}-${this.selectedMonth()}`;
    return this.expenseService.expenses().filter(e => e.date?.startsWith(ym));
  });

  monthlyTotalSpent = computed(() => 
    this.filteredExpenses().reduce((sum, e) => sum + e.amount, 0)
  );

  fixedExpensesSpent = computed(() => 
    this.filteredExpenses().filter(e => e.category === 'fixed').reduce((sum, e) => sum + e.amount, 0)
  );

  variableExpensesSpent = computed(() => 
    this.filteredExpenses().filter(e => e.category !== 'fixed').reduce((sum, e) => sum + e.amount, 0)
  );

  totalSavingsAllocation = computed(() => 
    this.expenseService.savingsTargets().reduce((sum, t) => sum + (t.monthlyAllocation || 0), 0)
  );

  netSurplus = computed(() =>
    this.exampleIncome - this.monthlyTotalSpent() - this.totalSavingsAllocation()
  );
}