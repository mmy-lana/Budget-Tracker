import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { InputComponent } from '../../../shared/ui/atoms/input/input.component';
import { ButtonComponent } from '../../../shared/ui/atoms/button/button.component';

@Component({
  selector: 'app-mfa',
  standalone: true,
  imports: [CommonModule, InputComponent, ButtonComponent],
  template: `
    <div class="min-h-[80vh] flex items-center justify-center">
      <div class="w-full max-w-md p-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center">
        <div class="w-12 h-12 rounded-2xl bg-emerald-600 text-white font-bold text-2xl mx-auto flex items-center justify-center mb-4">
          🔐
        </div>
        <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Two-Factor Authentication</h1>
        <p class="text-xs text-slate-500 mt-1 mb-6">Enter the 6-digit code from your Google Authenticator app</p>

        @if (errorMessage()) {
          <div class="p-3 mb-4 rounded-xl bg-rose-50 text-rose-700 text-xs font-medium">
            {{ errorMessage() }}
          </div>
        }

        <div class="space-y-4">
          <app-input
            label="Verification Code"
            placeholder="123456"
            [value]="code()"
            (valueChange)="code.set($event)" />

          <app-button 
            variant="primary" 
            [fullWidth]="true" 
            [loading]="loading()"
            (btnClick)="onVerify()">
            Verify Code
          </app-button>
        </div>
      </div>
    </div>
  `
})
export class MfaComponent {
  authService = inject(AuthService);
  router = inject(Router);

  code = signal<string>('');
  loading = signal<boolean>(false);
  errorMessage = signal<string>('');

  async onVerify(): Promise<void> {
    if (this.code().length !== 6) {
      this.errorMessage.set('Enter a valid 6-digit code.');
      return;
    }
    this.loading.set(true);
    try {
      await this.authService.verifyMfaChallenge(this.code());
      this.router.navigate(['/dashboard']);
    } catch (err: any) {
      // BUG-011: report the real error class — a missing MFA session or a
      // failed profile fetch must not masquerade as "Invalid authentication
      // code." (that misled MFA troubleshooting).
      this.errorMessage.set(this.describeVerifyError(err));
    } finally {
      this.loading.set(false);
    }
  }

  // BUG-011: map the actual failure classes to accurate, actionable messages.
  private describeVerifyError(err: any): string {
    const code = String(err?.code || '');
    const message = String(err?.message || '');
    if (/No MFA session/i.test(message)) {
      return 'Your verification session has expired. Please sign in again to request a new challenge.';
    }
    if (code === 'auth/invalid-verification-code' || code === 'auth/missing-verification-code') {
      return 'Invalid authentication code.';
    }
    if (code === 'auth/code-expired' || /expired/i.test(message)) {
      return 'The verification code has expired. Please sign in again or use a fresh code.';
    }
    if (code === 'auth/network-request-failed') {
      return 'Network error while verifying. Please check your connection and try again.';
    }
    return `Verification failed: ${message || code || 'unknown error'}. Please try again.`;
  }
}