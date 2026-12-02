import { inject, signal, computed, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type { Session, AuthError } from '@supabase/supabase-js';
import { supabase } from '../supabase/supabase.client';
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
    supabase.auth.onAuthStateChange((_event, session) => {
      this._session.set(session);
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
   * Returns `true` if the current authenticated user holds the specified role.
   */
  hasRole(role: string): boolean {
    const normalized = role.trim().toUpperCase();
    if (!normalized) {
      return false;
    }
    return this._userRoles().includes(normalized);
  }

  /**
   * Returns `true` if the current authenticated user holds at least one of the specified roles.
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
          .select('id, email, full_name, role_id, is_active, created_at, assigned_processes')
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
      if (rawUser.is_active !== true) {
        this._currentUser.set(null);
        this._userRoles.set([]);
        return {
          ...rawUser,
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

  /** Signs the current user out and navigates to the login page. */
  async signOut(): Promise<void> {
    await this.terminateSession();
    await this.router.navigate(['/login']);
  }
}
