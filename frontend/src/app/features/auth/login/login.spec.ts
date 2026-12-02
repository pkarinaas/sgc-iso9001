import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import { INACTIVE_ACCOUNT_MESSAGE, LoginComponent } from './login';
import { AuthService, type SignInResult } from '../../../core/services/auth.service';

const mockSession = {
  access_token: 'fake-token',
  refresh_token: 'fake-refresh',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: 'usr-123',
    email: 'activo@empresa.com',
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-11-29T00:00:00Z',
  },
} as unknown as Session;

describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let component: LoginComponent;
  let router: Router;
  let authServiceMock: {
    signIn: ReturnType<typeof vi.fn>;
  };

  async function setupComponent(initialReason?: string): Promise<void> {
    authServiceMock = {
      signIn: vi.fn().mockResolvedValue({
        session: mockSession,
        error: null,
      } satisfies Partial<SignInResult>),
    };

    const providers = [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: AuthService, useValue: authServiceMock },
      ...(initialReason !== undefined
        ? [
            {
              provide: ActivatedRoute,
              useValue: {
                snapshot: {
                  queryParamMap: convertToParamMap({ reason: initialReason }),
                },
              },
            },
          ]
        : []),
    ];

    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers,
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  afterEach(() => {
    fixture?.destroy();
  });

  it('should sign in active user and navigate to /dashboard without error banner', async () => {
    await setupComponent();
    component.loginForm.setValue({
      email: 'activo@empresa.com',
      password: 'password123',
    });

    await component.onSubmit();
    fixture.detectChanges();

    expect(authServiceMock.signIn).toHaveBeenCalledWith('activo@empresa.com', 'password123');
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
    expect(component.errorMessage()).toBeNull();
    expect(fixture.nativeElement.querySelector('#login-error-message')).toBeNull();
  });

  it('should display inactive-account message and stay on /login when signIn rejects inactive user', async () => {
    await setupComponent();
    authServiceMock.signIn.mockResolvedValueOnce({
      session: null,
      error: null,
      inactiveAccount: true,
      reason: 'INACTIVE_ACCOUNT',
    });

    component.loginForm.setValue({
      email: 'inactivo@empresa.com',
      password: 'password123',
    });

    await component.onSubmit();
    fixture.detectChanges();

    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.errorMessage()).toBe(INACTIVE_ACCOUNT_MESSAGE);

    const errorEl = fixture.nativeElement.querySelector('#login-error-message') as HTMLElement;
    expect(errorEl).toBeTruthy();
    expect(errorEl.textContent).toContain(INACTIVE_ACCOUNT_MESSAGE);
  });

  it('should display invalid credentials error when signIn returns an auth error', async () => {
    await setupComponent();
    authServiceMock.signIn.mockResolvedValueOnce({
      session: null,
      error: { message: 'Invalid login credentials' },
      reason: 'INVALID_CREDENTIALS',
    });

    component.loginForm.setValue({
      email: 'wrong@empresa.com',
      password: 'password123',
    });

    await component.onSubmit();
    fixture.detectChanges();

    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.errorMessage()).toBe('Credenciales incorrectas');

    const errorEl = fixture.nativeElement.querySelector('#login-error-message') as HTMLElement;
    expect(errorEl?.textContent).toContain('Credenciales incorrectas');
  });

  it('should display inactive-account message and clear query param when redirected with ?reason=inactive', async () => {
    await setupComponent('inactive');

    expect(component.errorMessage()).toBe(INACTIVE_ACCOUNT_MESSAGE);
    const errorEl = fixture.nativeElement.querySelector('#login-error-message') as HTMLElement;
    expect(errorEl).toBeTruthy();
    expect(errorEl.textContent).toContain(INACTIVE_ACCOUNT_MESSAGE);

    expect(router.navigate).toHaveBeenCalledWith([], {
      relativeTo: expect.anything(),
      queryParams: { reason: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  });

  it('should render the "Olvidé mi contraseña" link pointing to /forgot-password', async () => {
    await setupComponent();

    const forgotLink = fixture.nativeElement.querySelector(
      '#login-forgot-password-link',
    ) as HTMLAnchorElement | null;

    expect(forgotLink).toBeTruthy();
    expect(forgotLink?.textContent?.trim()).toBe('Olvidé mi contraseña');
    expect(forgotLink?.getAttribute('href')).toBe('/forgot-password');
  });

  it('should render footer link and open TermsModalComponent in readonly mode on click', async () => {
    await setupComponent();

    const termsBtn = fixture.nativeElement.querySelector(
      '#login-terms-btn',
    ) as HTMLButtonElement | null;
    expect(termsBtn).toBeTruthy();
    expect(termsBtn?.textContent?.trim()).toBe('Términos y Condiciones y Privacidad');

    termsBtn?.click();
    fixture.detectChanges();

    expect(component.isTermsModalVisible()).toBe(true);
    expect(document.body.querySelector('#terms-modal-body')).toBeTruthy();
    expect(document.body.querySelector('#terms-consent-checkbox')).toBeNull();

    const closeBtn = document.body.querySelector('#btn-terms-close') as HTMLButtonElement | null;
    closeBtn?.click();
    fixture.detectChanges();

    expect(component.isTermsModalVisible()).toBe(false);
  });
});
