import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogDirective } from './dialog.directive';

@Component({
  standalone: true,
  imports: [DialogDirective],
  template: `
    <button id="trigger">Open dialog</button>
    <div id="panel" appDialog (dialogClosed)="closeCount = closeCount + 1">
      <h2 id="dlg-title">Dialog title</h2>
      <input id="first" />
      <button id="last">Save</button>
    </div>
  `,
})
class HostComponent {
  closeCount = 0;
}

/** Flush queued microtasks/macrotasks so the initial-focus task has run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve));
}

describe('DialogDirective', () => {
  async function createHost(): Promise<{
    fixture: ReturnType<typeof TestBed.createComponent<HostComponent>>;
    host: HostComponent;
    panel: HTMLElement;
  }> {
    const fixture = TestBed.createComponent(HostComponent);
    const host = fixture.componentInstance;
    fixture.detectChanges();
    await flush();
    const panel = fixture.nativeElement.querySelector('#panel') as HTMLElement;
    return { fixture, host, panel };
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [HostComponent],
    }).compileComponents();
  });

  it('exposes dialog semantics (role + aria-modal)', async () => {
    const { panel } = await createHost();
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
  });

  it('emits dialogClosed when Escape is pressed inside the dialog', async () => {
    const { host, panel } = await createHost();
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.closeCount).toBe(1);
  });

  it('moves focus into the dialog when it opens', async () => {
    const { panel } = await createHost();
    const first = panel.querySelector('#first') as HTMLElement;
    expect(document.activeElement).toBe(first);
  });

  it('traps Tab inside the dialog (wraps last -> first)', async () => {
    const { panel } = await createHost();
    const first = panel.querySelector('#first') as HTMLElement;
    const last = panel.querySelector('#last') as HTMLElement;

    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(first);
  });

  it('traps Shift+Tab inside the dialog (wraps first -> last)', async () => {
    const { panel } = await createHost();
    const first = panel.querySelector('#first') as HTMLElement;
    const last = panel.querySelector('#last') as HTMLElement;

    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true })
    );
    expect(document.activeElement).toBe(last);
  });

  it('restores focus to the previously focused element on close', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();

    const { fixture, panel } = await createHost();
    expect(document.activeElement).not.toBe(trigger);

    fixture.destroy();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
