import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthService,
  PASSWORD_RESET_NETWORK_ERROR_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
} from '../../../core/services/auth.service';
import { ForgotPasswordComponent } from './forgot-password.component';

describe('ForgotPasswordComponent', () => {
  let fixture: ComponentFixture<ForgotPasswordComponent>;
  let component: ForgotPasswordComponent;
  let authServiceMock: {
    requestPasswordReset: ReturnType<typeof vi.fn>;
  };

  async function setupComponent(): Promise<void> {
    authServiceMock = {
      requestPasswordReset: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [ForgotPasswordComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: authServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ForgotPasswordComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('should render the recovery form and a back link to /login', async () => {
    await setupComponent();

    const host = fixture.nativeElement as HTMLElement;
    const backLink = host.querySelector('#forgot-back-to-login-link') as HTMLAnchorElement | null;

    expect(host.textContent).toContain('Recuperar contraseña');
    expect(host.querySelector('#forgot-password-form')).toBeTruthy();
    expect(backLink).toBeTruthy();
    expect(backLink?.textContent).toContain('Volver al inicio de sesión');
    expect(backLink?.getAttribute('href')).toBe('/login');
  });

  it('should show inline Spanish validation messages when email is empty or invalid', async () => {
    await setupComponent();

    await component.onSubmit();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(authServiceMock.requestPasswordReset).not.toHaveBeenCalled();
    expect(host.querySelector('#forgot-email-error')?.textContent).toContain(
      'El correo electrónico es obligatorio.',
    );

    const emailInput = host.querySelector('#forgot-email') as HTMLInputElement;
    emailInput.value = 'correo-invalido';
    emailInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    await component.onSubmit();
    fixture.detectChanges();

    expect(authServiceMock.requestPasswordReset).not.toHaveBeenCalled();
    expect(host.querySelector('#forgot-email-error')?.textContent).toContain(
      'Ingresá un correo electrónico válido.',
    );
  });

  it('should submit valid email, prevent duplicate calls while loading, and switch to confirmation view', async () => {
    await setupComponent();

    let resolveReset!: () => void;
    const pendingPromise = new Promise<void>((resolve) => {
      resolveReset = resolve;
    });
    authServiceMock.requestPasswordReset.mockReturnValueOnce(pendingPromise);

    component.forgotPasswordForm.setValue({ email: 'usuario@empresa.com' });

    const firstSubmit = component.onSubmit();
    fixture.detectChanges();

    expect(component.isLoading()).toBe(true);
    const submitBtn = fixture.nativeElement.querySelector(
      '#forgot-submit-btn',
    ) as HTMLButtonElement | null;
    expect(submitBtn?.disabled).toBe(true);

    // Triggering a second submit while in flight must be ignored
    await component.onSubmit();
    expect(authServiceMock.requestPasswordReset).toHaveBeenCalledTimes(1);

    resolveReset();
    await firstSubmit;
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(component.isLoading()).toBe(false);
    expect(component.isSubmitted()).toBe(true);
    expect(authServiceMock.requestPasswordReset).toHaveBeenCalledWith('usuario@empresa.com');
    expect(host.querySelector('#forgot-confirmation')).toBeTruthy();
    expect(host.textContent).toContain('Revisá tu correo');
    expect(host.textContent).toContain(
      'Si el correo ingresado está registrado en el SGC, recibirás un enlace de un solo uso para restablecer tu contraseña.',
    );

    const confirmLoginLink = host.querySelector(
      '#forgot-confirm-login-btn',
    ) as HTMLAnchorElement | null;
    expect(confirmLoginLink?.getAttribute('href')).toBe('/login');
    expect(confirmLoginLink?.textContent).toContain('Volver al inicio de sesión');
  });

  it('should return to the form when clicking "Usar otro correo"', async () => {
    await setupComponent();

    component.forgotPasswordForm.setValue({ email: 'usuario@empresa.com' });
    await component.onSubmit();
    fixture.detectChanges();

    expect(component.isSubmitted()).toBe(true);

    const retryBtn = fixture.nativeElement.querySelector(
      '#forgot-use-another-email-btn',
    ) as HTMLButtonElement;
    retryBtn.click();
    fixture.detectChanges();

    expect(component.isSubmitted()).toBe(false);
    expect(component.forgotPasswordForm.controls.email.value).toBe('');
    expect(fixture.nativeElement.querySelector('#forgot-password-form')).toBeTruthy();
  });

  it('should display Spanish error message when AuthService throws rate-limit or network errors', async () => {
    await setupComponent();

    authServiceMock.requestPasswordReset.mockRejectedValueOnce(
      new Error(PASSWORD_RESET_RATE_LIMIT_MESSAGE),
    );
    component.forgotPasswordForm.setValue({ email: 'usuario@empresa.com' });

    await component.onSubmit();
    fixture.detectChanges();

    expect(component.isSubmitted()).toBe(false);
    expect(component.isLoading()).toBe(false);
    expect(component.errorMessage()).toBe(PASSWORD_RESET_RATE_LIMIT_MESSAGE);
    expect(fixture.nativeElement.querySelector('#forgot-error-message')?.textContent).toContain(
      PASSWORD_RESET_RATE_LIMIT_MESSAGE,
    );

    authServiceMock.requestPasswordReset.mockRejectedValueOnce(
      new Error(PASSWORD_RESET_NETWORK_ERROR_MESSAGE),
    );
    await component.onSubmit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#forgot-error-message')?.textContent).toContain(
      PASSWORD_RESET_NETWORK_ERROR_MESSAGE,
    );
  });
});
