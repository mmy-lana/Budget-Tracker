/**
 * BATCH-05 BUG-011 vector: MFA verification failures must be reported by their
 * REAL class — a missing MFA session previously surfaced as the misleading
 * "Invalid authentication code." message.
 */
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MfaComponent } from './mfa.component';
import { AuthService } from '../../../core/services/auth.service';

describe('BUG-011 — MFA error accuracy', () => {
  let verifyImpl: (code: string) => Promise<void>;
  let navigateSpy: ReturnType<typeof vi.fn>;
  let fixture: ComponentFixture<MfaComponent>;

  beforeEach(async () => {
    navigateSpy = vi.fn(async () => true);
    verifyImpl = () => Promise.resolve();
    await TestBed.configureTestingModule({
      imports: [MfaComponent],
      providers: [
        {
          provide: AuthService,
          useValue: {
            verifyMfaChallenge: (code: string) => verifyImpl(code)
          }
        },
        { provide: Router, useValue: { navigate: navigateSpy } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(MfaComponent);
    fixture.detectChanges();
  });

  function comp(): MfaComponent {
    return fixture.componentInstance;
  }

  it('a missing MFA session reports an expired session — not "Invalid authentication code."', async () => {
    verifyImpl = () => Promise.reject(new Error('No MFA session found'));

    comp().code.set('123456');
    await comp().onVerify();

    expect(comp().errorMessage()).toContain('session has expired');
    expect(comp().errorMessage()).not.toContain('Invalid authentication code');
  });

  it('a wrong TOTP code still reports "Invalid authentication code."', async () => {
    verifyImpl = () =>
      Promise.reject(
        Object.assign(new Error('The verification code is invalid.'), {
          code: 'auth/invalid-verification-code'
        })
      );

    comp().code.set('123456');
    await comp().onVerify();

    expect(comp().errorMessage()).toBe('Invalid authentication code.');
  });

  it('unexpected failures report the real error instead of a fake code verdict', async () => {
    verifyImpl = () => Promise.reject(new Error('Failed to load the user profile.'));

    comp().code.set('123456');
    await comp().onVerify();

    expect(comp().errorMessage()).toContain('Failed to load the user profile.');
    expect(comp().errorMessage()).not.toContain('Invalid authentication code');
  });

  it('a short code is rejected before any verification attempt', async () => {
    let called = false;
    verifyImpl = () => {
      called = true;
      return Promise.resolve();
    };

    comp().code.set('123');
    await comp().onVerify();

    expect(called).toBe(false);
    expect(comp().errorMessage()).toContain('6-digit');
  });

  it('a successful verification navigates to the dashboard', async () => {
    comp().code.set('123456');
    await comp().onVerify();

    expect(comp().errorMessage()).toBe('');
    expect(navigateSpy).toHaveBeenCalledWith(['/dashboard']);
  });
});
