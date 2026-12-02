import { Component, inject, OnInit, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { CardModule } from 'primeng/card';
import { InputTextModule } from 'primeng/inputtext';
import { PasswordModule } from 'primeng/password';
import { ButtonModule } from 'primeng/button';
import { MessageModule } from 'primeng/message';
import { AuthService } from '../../../core/services/auth.service';
import { TermsModalComponent } from '../../../shared/components/terms-modal/terms-modal.component';

export const INACTIVE_ACCOUNT_MESSAGE =
  'Tu cuenta se encuentra inactiva. Contactá al administrador del sistema.';

/**
 * LoginComponent renders the sign-in form and delegates authentication
 * to AuthService.
 */
@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.css',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    CardModule,
    InputTextModule,
    PasswordModule,
    ButtonModule,
    MessageModule,
    TermsModalComponent,
  ],
})
export class LoginComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Reactive form with email and password fields. */
  readonly loginForm = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
  });

  /** Tracks async submission state to disable the button during requests. */
  readonly isLoading = signal(false);

  /** Holds the error message to display when credentials are wrong or account is inactive. */
  readonly errorMessage = signal<string | null>(null);

  /** Controls visibility of the read-only Terms & Conditions and Privacy Policy modal. */
  readonly isTermsModalVisible = signal<boolean>(false);

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('reason') === 'inactive') {
      this.errorMessage.set(INACTIVE_ACCOUNT_MESSAGE);
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { reason: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  /** Submits the login form and handles the authentication result. */
  async onSubmit(): Promise<void> {
    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      return;
    }

    this.isLoading.set(true);
    this.errorMessage.set(null);

    const { email, password } = this.loginForm.getRawValue();
    const { error, inactiveAccount } = await this.authService.signIn(email, password);

    this.isLoading.set(false);

    if (inactiveAccount) {
      this.errorMessage.set(INACTIVE_ACCOUNT_MESSAGE);
      return;
    }

    if (error) {
      this.errorMessage.set('Credenciales incorrectas');
      return;
    }

    await this.router.navigate(['/dashboard']);
  }

  /** Opens the read-only Terms & Conditions and Privacy Policy dialog. */
  openTermsModal(): void {
    this.isTermsModalVisible.set(true);
  }

  /** Closes the read-only Terms & Conditions and Privacy Policy dialog. */
  closeTermsModal(): void {
    this.isTermsModalVisible.set(false);
  }
}
