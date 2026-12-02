import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import {
  AuthService,
  PASSWORD_RESET_GENERIC_ERROR_MESSAGE,
  PASSWORD_RESET_NETWORK_ERROR_MESSAGE,
  PASSWORD_RESET_RATE_LIMIT_MESSAGE,
} from './auth.service';
import { supabase } from '../supabase/supabase.client';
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
      'id, email, full_name, role_id, is_active, created_at, assigned_processes',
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
});
