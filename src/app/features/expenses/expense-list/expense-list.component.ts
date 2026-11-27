import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ExpenseService } from '../../../core/services/expense.service';
import { ExcelService } from '../../../core/services/excel.service';
import { DataTableComponent } from '../../../shared/ui/organisms/data-table/data-table.component';
import { ButtonComponent } from '../../../shared/ui/atoms/button/button.component';
import { ExpenseEditorComponent } from '../expense-editor/expense-editor.component';

@Component({
  selector: 'app-expense-list',
  standalone: true,
  imports: [CommonModule, DataTableComponent, ButtonComponent, ExpenseEditorComponent],
  template: `
    <div class="space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 class="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">Expense Records</h1>
          <p class="text-xs text-slate-500 mt-1">Full transaction log with receipt attachments</p>
        </div>

        <div class="flex gap-3">
          <app-button variant="outline" (btnClick)="exportExcel()">
            📥 Export Excel
          </app-button>
          <app-button variant="primary" (btnClick)="openCreateModal()">
            + New Record
          </app-button>
        </div>
      </div>

      <!-- REL-005: inline failure state for background write actions (aria-live) -->
      @if (actionError()) {
        <p role="alert" aria-live="assertive" class="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {{ actionError() }}
        </p>
      }

      <app-data-table
        [expenses]="expenseService.expenses()"
        (editItem)="openEditModal($event)"
        (deleteItem)="onDelete($event)">
      </app-data-table>

      @if (isModalOpen()) {
        <app-expense-editor
          [editingItem]="activeEditItem()"
          [errorMessage]="editorError()"
          (closeModal)="closeModal()"
          (saveItem)="onSave($event)">
        </app-expense-editor>
      }
    </div>
  `
})
export class ExpenseListComponent {
  expenseService = inject(ExpenseService);
  excelService = inject(ExcelService);

  isModalOpen = signal<boolean>(false);
  activeEditItem = signal<any>(null);

  // REL-005: inline failure states (aria-live) instead of stuck modals.
  editorError = signal<string>('');
  actionError = signal<string>('');

  openCreateModal(): void {
    this.activeEditItem.set(null);
    this.editorError.set('');
    this.isModalOpen.set(true);
  }

  openEditModal(item: any): void {
    this.activeEditItem.set(item);
    this.editorError.set('');
    this.isModalOpen.set(true);
  }

  closeModal(): void {
    this.isModalOpen.set(false);
    this.editorError.set('');
  }

  async onSave(data: any): Promise<void> {
    // REL-005: keep the modal open and report honestly when the write fails.
    try {
      if (this.activeEditItem()) {
        await this.expenseService.updateExpense(this.activeEditItem().id, data);
      } else {
        await this.expenseService.addExpense(data);
      }
      this.closeModal();
    } catch (err: any) {
      this.editorError.set(`Could not save the expense: ${err?.message || 'unknown error'}`);
    }
  }

  async onDelete(id: string): Promise<void> {
    if (confirm('Delete this record?')) {
      try {
        await this.expenseService.deleteExpense(id);
        this.actionError.set('');
      } catch (err: any) {
        this.actionError.set(`Could not delete the record: ${err?.message || 'unknown error'}`);
      }
    }
  }

  exportExcel(): void {
    this.excelService.exportExpensesToExcel(this.expenseService.expenses());
  }
}