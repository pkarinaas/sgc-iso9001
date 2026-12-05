import { ChangeDetectorRef, Component, inject, OnInit, signal } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  ValidatorFn,
  Validators,
} from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { MessageModule } from 'primeng/message';
import { PasswordModule } from 'primeng/password';
import { AuthService } from '../../../core/services/auth.service';

export type ResetPasswordViewState = 'verifying' | 'ready' | 'invalid' | 'success';

/**
 * Cross-field validator ensuring `newPassword` and `confirmPassword` match
 * whenever both inputs contain a value.
 */
export const passwordsMatchValidator: ValidatorFn = (
  control: AbstractControl,
): ValidationErrors | null => {
  const newPassword = control.get('newPassword')?.value as string | undefined;
  const confirmPassword = control.get('confirmPassword')?.value as string | undefined;

  if (!newPassword || !confirmPassword) {
    return null;
  }

  return newPassword === confirmPassword ? null : { passwordMismatch: true };
};

/**
 * ResetPasswordComponent handles Supabase password recovery confirmation,
 * validates the temporary recovery session, collects and updates the new password,
 * and signs out the temporary session so the user completes a clean sign-in.
 */
@Component({
  selector: 'app-reset-password',
  standalone: true,
  templateUrl: './reset-password.component.html',
  styleUrl: './reset-password.component.css',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CardModule,
    PasswordModule,
    ButtonModule,
    MessageModule,
  ],
})
export class ResetPasswordComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly cdr = inject(ChangeDetectorRef);

  /** Reactive form containing the new password and confirmation fields. */
  readonly resetPasswordForm = this.fb.nonNullable.group(
    {
      newPassword: ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [passwordsMatchValidator] },
  );

  /** Current UI state of the password recovery page. */
  readonly viewState = signal<ResetPasswordViewState>('verifying');

  /** Indicates an active password update request in flight. */
  readonly isLoading = signal(false);

  /** Stores Spanish error feedback when updating the password fails. */
  readonly errorMessage = signal<string | null>(null);

  /** Tracks the initial recovery link verification promise for testing and lifecycle coordination. */
  initPromise?: Promise<void>;

  ngOnInit(): void {
    this.initPromise = this.verifyLink();
  }

  /** Verifies that an authentic recovery token or session is active before showing the form. */
  async verifyLink(): Promise<void> {
    this.viewState.set('verifying');
    try {
      const isValid = await this.authService.verifyRecoverySession();
      this.viewState.set(isValid ? 'ready' : 'invalid');
    } catch {
      this.viewState.set('invalid');
    } finally {
      this.cdr.markForCheck();
    }
  }

  /**
   * Validates matching passwords, updates the password via AuthService,
   * closes the temporary recovery session, and transitions to the success card.
   */
  async onSubmit(): Promise<void> {
    if (this.isLoading() || this.viewState() !== 'ready') {
      return;
    }

    if (this.resetPasswordForm.invalid) {
      this.resetPasswordForm.markAllAsTouched();
      this.cdr.markForCheck();
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set(null);

    const { newPassword } = this.resetPasswordForm.getRawValue();

    try {
      await this.authService.updatePassword(newPassword);
      await this.authService.signOut(false);
      this.viewState.set('success');
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'No pudimos actualizar tu contraseña en este momento. Intentá nuevamente.';
      this.errorMessage.set(message);
    } finally {
      this.isLoading.set(false);
      this.cdr.markForCheck();
    }
  }
}
