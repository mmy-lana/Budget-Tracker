import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { AuthService } from './core/services/auth.service';

describe('App shell', () => {
  // Stub AuthService so the shell renders without initializing Firebase
  // (auth state is covered by integration tests, not this unit suite).
  const authServiceStub = {
    authState: signal({
      user: null,
      isAuthenticated: false,
      isMfaPending: false,
      isLoading: false,
      error: null,
    }),
    logout: () => {},
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authServiceStub },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the BudgetTracker shell with primary navigation', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.textContent).toContain('BudgetTracker');
    expect(compiled.textContent).toContain('Dashboard');
    expect(compiled.textContent).toContain('Expenses');
    expect(compiled.textContent).toContain('Nalangin Ledger');
    expect(compiled.querySelector('router-outlet')).toBeTruthy();
    expect(compiled.querySelector('app-navbar')).toBeTruthy();
  });

  it('should not show a logout action when no user is signed in', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;

    expect(compiled.textContent).not.toContain('Logout');
  });
});
