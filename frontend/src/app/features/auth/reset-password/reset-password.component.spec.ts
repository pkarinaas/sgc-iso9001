import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthService,
  PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE,
  PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE,
} from '../../../core/services/auth.service';
import { ResetPasswordComponent } from './reset-password.component';

describe('ResetPasswordComponent', () => {
  let fixture: ComponentFixture<ResetPasswordComponent>;
  let component: ResetPasswordComponent;
  let authServiceMock: {
    verifyRecoverySession: ReturnType<typeof vi.fn>;
    updatePassword: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };

  async function setupComponent(
    verifyImpl: () => Promise<boolean> = () => Promise.resolve(true),
    awaitInit = true,
  ): Promise<void> {
    authServiceMock = {
      verifyRecoverySession: vi.fn().mockImplementation(verifyImpl),
      updatePassword: vi.fn().mockResolvedValue(undefined),
      signOut: vi.fn().mockResolvedValue(undefined),
    };

    await TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: AuthService, useValue: authServiceMock },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ResetPasswordComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    if (awaitInit && component.initPromise) {
      await component.initPromise;
      fixture.detectChanges();
    }
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('should render verifying spinner state while validating recovery link', async () => {
    let resolveVerify!: (valid: boolean) => void;
    const pendingVerify = new Promise<boolean>((resolve) => {
      resolveVerify = resolve;
    });

    await setupComponent(() => pendingVerify, false);

    const host = fixture.nativeElement as HTMLElement;
    expect(component.viewState()).toBe('verifying');
    expect(host.querySelector('#reset-verifying')).toBeTruthy();
    expect(host.textContent).toContain('Verificando enlace de recuperación...');

    resolveVerify(true);
    await component.initPromise;
    fixture.detectChanges();

    expect(component.viewState()).toBe('ready');
    expect(host.querySelector('#reset-password-form')).toBeTruthy();
  });

  it('should render invalid state when recovery session is missing or expired', async () => {
    await setupComponent(() => Promise.resolve(false));

    const host = fixture.nativeElement as HTMLElement;
    const newLinkBtn = host.querySelector('#reset-request-new-link-btn') as HTMLAnchorElement | null;
    const loginLink = host.querySelector('#reset-invalid-login-link') as HTMLAnchorElement | null;

    expect(component.viewState()).toBe('invalid');
    expect(host.querySelector('#reset-invalid')).toBeTruthy();
    expect(host.textContent).toContain('Enlace inválido o expirado');
    expect(host.textContent).toContain(
      'El enlace de recuperación ya fue utilizado o expiró. Solicitá uno nuevo para restablecer tu contraseña.',
    );
    expect(newLinkBtn?.getAttribute('href')).toBe('/forgot-password');
    expect(newLinkBtn?.textContent).toContain('Solicitar nuevo enlace');
    expect(loginLink?.getAttribute('href')).toBe('/login');
    expect(loginLink?.textContent).toContain('Volver al inicio de sesión');
  });

  it('should validate required fields, 8-char minimum length, and password mismatch', async () => {
    await setupComponent(() => Promise.resolve(true));

    await component.onSubmit();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(authServiceMock.updatePassword).not.toHaveBeenCalled();
    expect(host.querySelector('#reset-new-password-error')?.textContent).toContain(
      'La nueva contraseña es obligatoria.',
    );
    expect(host.querySelector('#reset-confirm-password-error')?.textContent).toContain(
      'Confirmá tu nueva contraseña.',
    );

    // Too short password (< 8 characters) and mismatch
    component.resetPasswordForm.controls.newPassword.setValue('12345');
    component.resetPasswordForm.controls.confirmPassword.setValue('12345678');
    component.resetPasswordForm.markAllAsTouched();
    await component.onSubmit();
    fixture.detectChanges();

    expect(authServiceMock.updatePassword).not.toHaveBeenCalled();
    expect(host.querySelector('#reset-new-password-error')?.textContent).toContain(
      'La contraseña debe tener al menos 8 caracteres.',
    );
    expect(host.querySelector('#reset-confirm-password-error')?.textContent).toContain(
      'Las contraseñas no coinciden.',
    );
  });

  it('should update password, sign out temporary recovery session, and show success state', async () => {
    await setupComponent(() => Promise.resolve(true));

    let resolveUpdate!: () => void;
    const pendingUpdate = new Promise<void>((resolve) => {
      resolveUpdate = resolve;
    });
    authServiceMock.updatePassword.mockReturnValueOnce(pendingUpdate);

    component.resetPasswordForm.setValue({
      newPassword: 'MiNuevaClave2026',
      confirmPassword: 'MiNuevaClave2026',
    });

    const submitPromise = component.onSubmit();
    fixture.detectChanges();

    expect(component.isLoading()).toBe(true);
    const submitBtn = fixture.nativeElement.querySelector(
      '#reset-submit-btn',
    ) as HTMLButtonElement | null;
    expect(submitBtn?.disabled).toBe(true);

    // Prevent duplicate submit while update is in flight
    await component.onSubmit();
    expect(authServiceMock.updatePassword).toHaveBeenCalledTimes(1);

    resolveUpdate();
    await submitPromise;
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(authServiceMock.updatePassword).toHaveBeenCalledWith('MiNuevaClave2026');
    expect(authServiceMock.signOut).toHaveBeenCalledWith(false);
    expect(component.isLoading()).toBe(false);
    expect(component.viewState()).toBe('success');
    expect(host.querySelector('#reset-success')).toBeTruthy();
    expect(host.textContent).toContain('Contraseña actualizada');
    expect(host.textContent).toContain(
      'Tu contraseña se restableció correctamente. Ya podés iniciar sesión con tu nueva clave.',
    );

    const loginBtn = host.querySelector('#reset-success-login-btn') as HTMLAnchorElement | null;
    expect(loginBtn?.getAttribute('href')).toBe('/login');
    expect(loginBtn?.textContent).toContain('Ir al inicio de sesión');
  });

  it('should display mapped Spanish error and stay in ready state when updatePassword fails', async () => {
    await setupComponent(() => Promise.resolve(true));

    authServiceMock.updatePassword.mockRejectedValueOnce(
      new Error(PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE),
    );
    component.resetPasswordForm.setValue({
      newPassword: 'ClaveAnterior2026',
      confirmPassword: 'ClaveAnterior2026',
    });

    await component.onSubmit();
    fixture.detectChanges();

    const host = fixture.nativeElement as HTMLElement;
    expect(component.viewState()).toBe('ready');
    expect(component.isLoading()).toBe(false);
    expect(authServiceMock.signOut).not.toHaveBeenCalled();
    expect(host.querySelector('#reset-error-message')?.textContent).toContain(
      PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE,
    );

    authServiceMock.updatePassword.mockRejectedValueOnce(
      new Error(PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE),
    );
    await component.onSubmit();
    fixture.detectChanges();

    expect(host.querySelector('#reset-error-message')?.textContent).toContain(
      PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE,
    );
  });

  it('should enter ready state immediately when AuthService latches PASSWORD_RECOVERY before component init', async () => {
    await setupComponent(async () => true);

    expect(component.viewState()).toBe('ready');
    expect(fixture.nativeElement.querySelector('#reset-password-form')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('#reset-invalid')).toBeNull();
  });

  it('should transition safely to invalid state if verifyRecoverySession rejects unexpectedly', async () => {
    await setupComponent(() => Promise.reject(new Error('Network timeout')));

    expect(component.viewState()).toBe('invalid');
    expect(fixture.nativeElement.querySelector('#reset-invalid')).toBeTruthy();
  });
});
