import { ChangeDetectorRef, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { InputTextModule } from 'primeng/inputtext';
import { MessageModule } from 'primeng/message';
import { AuthService } from '../../../core/services/auth.service';

/**
 * ForgotPasswordComponent allows users to request a single-use password
 * recovery link via email without disclosing account existence.
 */
@Component({
  selector: 'app-forgot-password',
  standalone: true,
  templateUrl: './forgot-password.component.html',
  styleUrl: './forgot-password.component.css',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CardModule,
    InputTextModule,
    ButtonModule,
    MessageModule,
  ],
})
export class ForgotPasswordComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly cdr = inject(ChangeDetectorRef);

  /** Reactive form holding the target email address. */
  readonly forgotPasswordForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
  });

  /** Indicates an active password reset request in flight. */
  readonly isLoading = signal(false);

  /** Indicates whether the recovery request succeeded and confirmation UI should render. */
  readonly isSubmitted = signal(false);

  /** Stores rate-limit or network feedback errors in Spanish. */
  readonly errorMessage = signal<string | null>(null);

  /**
   * Validates the email input, requests a password reset email via AuthService,
   * and transitions to the confirmation state or surfaces mapped errors.
   */
  async onSubmit(): Promise<void> {
    if (this.isLoading()) {
      return;
    }

    if (this.forgotPasswordForm.invalid) {
      this.forgotPasswordForm.markAllAsTouched();
      this.cdr.markForCheck();
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set(null);

    const { email } = this.forgotPasswordForm.getRawValue();

    try {
      await this.authService.requestPasswordReset(email);
      this.isSubmitted.set(true);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : 'No pudimos enviar el enlace de recuperación en este momento. Intentá nuevamente más tarde.';
      this.errorMessage.set(message);
    } finally {
      this.isLoading.set(false);
    }
  }

  /**
   * Restores the email request form so the user can try a different email address.
   */
  resetForm(): void {
    this.isSubmitted.set(false);
    this.errorMessage.set(null);
    this.forgotPasswordForm.reset({ email: '' });
  }
}
