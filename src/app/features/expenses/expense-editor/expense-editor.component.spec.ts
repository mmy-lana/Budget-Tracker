/**
 * BATCH-05 BUG-011 (input validation with visible messages) and BUG-012
 * (integer-Rupiah rounding at write) vectors for the expense editor.
 */
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { ExpenseEditorComponent } from './expense-editor.component';

describe('BUG-011/BUG-012 — expense editor validation & integer-Rupiah writes', () => {
  let fixture: ComponentFixture<ExpenseEditorComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExpenseEditorComponent]
    }).compileComponents();
    fixture = TestBed.createComponent(ExpenseEditorComponent);
    fixture.detectChanges();
  });

  function comp(): ExpenseEditorComponent {
    return fixture.componentInstance;
  }

  it('rejects an empty title with a visible inline message and emits nothing', () => {
    let emitted: any = 'NOT_CALLED';
    comp().saveItem.subscribe(v => (emitted = v));
    comp().title.set('   ');
    comp().amount.set(50000);

    comp().onSave();

    expect(emitted).toBe('NOT_CALLED');
    expect(comp().validationError()).toContain('item title');
    // the message is rendered in the inline aria-live error block
    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Please enter an item title');
  });

  it('rejects negative and zero amounts with a visible inline message', () => {
    let count = 0;
    comp().saveItem.subscribe(() => count++);
    comp().title.set('Groceries');

    comp().amount.set(-5000);
    comp().onSave();
    expect(count).toBe(0);
    expect(comp().validationError()).toContain('greater than Rp 0');

    comp().amount.set(0);
    comp().onSave();
    expect(count).toBe(0);

    fixture.detectChanges();
    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Amount must be greater than Rp 0');
  });

  it('valid saves emit whole-Rupiah rows (unitPrice rounds half-up at write)', () => {
    let emitted: any = null;
    comp().saveItem.subscribe(v => (emitted = v));
    comp().title.set('Rice');
    comp().amount.set(50000);
    comp().quantity.set(3);

    comp().onSave();

    // 50000 / 3 = 16666.666… — the old code emitted the raw float.
    expect(emitted.unitPrice).toBe(16667);
    expect(emitted.amount).toBe(50000);
    expect(Number.isInteger(emitted.unitPrice)).toBe(true);
    expect(Number.isInteger(emitted.amount)).toBe(true);
    expect(comp().validationError()).toBe('');
  });

  it('rounds a fractional amount to whole Rupiah before emitting', () => {
    let emitted: any = null;
    comp().saveItem.subscribe(v => (emitted = v));
    comp().title.set('Coffee');
    comp().amount.set(25000.5);

    comp().onSave();

    expect(emitted.amount).toBe(25001);
    expect(Number.isInteger(emitted.amount)).toBe(true);
  });
});
