import { Component, input, output, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ExpenseItem, ExpenseCategory } from '../../../core/models/expense.model';
import { InputComponent } from '../../../shared/ui/atoms/input/input.component';
import { ButtonComponent } from '../../../shared/ui/atoms/button/button.component';
import { FileUploaderComponent } from '../../../shared/ui/molecules/file-uploader/file-uploader.component';
import { DialogDirective } from '../../../shared/ui/dialog.directive';

@Component({
  selector: 'app-expense-editor',
  standalone: true,
  imports: [CommonModule, InputComponent, ButtonComponent, FileUploaderComponent, DialogDirective],
  template: `
    <div class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div appDialog (dialogClosed)="closeModal.emit()" aria-labelledby="expense-editor-title"
        class="bg-white dark:bg-slate-900 w-full max-w-lg rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-5">
        <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
          <h2 id="expense-editor-title" class="text-xl font-bold text-slate-900 dark:text-white">
            {{ editingItem() ? 'Edit Expense' : 'Add New Expense' }}
          </h2>
          <button type="button" (click)="closeModal.emit()" aria-label="Close dialog"
            class="w-8 h-8 min-w-[24px] min-h-[24px] flex items-center justify-center rounded-full text-slate-500 hover:text-slate-700 hover:bg-slate-100">✕</button>
        </div>

        @if (errorMessage() || validationError()) {
          <p role="alert" aria-live="assertive" class="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
            {{ errorMessage() || validationError() }}
          </p>
        }

        <div class="space-y-4">
          <app-input label="Item Title" [value]="title()" (valueChange)="title.set($event)" placeholder="e.g. Avocado 500g"></app-input>

          <div class="grid grid-cols-2 gap-4">
            <app-input label="Amount (Rp)" type="number" [value]="amount()" (valueChange)="onAmountChange($event)"></app-input>
            <app-input label="Quantity" type="number" [value]="quantity()" (valueChange)="quantity.set(+$event)"></app-input>
          </div>

          <div class="flex flex-col gap-1.5">
            <label for="expense-editor-category" class="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">Category</label>
            <select 
              id="expense-editor-category"
              [value]="category()"
              (change)="category.set($any($event.target).value)"
              class="w-full py-2.5 px-3.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-medium outline-none focus:ring-2 focus:ring-emerald-500">
              <!-- BUG-007: option values are exactly the model ExpenseCategory
                   union so every choice lands in a real budget-cap bucket
                   ("Utility Bills"→utility, "Daily Needs"→other). -->
              <option value="food">Food & Groceries</option>
              <option value="entertainment">Entertainment</option>
              <option value="fixed">Fixed Expense</option>
              <option value="vehicle">Vehicle & Transport</option>
              <option value="utility">Utility Bills</option>
              <option value="other">Daily Needs & Other</option>
            </select>
          </div>

          <app-input label="Date" type="date" [value]="date()" (valueChange)="date.set($event)"></app-input>

          <app-file-uploader (imageUploaded)="receiptUrl.set($event)"></app-file-uploader>
        </div>

        <div class="flex justify-end gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
          <app-button variant="ghost" (btnClick)="closeModal.emit()">Cancel</app-button>
          <app-button variant="primary" (btnClick)="onSave()">Save Record</app-button>
        </div>
      </div>
    </div>
  `
})
export class ExpenseEditorComponent implements OnInit {
  editingItem = input<ExpenseItem | null>(null);
  errorMessage = input<string>('');
  closeModal = output<void>();
  saveItem = output<any>();

  title = signal<string>('');
  amount = signal<number>(0);
  quantity = signal<number>(1);
  category = signal<ExpenseCategory>('food');
  date = signal<string>(new Date().toISOString().split('T')[0]);
  receiptUrl = signal<string>('');
  // BUG-011: local, visible validation message (merged with the parent's
  // write-failure errorMessage() in the inline aria-live error block).
  validationError = signal<string>('');

  ngOnInit(): void {
    if (this.editingItem()) {
      const item = this.editingItem()!;
      this.title.set(item.title);
      this.amount.set(item.amount);
      this.quantity.set(item.quantity);
      this.category.set(this.normalizeCategory(item.category));
      this.date.set(item.date);
      if (item.receiptImageUrl) this.receiptUrl.set(item.receiptImageUrl);
    }
  }

  // BUG-007: rows saved with the old editor values ('daily', 'bills') or other
  // legacy strings are mapped onto the model ExpenseCategory union, so editing
  // one can never re-introduce a dead key that budget caps cannot see.
  private normalizeCategory(value: string): ExpenseCategory {
    if (value === 'bills') return 'utility';
    if (value === 'daily') return 'other';
    const valid: ExpenseCategory[] = ['food', 'entertainment', 'fixed', 'vehicle', 'utility', 'other'];
    return valid.includes(value as ExpenseCategory) ? (value as ExpenseCategory) : 'other';
  }

  onAmountChange(val: string): void {
    this.amount.set(parseFloat(val) || 0);
  }

  onSave(): void {
    // BUG-011: validate before emitting — an empty title or a non-positive
    // amount must never reach the ledger. Failures show in the inline
    // aria-live error block (visible message), not silently.
    const title = this.title().trim();
    if (!title) {
      this.validationError.set('Please enter an item title before saving.');
      return;
    }
    // BUG-012: Rupiah is an integer currency — round half-up at write time
    // (unitPrice = amount / quantity must not store 16666.666…).
    const amount = Math.round(this.amount());
    if (!Number.isFinite(amount) || amount <= 0) {
      this.validationError.set('Amount must be greater than Rp 0.');
      return;
    }
    const quantity = this.quantity() || 1;
    this.validationError.set('');
    this.saveItem.emit({
      title,
      amount,
      quantity,
      unitPrice: Math.round(amount / quantity),
      category: this.category(),
      date: this.date(),
      paymentMethod: 'qris',
      createdBy: 'web_user',
      receiptImageUrl: this.receiptUrl()
    });
  }
}