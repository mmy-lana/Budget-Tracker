import { Component, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BadgeComponent } from '../../shared/ui/atoms/badge/badge.component';

// DOC-002: this page must describe only what the webhook really does — text
// command logging with 2-step confirmation. There is no AI/OCR receipt-image
// processing (photos without a caption are ignored by the webhook), and the
// status badge is wired to the webhook's real health endpoint (GET answers
// {"status":"active"}) instead of a hard-coded "Active" label.
@Component({
  selector: 'app-telegram-sync',
  standalone: true,
  imports: [CommonModule, BadgeComponent],
  template: `
    <div class="max-w-3xl mx-auto space-y-8">
      <div>
        <h1 class="text-3xl font-bold text-slate-900 dark:text-white">Telegram Bot Automation</h1>
        <p class="text-xs text-slate-500 mt-1">Text-command logging with 2-step confirmation before anything is saved</p>
      </div>

      <div class="p-8 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        <div class="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <span class="text-2xl">🤖</span>
            <div>
              <h2 class="text-base font-bold">Webhook Status</h2>
              <p class="text-xs text-slate-500">Checked live against the webhook health endpoint</p>
            </div>
          </div>
          <app-badge [variant]="badgeVariant()" [showDot]="true">{{ statusLabel() }}</app-badge>
        </div>

        <div class="space-y-4">
          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 font-mono text-xs space-y-2">
            <span class="text-slate-500 uppercase font-semibold text-[10px]">Sample Bot Text Command</span>
            <p class="text-emerald-700 dark:text-emerald-400 font-bold">"Pecel ayam 2 total 50rb"</p>
            <p class="text-slate-500">Amounts: 50rb / 50k / 50.5k → 50,500 · explicit negative amounts are rejected.</p>
          </div>

          <div class="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 font-mono text-xs space-y-2">
            <span class="text-slate-500 uppercase font-semibold text-[10px]">Receipt Photos</span>
            <p class="text-slate-700 dark:text-slate-300">Not supported — there is no OCR/image recognition. Photos without a caption are ignored; send a text command instead.</p>
          </div>
        </div>
      </div>
    </div>
  `
})
export class TelegramSyncComponent implements OnInit, OnDestroy {
  /** DOC-002: real webhook health ('checking' until the GET answers). */
  readonly webhookStatus = signal<'checking' | 'active' | 'offline'>('checking');

  private readonly abort = new AbortController();

  ngOnInit(): void {
    fetch('/api/telegram-webhook', { signal: this.abort.signal })
      .then(res => (res.ok ? res.json() : null))
      .then((body: { status?: string } | null) => {
        this.webhookStatus.set(body?.status === 'active' ? 'active' : 'offline');
      })
      .catch(() => {
        if (!this.abort.signal.aborted) {
          this.webhookStatus.set('offline');
        }
      });
  }

  ngOnDestroy(): void {
    this.abort.abort();
  }

  statusLabel(): string {
    switch (this.webhookStatus()) {
      case 'active':
        return 'Active';
      case 'offline':
        return 'Unreachable';
      default:
        return 'Checking…';
    }
  }

  badgeVariant(): 'emerald' | 'warning' | 'neutral' {
    switch (this.webhookStatus()) {
      case 'active':
        return 'emerald';
      case 'offline':
        return 'neutral';
      default:
        return 'warning';
    }
  }
}
