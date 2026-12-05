import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import {
  AuthService,
  PASSWORD_RESET_GENERIC_ERROR_MESSAGE,
  PASSWORD_RESET_NETWORK_ERROR_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
  PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE,
  PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE,
  PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE,
  PASSWORD_UPDATE_WEAK_PASSWORD_MESSAGE,
  TERMS_ACCEPTANCE_ERROR_MESSAGE,
} from './auth.service';
import { CURRENT_TERMS_VERSION } from '../../shared/constants/terms-and-privacy.constants';
import { supabase, parseAuthUrlState } from '../supabase/supabase.client';
import { extractRoleName, extractRoleNames, formatRoleLabel } from '../models/user.model';

describe('AuthService & Multi-Role Helpers', () => {
  let service: AuthService;
  let router: Router;

  const mockSession = {
    access_token: 'fake-token',
    token_type: 'bearer',
    expires_in: 3600,
    refresh_token: 'fake-refresh',
    user: {
      id: 'usr-123',
      email: 'usuario@empresa.com',
      app_metadata: {},
      user_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    },
  } as unknown as Session;

  interface TableMockResponses {
    users?: { data: unknown; error?: unknown };
    user_roles?: { data: unknown; error?: unknown };
    roles?: { data: unknown; error?: unknown };
  }

  function mockSupabaseTables(responses: TableMockResponses) {
    const usersSelectSpy = vi.fn().mockImplementation(() => ({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: responses.users?.data ?? null,
          error: responses.users?.error ?? null,
        }),
      }),
    }));

    const userRolesSelectSpy = vi.fn().mockImplementation(() => ({
      eq: vi.fn().mockResolvedValue({
        data: responses.user_roles?.data ?? [],
        error: responses.user_roles?.error ?? null,
      }),
    }));

    const rolesSelectSpy = vi.fn().mockImplementation(() => ({
      eq: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({
          data: responses.roles?.data ?? null,
          error: responses.roles?.error ?? null,
        }),
      }),
    }));

    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation((table: string) => {
      if (table === 'users') {
        return { select: usersSelectSpy } as never;
      }
      if (table === 'user_roles') {
        return { select: userRolesSelectSpy } as never;
      }
      if (table === 'roles') {
        return { select: rolesSelectSpy } as never;
      }
      return { select: vi.fn() } as never;
    });

    return { fromSpy, usersSelectSpy, userRolesSelectSpy, rolesSelectSpy };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
      data: { session: mockSession },
      error: null,
    });
    vi.spyOn(supabase.auth, 'onAuthStateChange').mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn(), id: 'sub-1', callback: vi.fn() } },
    } as never);
    vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null });

    TestBed.configureTestingModule({
      providers: [provideRouter([])],
    });
    service = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  describe('extractRoleNames / extractRoleName / formatRoleLabel', () => {
    it('should extract unique priority-sorted role names from user_roles', () => {
      const roles = extractRoleNames({
        user_roles: [
          { role_id: 5, roles: { id: 5, name: 'READER' } },
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
        ],
      });

      expect(roles).toEqual(['APPROVER', 'REVIEWER', 'READER']);
      expect(
        extractRoleName({
          user_roles: [
            { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
            { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
          ],
        }),
      ).toBe('APPROVER');
    });

    it('should fall back to legacy roles relation when user_roles is absent or empty', () => {
      expect(extractRoleNames({ user_roles: [], roles: { name: 'EDITOR' } as never })).toEqual([
        'EDITOR',
      ]);
      expect(extractRoleNames({ name: 'ADMIN' })).toEqual(['ADMIN']);
      expect(extractRoleNames(null)).toEqual([]);
    });

    it('should map roles to Spanish labels with fallback', () => {
      expect(formatRoleLabel('ADMIN')).toBe('Administrador');
      expect(formatRoleLabel('APPROVER')).toBe('Aprobador');
      expect(formatRoleLabel('REVIEWER')).toBe('Revisor');
      expect(formatRoleLabel('EDITOR')).toBe('Editor');
      expect(formatRoleLabel('READER')).toBe('Lector');
      expect(formatRoleLabel(null)).toBe('Usuario');
    });
  });

  it('should load profile and multiple roles using separate unambiguous queries', async () => {
    const { usersSelectSpy, userRolesSelectSpy } = mockSupabaseTables({
      users: {
        data: {
          id: 'usr-123',
          email: 'usuario@empresa.com',
          full_name: 'María López',
          role_id: 3,
          is_active: true,
          created_at: '2026-11-20T10:00:00Z',
          assigned_processes: ['calidad'],
        },
      },
      user_roles: {
        data: [
          { role_id: 3, roles: { id: 3, name: 'REVIEWER' } },
          { role_id: 4, roles: { id: 4, name: 'APPROVER' } },
        ],
      },
    });

    const profile = await service.getCurrentUserProfile();

    expect(usersSelectSpy).toHaveBeenCalledWith(
      'id, email, full_name, role_id, is_active, created_at, assigned_processes, terms_accepted_at, terms_version, has_completed_onboarding',
    );
    expect(userRolesSelectSpy).toHaveBeenCalledWith('role_id, roles(id, name)');
    expect(profile?.roleNames).toEqual(['APPROVER', 'REVIEWER']);
    expect(profile?.user_roles).toHaveLength(2);
    expect(service.userRoles()).toEqual(['APPROVER', 'REVIEWER']);
    expect(service.userRole()).toBe('APPROVER');
    expect(service.currentUser()?.id).toBe('usr-123');
    expect(service.hasRole('reviewer')).toBe(true);
    expect(service.hasRole('APPROVER')).toBe(true);
    expect(service.hasRole('ADMIN')).toBe(false);
    expect(service.hasAnyRole(['ADMIN', 'REVIEWER'])).toBe(true);
    expect(service.hasAnyRole(['ADMIN', 'EDITOR'])).toBe(false);
  });

  it('should gracefully fall back to public.roles when user_roles query errors or returns empty', async () => {
    mockSupabaseTables({
      users: {
        data: {
          id: 'usr-123',
          email: 'admin@empresa.com',
          full_name: 'Carlos Gómez',
          role_id: 1,
          is_active: true,
          created_at: '2026-11-20T10:00:00Z',
          assigned_processes: [],
        },
      },
      user_roles: {
        data: null,
        error: { message: 'Temporary RLS or table failure' },
      },
      roles: {
        data: { id: 1, name: 'ADMIN', description: 'Administrador', created_at: '' },
      },
    });

    const profile = await service.getCurrentUserProfile();

    expect(profile?.roleNames).toEqual(['ADMIN']);
    expect(profile?.roles?.name).toBe('ADMIN');
    expect(service.userRoles()).toEqual(['ADMIN']);
    expect(service.userRole()).toBe('ADMIN');
    expect(service.hasRole('ADMIN')).toBe(true);
  });

  it('should support single-role users via getUserRoles and legacy getUserRole', async () => {
    mockSupabaseTables({
      user_roles: {
        data: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
      },
    });

    const roles = await service.getUserRoles();
    expect(roles).toEqual(['ADMIN']);
    expect(await service.getUserRole()).toBe('ADMIN');
    expect(service.hasRole('ADMIN')).toBe(true);
  });

  it('should return empty roles when there is no active session', async () => {
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({
      data: { session: null },
      error: null,
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideRouter([])],
    });
    const unauthService = TestBed.inject(AuthService);

    expect(await unauthService.getUserRoles()).toEqual([]);
    expect(await unauthService.getUserRole()).toBeNull();
    expect(unauthService.hasAnyRole(['ADMIN'])).toBe(false);
  });

  it('should clear session, userRoles, userRole, and currentUser on signOut', async () => {
    mockSupabaseTables({
      users: {
        data: {
          id: 'usr-123',
          email: 'usuario@empresa.com',
          full_name: 'María López',
          role_id: 1,
          is_active: true,
          created_at: '',
        },
      },
      user_roles: {
        data: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
      },
    });

    await service.getCurrentUserProfile();
    expect(service.userRoles()).toEqual(['ADMIN']);

    await service.signOut();

    expect(service.session()).toBeNull();
    expect(service.userRoles()).toEqual([]);
    expect(service.userRole()).toBeNull();
    expect(service.currentUser()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
  });

  describe('signIn active status verification', () => {
    it('should retain session and load profile when user is active', async () => {
      vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
        data: { session: mockSession, user: mockSession.user },
        error: null,
      } as never);
      const signOutSpy = vi.spyOn(supabase.auth, 'signOut');

      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 1,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
          },
        },
        user_roles: {
          data: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
        },
      });

      const result = await service.signIn('usuario@empresa.com', 'secret123');

      expect(result.session).toBe(mockSession);
      expect(result.error).toBeNull();
      expect(result.inactiveAccount).toBeUndefined();
      expect(signOutSpy).not.toHaveBeenCalled();
      expect(service.isAuthenticated()).toBe(true);
      expect(service.currentUser()?.is_active).toBe(true);
      expect(service.userRoles()).toEqual(['ADMIN']);
    });

    it('should sign out immediately and flag inactiveAccount when is_active is false', async () => {
      vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
        data: { session: mockSession, user: mockSession.user },
        error: null,
      } as never);
      const signOutSpy = vi.spyOn(supabase.auth, 'signOut').mockResolvedValueOnce({ error: null });

      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'inactivo@empresa.com',
            full_name: 'Usuario Inactivo',
            role_id: 5,
            is_active: false,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: [],
          },
        },
        user_roles: {
          data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }],
        },
      });

      const result = await service.signIn('inactivo@empresa.com', 'secret123');

      expect(signOutSpy).toHaveBeenCalledOnce();
      expect(result).toEqual({
        session: null,
        error: null,
        inactiveAccount: true,
        reason: 'INACTIVE_ACCOUNT',
      });
      expect(service.session()).toBeNull();
      expect(service.isAuthenticated()).toBe(false);
      expect(service.currentUser()).toBeNull();
      expect(service.userRoles()).toEqual([]);
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('should sign out and flag inactiveAccount when profile query fails or returns null', async () => {
      vi.spyOn(supabase.auth, 'signInWithPassword').mockResolvedValueOnce({
        data: { session: mockSession, user: mockSession.user },
        error: null,
      } as never);
      const signOutSpy = vi.spyOn(supabase.auth, 'signOut').mockResolvedValueOnce({ error: null });

      mockSupabaseTables({
        users: {
          data: null,
          error: { message: 'Row not found' },
        },
      });

      const result = await service.signIn('sinperfil@empresa.com', 'secret123');

      expect(signOutSpy).toHaveBeenCalledOnce();
      expect(result).toEqual({
        session: null,
        error: null,
        inactiveAccount: true,
        reason: 'INACTIVE_ACCOUNT',
      });
      expect(service.session()).toBeNull();
      expect(service.currentUser()).toBeNull();
    });

    it('should refresh cached profile and clear cached roles when account is deactivated', async () => {
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 1,
            is_active: true,
            created_at: '',
            assigned_processes: ['calidad'],
          },
        },
        user_roles: {
          data: [{ role_id: 1, roles: { id: 1, name: 'ADMIN' } }],
        },
      });

      const activeProfile = await service.getCurrentUserProfile();
      expect(activeProfile?.is_active).toBe(true);
      expect(service.userRoles()).toEqual(['ADMIN']);

      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 1,
            is_active: false,
            created_at: '',
            assigned_processes: ['calidad'],
          },
        },
      });

      const refreshed = await service.getCurrentUserProfile(true);
      expect(refreshed?.is_active).toBe(false);
      expect(service.currentUser()).toBeNull();
      expect(service.userRoles()).toEqual([]);
    });
  });

  describe('requestPasswordReset', () => {
    it('should normalize email to trimmed lowercase and pass /reset-password redirectTo URL', async () => {
      const resetSpy = vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValueOnce({
        data: {},
        error: null,
      });

      await service.requestPasswordReset('  Usuario.Lab@Empresa.COM  ');

      expect(resetSpy).toHaveBeenCalledOnce();
      expect(resetSpy).toHaveBeenCalledWith('usuario.lab@empresa.com', {
        redirectTo: `${window.location.origin}/reset-password`,
      });
    });

    it('should silently succeed without enumerating accounts when Supabase returns user not found', async () => {
      vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValueOnce({
        data: null,
        error: { message: 'User not found', status: 400 } as never,
      });

      await expect(service.requestPasswordReset('desconocido@empresa.com')).resolves.toBeUndefined();
    });

    it('should throw Spanish rate-limit message on HTTP 429 or throttle error', async () => {
      vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValueOnce({
        data: null,
        error: {
          message: 'For security purposes, you can only request this after 60 seconds.',
          status: 429,
          code: 'over_email_send_rate_limit',
        } as never,
      });

      await expect(service.requestPasswordReset('usuario@empresa.com')).rejects.toThrow(
        PASSWORD_RESET_RATE_LIMIT_MESSAGE,
      );
    });

    it('should throw Spanish network error message when fetch rejects or fails', async () => {
      vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockRejectedValueOnce(
        new TypeError('Failed to fetch'),
      );

      await expect(service.requestPasswordReset('usuario@empresa.com')).rejects.toThrow(
        PASSWORD_RESET_NETWORK_ERROR_MESSAGE,
      );
    });

    it('should throw generic Spanish error message for unexpected auth errors', async () => {
      vi.spyOn(supabase.auth, 'resetPasswordForEmail').mockResolvedValueOnce({
        data: null,
        error: { message: 'Unexpected server error', status: 500 } as never,
      });

      await expect(service.requestPasswordReset('usuario@empresa.com')).rejects.toThrow(
        PASSWORD_RESET_GENERIC_ERROR_MESSAGE,
      );
    });
  });

  describe('verifyRecoverySession, updatePassword, and signOut(false)', () => {
    it('should parse initial auth URL errors and recovery parameters synchronously', () => {
      const recoveryHash = parseAuthUrlState('', '#access_token=abc&type=recovery');
      expect(recoveryHash.hasRecoveryParam).toBe(true);
      expect(recoveryHash.hasAuthError).toBe(false);

      const expiredUrl = parseAuthUrlState('?error=access_denied&error_code=otp_expired', '');
      expect(expiredUrl.hasAuthError).toBe(true);
      expect(expiredUrl.errorCode).toBe('otp_expired');
    });

    it('should return false immediately when URL query or hash contains error parameters', async () => {
      expect(
        await service.verifyRecoverySession('?error=access_denied&error_code=otp_expired', ''),
      ).toBe(false);
      expect(service.isPasswordRecoverySession()).toBe(false);

      expect(
        await service.verifyRecoverySession('', '#error=access_denied&error_code=otp_expired'),
      ).toBe(false);
      expect(service.isPasswordRecoverySession()).toBe(false);
    });

    it('should resolve PKCE code via getSession without manually double-calling exchangeCodeForSession', async () => {
      const exchangeSpy = vi.spyOn(supabase.auth, 'exchangeCodeForSession');

      const isValid = await service.verifyRecoverySession('?code=pkce-code-123', '');

      expect(exchangeSpy).not.toHaveBeenCalled();
      expect(isValid).toBe(true);
      expect(service.isPasswordRecoverySession()).toBe(true);
      expect(service.isPasswordRecovery()).toBe(true);
    });

    it('should return true after Supabase strips hash when getSession returns an active recovery session', async () => {
      const isValid = await service.verifyRecoverySession('', '');

      expect(isValid).toBe(true);
      expect(service.isPasswordRecoverySession()).toBe(true);
    });

    it('should latch PASSWORD_RECOVERY at startup, reject direct unauthenticated visits, and reset on signOut(false)', async () => {
      let authCallback: ((event: string, session: Session | null) => void) | undefined;
      vi.spyOn(supabase.auth, 'getSession').mockResolvedValue({
        data: { session: null },
        error: null,
      });
      vi.spyOn(supabase.auth, 'onAuthStateChange').mockImplementation(((cb: never) => {
        authCallback = cb;
        return {
          data: { subscription: { unsubscribe: vi.fn(), id: 'sub-rec', callback: cb } },
        };
      }) as never);

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({ providers: [provideRouter([])] });
      const recoveryService = TestBed.inject(AuthService);

      // Direct visit without PASSWORD_RECOVERY, session, or URL tokens must be rejected
      expect(await recoveryService.verifyRecoverySession('', '')).toBe(false);
      expect(recoveryService.isPasswordRecoverySession()).toBe(false);

      // Simulate PASSWORD_RECOVERY firing during app startup before ResetPasswordComponent mounts
      authCallback?.('PASSWORD_RECOVERY', mockSession);
      expect(recoveryService.isPasswordRecoverySession()).toBe(true);
      expect(await recoveryService.verifyRecoverySession('', '')).toBe(true);

      await recoveryService.signOut(false);
      expect(recoveryService.isPasswordRecoverySession()).toBe(false);
      expect(recoveryService.session()).toBeNull();
    });

    it('should call supabase.auth.updateUser({ password }) and resolve on success', async () => {
      const updateSpy = vi.spyOn(supabase.auth, 'updateUser').mockResolvedValueOnce({
        data: { user: mockSession.user },
        error: null,
      });

      await expect(service.updatePassword('NuevaClave123')).resolves.toBeUndefined();
      expect(updateSpy).toHaveBeenCalledWith({ password: 'NuevaClave123' });
    });

    it('should map Supabase updateUser errors to clear Spanish messages', async () => {
      vi.spyOn(supabase.auth, 'updateUser').mockResolvedValueOnce({
        data: { user: null },
        error: {
          message: 'New password should be different from the old password.',
          code: 'same_password',
        } as never,
      });
      await expect(service.updatePassword('ClaveAnterior1')).rejects.toThrow(
        PASSWORD_UPDATE_SAME_PASSWORD_MESSAGE,
      );

      vi.spyOn(supabase.auth, 'updateUser').mockResolvedValueOnce({
        data: { user: null },
        error: {
          message: 'Password should be at least 8 characters.',
          code: 'weak_password',
        } as never,
      });
      await expect(service.updatePassword('123')).rejects.toThrow(
        PASSWORD_UPDATE_WEAK_PASSWORD_MESSAGE,
      );

      vi.spyOn(supabase.auth, 'updateUser').mockResolvedValueOnce({
        data: { user: null },
        error: {
          message: 'Auth session missing!',
          status: 401,
          code: 'session_not_found',
        } as never,
      });
      await expect(service.updatePassword('NuevaClave123')).rejects.toThrow(
        PASSWORD_UPDATE_SESSION_EXPIRED_MESSAGE,
      );

      vi.spyOn(supabase.auth, 'updateUser').mockRejectedValueOnce(new Error('Unexpected'));
      await expect(service.updatePassword('NuevaClave123')).rejects.toThrow(
        PASSWORD_UPDATE_GENERIC_ERROR_MESSAGE,
      );
    });

    it('should sign out without navigating when redirectToLogin is false', async () => {
      const signOutSpy = vi.spyOn(supabase.auth, 'signOut').mockResolvedValue({ error: null });

      await service.signOut(false);

      expect(signOutSpy).toHaveBeenCalledOnce();
      expect(router.navigate).not.toHaveBeenCalled();
      expect(service.session()).toBeNull();
    });
  });

  describe('Terms & Conditions acceptance and requiresTermsAcceptance', () => {
    it('should compute requiresTermsAcceptance accurately for null, outdated, current, and recovery states', async () => {
      // Unaccepted user (terms_accepted_at null) -> required
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            terms_accepted_at: null,
            terms_version: null,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.requiresTermsAcceptance()).toBe(true);
      expect(service.termsAcceptedAt()).toBeNull();
      expect(service.termsAcceptedVersion()).toBeNull();

      // Outdated version ('0.9') -> required
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            terms_accepted_at: '2026-01-01T10:00:00Z',
            terms_version: '0.9',
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.requiresTermsAcceptance()).toBe(true);
      expect(service.termsAcceptedVersion()).toBe('0.9');

      // Current version -> not required
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            terms_accepted_at: '2026-12-01T10:00:00Z',
            terms_version: CURRENT_TERMS_VERSION,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.requiresTermsAcceptance()).toBe(false);
      expect(service.termsAcceptedAt()).toBe('2026-12-01T10:00:00Z');
      expect(service.termsAcceptedVersion()).toBe(CURRENT_TERMS_VERSION);
    });

    it('should persist terms via RPC, update in-memory user signals, and clear requiresTermsAcceptance', async () => {
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            terms_accepted_at: null,
            terms_version: null,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.requiresTermsAcceptance()).toBe(true);

      const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: {
          terms_accepted_at: '2026-12-01T23:55:00.000Z',
          terms_version: CURRENT_TERMS_VERSION,
        },
        error: null,
      } as never);

      await service.acceptTermsAndConditions();

      expect(rpcSpy).toHaveBeenCalledWith('accept_terms_and_conditions', {
        p_version: CURRENT_TERMS_VERSION,
      });
      expect(service.requiresTermsAcceptance()).toBe(false);
      expect(service.termsAcceptedAt()).toBe('2026-12-01T23:55:00.000Z');
      expect(service.termsAcceptedVersion()).toBe(CURRENT_TERMS_VERSION);
    });

    it('should keep requiresTermsAcceptance false during password recovery and map RPC errors to Spanish', async () => {
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            terms_accepted_at: null,
            terms_version: null,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.requiresTermsAcceptance()).toBe(true);

      // Verify password recovery session suppresses blocking terms modal
      await service.verifyRecoverySession('', '');
      expect(service.isPasswordRecoverySession()).toBe(true);
      expect(service.requiresTermsAcceptance()).toBe(false);

      vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: null,
        error: { message: 'RPC failure' },
      } as never);

      await expect(service.acceptTermsAndConditions()).rejects.toThrow(
        TERMS_ACCEPTANCE_ERROR_MESSAGE,
      );
    });
  });

  describe('Onboarding flag & completeOnboarding', () => {
    it('should default hasCompletedOnboarding to false when omitted or false and reflect true when loaded', async () => {
      // Omitted column -> defaults to false
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      const profileDefault = await service.getCurrentUserProfile(true);
      expect(profileDefault?.has_completed_onboarding).toBe(false);
      expect(service.hasCompletedOnboarding()).toBe(false);

      // Explicitly completed -> true
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            has_completed_onboarding: true,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      const profileCompleted = await service.getCurrentUserProfile(true);
      expect(profileCompleted?.has_completed_onboarding).toBe(true);
      expect(service.hasCompletedOnboarding()).toBe(true);
    });

    it('should call complete_onboarding RPC and update in-memory user signals immediately', async () => {
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            has_completed_onboarding: false,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      expect(service.hasCompletedOnboarding()).toBe(false);

      const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: { has_completed_onboarding: true },
        error: null,
      } as never);

      await service.completeOnboarding();

      expect(rpcSpy).toHaveBeenCalledWith('complete_onboarding');
      expect(service.currentUser()?.has_completed_onboarding).toBe(true);
      expect(service.hasCompletedOnboarding()).toBe(true);
    });

    it('should handle RPC errors and exceptions gracefully without crashing or flipping state', async () => {
      mockSupabaseTables({
        users: {
          data: {
            id: 'usr-123',
            email: 'usuario@empresa.com',
            full_name: 'María López',
            role_id: 5,
            is_active: true,
            created_at: '2026-11-20T10:00:00Z',
            assigned_processes: ['calidad'],
            has_completed_onboarding: false,
          },
        },
        user_roles: { data: [{ role_id: 5, roles: { id: 5, name: 'READER' } }] },
      });

      await service.getCurrentUserProfile(true);
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      vi.spyOn(supabase, 'rpc').mockResolvedValueOnce({
        data: null,
        error: { message: 'RPC error' },
      } as never);
      await expect(service.completeOnboarding()).resolves.toBeUndefined();
      expect(service.hasCompletedOnboarding()).toBe(false);
      expect(errorSpy).toHaveBeenCalled();

      vi.spyOn(supabase, 'rpc').mockRejectedValueOnce(new Error('Network offline'));
      await expect(service.completeOnboarding()).resolves.toBeUndefined();
      expect(service.hasCompletedOnboarding()).toBe(false);
    });
  });
});
