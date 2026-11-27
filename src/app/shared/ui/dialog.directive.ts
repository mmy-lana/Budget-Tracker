import { Directive, ElementRef, inject, output, OnInit, OnDestroy } from '@angular/core';

/**
 * UI-001: dialog behavior for modal panels.
 *
 * Apply to the modal panel element. It gets `role="dialog"` + `aria-modal="true"`,
 * closes on Escape (via `dialogClosed`), traps Tab focus inside the panel while it
 * is open and restores focus to the trigger element when the panel is destroyed.
 */
@Directive({
  selector: '[appDialog]',
  host: {
    'role': 'dialog',
    'aria-modal': 'true',
    'tabindex': '-1',
    '(keydown)': 'onKeydown($event)',
  },
})
export class DialogDirective implements OnInit, OnDestroy {
  /** Emitted when the user presses Escape inside the dialog. */
  dialogClosed = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private previouslyFocused: HTMLElement | null = null;

  ngOnInit(): void {
    this.previouslyFocused = (document.activeElement as HTMLElement) ?? null;
    queueMicrotask(() => {
      const first = this.focusable()[0] ?? this.host.nativeElement;
      first.focus();
    });
  }

  ngOnDestroy(): void {
    this.previouslyFocused?.focus?.();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.dialogClosed.emit();
      return;
    }
    if (event.key !== 'Tab') return;

    const items = this.focusable();
    if (items.length === 0) {
      event.preventDefault();
      this.host.nativeElement.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;

    if (event.shiftKey && (active === first || active === this.host.nativeElement)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  private focusable(): HTMLElement[] {
    const selector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>(selector));
  }
}
