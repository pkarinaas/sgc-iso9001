import { inject, signal, computed, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type { Session, AuthError } from '@supabase/supabase-js';
import { initialAuthUrl, parseAuthUrlState, supabase } from '../supabase/supabase.client';
import { CURRENT_TERMS_VERSION } from '../../shared/constants/terms-and-privacy.constants';
import {
  extractRoleNames,
  type Role,
  type User,
  type UserRoleRelation,
} from '../models/user.model';

export type SignInFailureReason = 'INVALID_CREDENTIALS' | 'INACTIVE_ACCOUNT';

export const PASSWORD_RESET_RATE_LIMIT_MESSAGE =
  'Por seguridad, aguardá unos segundos antes de solicitar un nuevo enlace.';

export const PASSWORD_RESET_NETWORK_ERROR_MESSAGE =
  'No pudimos conectar con el servidor. Verificá tu conexión a internet e intentá nuevamente.';

export const PASSWORD_RESET_GENERIC_ERROR_MESSAGE =
  'No pudimos enviar el enlace de recuperación en este momento. Intentá nuevamente más tarde.';

export const PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE =
  'La nueva contraseña debe ser diferente a la contraseña actual.';

export const PASSWORD_UPDATE_WEAK_PASSWORD_MESSAGE =
  'La contraseña no cumple con los requisitos mínimos de seguridad (al menos 8 caracteres).';

export const PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE =
  'El enlace de recuperación expiró o ya fue utilizado. Solicitá uno nuevo para continuar.';

export const PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE =
  'No pudimos actualizar tu contraseña en este momento. Intentá nuevamente.';

export const TERMS_ACCEPTANCE_ERROR_MESSAGE =
  'No se pudo registrar la aceptación de los Términos y Condiciones. Intentá nuevamente.';

export interface SignInResult {
  session: Session | null;
  error: AuthError | null;
  inactiveAccount?: boolean;
  reason?: SignInFailureReason;
}

/**
 * AuthService manages authentication state via Supabase and exposes
 * the active session as a reactive Signal for the rest of the application.
 *
 * Initialization flow:
 *   1. `getSession()` hydrates the session from the persisted token on startup
 *      (critical for page reloads / F5).
 *   2. `onAuthStateChange()` keeps the signal in sync for every subsequent
 *      sign-in / sign-out event.
 *   3. `_initialized` flips to `true` once step 1 completes, and
 *      `waitForInitialization()` lets the `authGuard` await that moment
 *      without a race condition.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly router = inject(Router);

  /** Writable signal holding the current Supabase session (null = unauthenticated). */
  private readonly _session = signal<Session | null>(null);

  /**
   * Tracks whether the initial `getSession()` hydration has completed.
   * Guards must await this before evaluating `isAuthenticated()` on page reload.
   */
  private readonly _initialized = signal<boolean>(false);

  /** Public read-only view of the current session. */
  readonly session = this._session.asReadonly();

  /** Public read-only view of the initialization state. */
  readonly initialized = this._initialized.asReadonly();

  /** Derived boolean Signal: true when the user has an active session. */
  readonly isAuthenticated = computed(() => this._session() !== null);

  /** Writable signal holding all active role names assigned to the current user. */
  private readonly _userRoles = signal<string[]>([]);

  /** Public read-only view of all role names assigned to the current user. */
  readonly userRoles = this._userRoles.asReadonly();

  /** Public read-only view of the user's highest-priority role (backward compatibility). */
  readonly userRole = computed<string | null>(() => this._userRoles()[0] ?? null);

  /** Writable signal holding the current user profile data. */
  private readonly _currentUser = signal<User | null>(null);

  /** Public read-only view of the current user profile data. */
  readonly currentUser = this._currentUser.asReadonly();

  /** Tracks whether a password recovery session is active or detected from initial URL params. */
  private readonly _isPasswordRecoverySession = signal<boolean>(
    initialAuthUrl.hasRecoveryParam && !initialAuthUrl.hasAuthError,
  );

  /** Stores any initial URL auth error code captured before Supabase modified window.location. */
  private readonly _initialAuthError = signal<string | null>(initialAuthUrl.errorCode);

  /** Public read-only view indicating an active password recovery flow. */
  readonly isPasswordRecoverySession = this._isPasswordRecoverySession.asReadonly();

  /** Backwards-compatible alias for `isPasswordRecoverySession`. */
  readonly isPasswordRecovery = this._isPasswordRecoverySession.asReadonly();

  /** Server-side UTC timestamp when the authenticated user accepted the active Terms & Conditions. */
  readonly termsAcceptedAt = computed<string | null>(
    () => this._currentUser()?.terms_accepted_at ?? null,
  );

  /** Version identifier of the Terms & Conditions accepted by the authenticated user. */
  readonly termsAcceptedVersion = computed<string | null>(
    () => this._currentUser()?.terms_version ?? null,
  );

  /**
   * Indicates whether the current authenticated active user must accept the latest
   * Terms & Conditions and Privacy Policy before operating the system.
   */
  readonly requiresTermsAcceptance = computed<boolean>(() => {
    if (!this.isAuthenticated() || this._isPasswordRecoverySession()) {
      return false;
    }

    const user = this._currentUser();
    if (!user || user.is_active !== true) {
      return false;
    }

    return !user.terms_accepted_at || user.terms_version !== CURRENT_TERMS_VERSION;
  });

  /** Whether the current authenticated user has completed or dismissed the onboarding tour. */
  readonly hasCompletedOnboarding = computed<boolean>(
    () => this._currentUser()?.has_completed_onboarding === true,
  );

  /**
   * Promise that resolves once the initial `getSession()` call completes.
   */
  private readonly initPromise: Promise<void>;

  constructor() {
    // Hydrate session on service initialization (handles page reload / F5).
    // Store the promise so guards can await it before evaluating auth state.
    this.initPromise = supabase.auth
      .getSession()
      .then(({ data }) => {
        this._session.set(data.session);
        this._initialized.set(true);
      })
      .catch(() => {
        this._session.set(null);
        this._initialized.set(true);
      });

    // Keep the session Signal in sync with Supabase auth state changes.
    supabase.auth.onAuthStateChange((event, session) => {
      this._session.set(session);
      if (event === 'PASSWORD_RECOVERY') {
        this._isPasswordRecoverySession.set(true);
      } else if (event === 'SIGNED_OUT') {
        this._isPasswordRecoverySession.set(false);
      }
      if (!session) {
        this._userRoles.set([]);
        this._currentUser.set(null);
      }
      this._initialized.set(true);
    });
  }

  /**
   * Waits until the initial session hydration has finished.
   * Call this in the `authGuard` before reading `isAuthenticated()` to
   * eliminate the race condition that occurs on page reload (F5).
   *
   * No-ops immediately when `_initialized` is already `true`.
   */
  async waitForInitialization(): Promise<void> {
    if (!this._initialized()) {
      await this.initPromise;
    }
  }

  private clearLocalAuthState(): void {
    this._session.set(null);
    this._userRoles.set([]);
    this._currentUser.set(null);
    this._isPasswordRecoverySession.set(false);
    this._initialAuthError.set(null);
  }

  /**
   * Terminates the active Supabase Auth session and clears all local auth/user signals
   * without triggering router navigation. Used when rejecting deactivated accounts.
   */
  async terminateSession(): Promise<void> {
    try {
      await supabase.auth.signOut();
    } finally {
      this.clearLocalAuthState();
    }
  }

  /**
   * Authenticates the user with email and password via Supabase and verifies
   * that the corresponding `public.users` record is active (`is_active === true`).
   * Deactivated accounts are immediately signed out so they cannot access the app.
   *
   * @param email    - The user's email address.
   * @param password - The user's plaintext password.
   * @returns        - An object containing the active session, auth error, or inactive flag.
   */
  async signIn(email: string, password: string): Promise<SignInResult> {
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    this.clearLocalAuthState();

    if (error || !data.session) {
      return { session: null, error, reason: 'INVALID_CREDENTIALS' };
    }

    this._session.set(data.session);

    const profile = await this.getCurrentUserProfile(true);
    if (!profile || profile.is_active !== true) {
      await this.terminateSession();
      return {
        session: null,
        error: null,
        inactiveAccount: true,
        reason: 'INACTIVE_ACCOUNT',
      };
    }

    return { session: data.session, error: null };
  }

  /**
   * Checks whether the authenticated user holds the specified canonical role.
   *
   * @param role - Case-insensitive role name (e.g., `'ADMIN'`, `'READER'`).
   * @returns `true` when the normalized role exists in the active `userRoles` signal.
   */
  hasRole(role: string): boolean {
    const normalized = role.trim().toUpperCase();
    if (!normalized) {
      return false;
    }
    return this._userRoles().includes(normalized);
  }

  /**
   * Checks whether the authenticated user holds at least one of the supplied roles.
   *
   * @param roles - Allowed canonical role names evaluated as a union.
   * @returns `true` if any role in `roles` is assigned to the user.
   */
  hasAnyRole(roles: readonly string[]): boolean {
    return roles.some((role) => this.hasRole(role));
  }

  private async fetchUserRolesRelations(userId: string): Promise<UserRoleRelation[]> {
    const { data, error } = await supabase
      .from('user_roles')
      .select('role_id, roles(id, name)')
      .eq('user_id', userId);

    if (error || !Array.isArray(data)) {
      return [];
    }
    return data as unknown as UserRoleRelation[];
  }

  private async fetchLegacyRoleById(roleId: number): Promise<Role | null> {
    const { data, error } = await supabase
      .from('roles')
      .select('id, name, description, created_at')
      .eq('id', roleId)
      .single();

    if (error || !data) {
      return null;
    }
    return data as unknown as Role;
  }

  /**
   * Retrieves all active role names assigned to the current user from `public.user_roles`
   * (with fallback to legacy `public.users.role_id` -> `public.roles`), caching them in `_userRoles`.
   */
  async getUserRoles(): Promise<string[]> {
    if (this._userRoles().length > 0) {
      return this._userRoles();
    }
    await this.waitForInitialization();
    const session = this._session();
    if (!session) {
      this._userRoles.set([]);
      return [];
    }

    try {
      const userRoles = await this.fetchUserRolesRelations(session.user.id);
      let roleNames = extractRoleNames({ user_roles: userRoles });

      if (roleNames.length === 0) {
        const { data: userData } = await supabase
          .from('users')
          .select('role_id')
          .eq('id', session.user.id)
          .single();

        if (userData?.role_id !== null && userData?.role_id !== undefined) {
          const legacyRole = await this.fetchLegacyRoleById(Number(userData.role_id));
          roleNames = extractRoleNames({ roles: legacyRole });
        }
      }

      this._userRoles.set(roleNames);
      return roleNames;
    } catch {
      this._userRoles.set([]);
      return [];
    }
  }

  /**
   * Retrieves the current user's highest-priority role name for backward compatibility.
   *
   * @returns The primary role name ('ADMIN', 'APPROVER', 'REVIEWER', 'EDITOR', 'READER') or null.
   */
  async getUserRole(): Promise<string | null> {
    const roles = await this.getUserRoles();
    return roles[0] ?? null;
  }

  /**
   * Retrieves the current user's profile from `public.users` and assigned roles from
   * `public.user_roles` using separate queries to avoid PostgREST embed ambiguity,
   * caching the result in `_currentUser` and `_userRoles` when the account is active.
   *
   * @param forceRefresh - When `true`, bypasses the cached `_currentUser` signal.
   * @returns The User object (including `is_active: false` when inactive) or null if not found.
   */
  async getCurrentUserProfile(forceRefresh = false): Promise<User | null> {
    if (!forceRefresh && this._currentUser()) {
      return this._currentUser();
    }
    await this.waitForInitialization();
    const session = this._session();
    if (!session?.user) {
      this._currentUser.set(null);
      this._userRoles.set([]);
      return null;
    }

    try {
      const [userResult, userRoles] = await Promise.all([
        supabase
          .from('users')
          .select(
            'id, email, full_name, role_id, is_active, created_at, assigned_processes, terms_accepted_at, terms_version, has_completed_onboarding',
          )
          .eq('id', session.user.id)
          .single(),
        this.fetchUserRolesRelations(session.user.id),
      ]);

      if (userResult.error || !userResult.data) {
        this._currentUser.set(null);
        this._userRoles.set([]);
        return null;
      }

      const rawUser = userResult.data as unknown as User;
      const hasCompletedOnboarding = rawUser.has_completed_onboarding === true;
      if (rawUser.is_active !== true) {
        this._currentUser.set(null);
        this._userRoles.set([]);
        return {
          ...rawUser,
          has_completed_onboarding: hasCompletedOnboarding,
          roles: null,
          user_roles: [],
          roleNames: [],
        };
      }

      let legacyRole: Role | null = null;
      let roleNames = extractRoleNames({ user_roles: userRoles });

      if (roleNames.length === 0 && rawUser.role_id !== null && rawUser.role_id !== undefined) {
        legacyRole = await this.fetchLegacyRoleById(rawUser.role_id);
        roleNames = extractRoleNames({ roles: legacyRole });
      }

      this._userRoles.set(roleNames);

      const profile: User = {
        ...rawUser,
        has_completed_onboarding: hasCompletedOnboarding,
        roles: legacyRole,
        user_roles: userRoles,
        roleNames,
      };
      this._currentUser.set(profile);
      return profile;
    } catch {
      this._currentUser.set(null);
      this._userRoles.set([]);
      return null;
    }
  }

  /**
   * Sends a single-use password recovery email via Supabase Auth without exposing
   * whether the target address exists in the database.
   *
   * @param email - Email address entered by the user.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const normalizedEmail = email.trim().toLowerCase();
    const redirectTo = `${window.location.origin}/reset-password`;

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });

      if (!error) {
        return;
      }

      const authError = error as AuthError & { code?: string };
      const message = (authError.message ?? '').toLowerCase();
      const code = (authError.code ?? '').toLowerCase();

      if (
        authError.status === 429 ||
        code === 'over_email_send_rate_limit' ||
        code === 'over_request_rate_limit' ||
        message.includes('rate limit') ||
        message.includes('too many requests') ||
        message.includes('for security purposes') ||
        message.includes('only request this after')
      ) {
        throw new Error(PASSWORD_RESET_RATE_LIMIT_MESSAGE);
      }

      // Never reveal whether an email address is registered.
      if (message.includes('user not found')) {
        return;
      }

      if (
        authError.status === 0 ||
        message.includes('failed to fetch') ||
        message.includes('network') ||
        message.includes('load failed')
      ) {
        throw new Error(PASSWORD_RESET_NETWORK_ERROR_MESSAGE);
      }

      throw new Error(PASSWORD_RESET_GENERIC_ERROR_MESSAGE);
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message === PASSWORD_RESET_RATE_LIMIT_MESSAGE ||
          err.message === PASSWORD_RESET_NETWORK_ERROR_MESSAGE ||
          err.message === PASSWORD_RESET_GENERIC_ERROR_MESSAGE)
      ) {
        throw err;
      }

      const message = err instanceof Error ? err.message.toLowerCase() : '';
      if (
        message.includes('failed to fetch') ||
        message.includes('network') ||
        message.includes('load failed')
      ) {
        throw new Error(PASSWORD_RESET_NETWORK_ERROR_MESSAGE, { cause: err });
      }

      throw new Error(PASSWORD_RESET_GENERIC_ERROR_MESSAGE, { cause: err });
    }
  }

  /**
   * Validates whether the current page load holds an authentic Supabase password recovery
   * session or URL token/code, relying on Supabase's built-in `detectSessionInUrl` without
   * double-consuming PKCE codes, while rejecting URL error links and unauthenticated direct visits.
   *
   * @param urlSearch - Optional query string override (defaults to current `window.location.search`).
   * @param urlHash   - Optional hash fragment override (defaults to current `window.location.hash`).
   * @returns `true` if a recovery session is active or latched; `false` otherwise.
   */
  async verifyRecoverySession(urlSearch?: string, urlHash?: string): Promise<boolean> {
    const usingExplicitUrl = urlSearch !== undefined || urlHash !== undefined;
    const liveSearch = urlSearch ?? (typeof window !== 'undefined' ? window.location.search : '');
    const liveHash = urlHash ?? (typeof window !== 'undefined' ? window.location.hash : '');
    const liveState = parseAuthUrlState(liveSearch, liveHash);

    if (liveState.hasAuthError || (!usingExplicitUrl && this._initialAuthError() !== null)) {
      this._isPasswordRecoverySession.set(false);
      return false;
    }

    await this.waitForInitialization();

    try {
      const { data: sessionData } = await supabase.auth.getSession();

      if (sessionData.session) {
        this._session.set(sessionData.session);
        this._isPasswordRecoverySession.set(true);
        return true;
      }

      const searchParams = new URLSearchParams(liveState.search);
      const tokenHash = searchParams.get('token_hash');
      if (tokenHash && searchParams.get('type') === 'recovery') {
        const { data, error } = await supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: 'recovery',
        });
        if (!error && data.session) {
          this._session.set(data.session);
          this._isPasswordRecoverySession.set(true);
          return true;
        }
        return false;
      }

      if (this._isPasswordRecoverySession() && this._session() !== null) {
        return true;
      }

      const hadRecoveryParams =
        liveState.hasRecoveryParam ||
        (!usingExplicitUrl && initialAuthUrl.hasRecoveryParam && !initialAuthUrl.hasAuthError);

      if (hadRecoveryParams) {
        return await this.waitForRecoveryAuthEvent();
      }

      return false;
    } catch {
      return false;
    }
  }

  private waitForRecoveryAuthEvent(timeoutMs = 2000): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;

      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if ((event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') && session) {
          this._session.set(session);
          this._isPasswordRecoverySession.set(true);
          finish(true);
        }
      });

      const timerId = setTimeout(() => {
        finish(false);
      }, timeoutMs);

      function finish(valid: boolean): void {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timerId);
        queueMicrotask(() => data.subscription.unsubscribe());
        resolve(valid);
      }
    });
  }

  /**
   * Updates the authenticated user's password via Supabase Auth during password recovery
   * and maps common Supabase errors to clear Spanish messages.
   *
   * @param newPassword - The new plaintext password chosen by the user.
   */
  async updatePassword(newPassword: string): Promise<void> {
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });

      if (!error) {
        return;
      }

      const authError = error as AuthError & { code?: string };
      const message = (authError.message ?? '').toLowerCase();
      const code = (authError.code ?? '').toLowerCase();

      if (
        code === 'same_password' ||
        message.includes('different from the old password') ||
        message.includes('same password')
      ) {
        throw new Error(PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE);
      }

      if (
        code === 'weak_password' ||
        message.includes('weak') ||
        message.includes('at least') ||
        message.includes('password should be')
      ) {
        throw new Error(PASSWORD_UPDATE_WEAK_PASSWORD_MESSAGE);
      }

      if (
        authError.status === 401 ||
        authError.status === 403 ||
        code === 'session_not_found' ||
        code === 'otp_expired' ||
        message.includes('session missing') ||
        message.includes('expired') ||
        message.includes('invalid jwt') ||
        message.includes('not authenticated')
      ) {
        throw new Error(PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE);
      }

      throw new Error(PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE);
    } catch (err) {
      if (
        err instanceof Error &&
        (err.message === PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE ||
          err.message === PASSWORD_UPDATE_WEAK_PASSWORD_MESSAGE ||
          err.message === PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE ||
          err.message === PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE)
      ) {
        throw err;
      }

      throw new Error(PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE, { cause: err });
    }
  }

  /**
   * Persists the authenticated user's acceptance of `CURRENT_TERMS_VERSION`
   * via the hardened `accept_terms_and_conditions` RPC and updates the in-memory
   * user profile Signal immediately so the blocking modal clears without reload.
   *
   * Immutability invariant: Once recorded for `CURRENT_TERMS_VERSION`, backend RPC
   * rules preserve the original acceptance timestamp and version.
   *
   * @throws Error with localized Spanish message (`TERMS_ACCEPTANCE_ERROR_MESSAGE`) if the RPC fails.
   */
  async acceptTermsAndConditions(): Promise<void> {
    try {
      const { data, error } = await supabase.rpc('accept_terms_and_conditions', {
        p_version: CURRENT_TERMS_VERSION,
      });

      if (error) {
        throw new Error(TERMS_ACCEPTANCE_ERROR_MESSAGE);
      }

      const payload = data as { terms_accepted_at?: string; terms_version?: string } | null;
      const acceptedAt = payload?.terms_accepted_at ?? new Date().toISOString();
      const acceptedVersion = payload?.terms_version ?? CURRENT_TERMS_VERSION;

      this._currentUser.update((user) =>
        user
          ? {
              ...user,
              terms_accepted_at: acceptedAt,
              terms_version: acceptedVersion,
            }
          : user,
      );
    } catch (err) {
      if (err instanceof Error && err.message === TERMS_ACCEPTANCE_ERROR_MESSAGE) {
        throw err;
      }
      throw new Error(TERMS_ACCEPTANCE_ERROR_MESSAGE, { cause: err });
    }
  }

  /**
   * Persists onboarding completion for the authenticated user via the
   * `complete_onboarding` RPC and updates the in-memory profile Signal
   * without disrupting the UI if the request fails.
   *
   * Side effect: Sets `has_completed_onboarding = true` on `currentUser` upon success.
   */
  async completeOnboarding(): Promise<void> {
    try {
      const { data, error } = await supabase.rpc('complete_onboarding');

      if (error) {
        console.error('Error completing onboarding tour:', error);
        return;
      }

      const payload = data as { has_completed_onboarding?: boolean } | null;
      const completed = payload?.has_completed_onboarding ?? true;

      this._currentUser.update((user) =>
        user
          ? {
              ...user,
              has_completed_onboarding: completed,
            }
          : user,
      );
    } catch (err) {
      console.error('Unexpected error completing onboarding tour:', err);
    }
  }

  /**
   * Signs the current user out and optionally navigates to `/login`.
   *
   * @param redirectToLogin - Defaults to `true`; pass `false` to stay on the current view.
   */
  async signOut(redirectToLogin = true): Promise<void> {
    await this.terminateSession();
    if (redirectToLogin) {
      await this.router.navigate(['/login']);
    }
  }
}
