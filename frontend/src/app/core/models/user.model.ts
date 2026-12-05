/**
 * Domain models for the Users & Roles.
 * These interfaces mirror the public.roles and public.users tables in Supabase.
 */

/** Represents a row in the public.roles table. */
export interface Role {
  id: number;
  name: 'ADMIN' | 'EDITOR' | 'REVIEWER' | 'APPROVER' | 'READER';
  description: string | null;
  created_at: string;
}

/** Represents a row from the public.user_roles join table with nested role details. */
export interface UserRoleRelation {
  role_id?: number;
  roles?: Pick<Role, 'id' | 'name'> | Pick<Role, 'id' | 'name'>[] | null;
}

/** Priority order used when determining a primary display/fallback role. */
export const ROLE_PRIORITY: readonly string[] = [
  'ADMIN',
  'APPROVER',
  'REVIEWER',
  'EDITOR',
  'READER',
];

/** Maps internal database role codes to their Spanish UI labels. */
export const ROLE_LABELS_ES: Record<string, string> = {
  ADMIN: 'Administrador',
  APPROVER: 'Aprobador',
  REVIEWER: 'Revisor',
  EDITOR: 'Editor',
  READER: 'Lector',
};

/**
 * Represents a row in the public.users table.
 * Includes optional multi-role `user_roles` relations, normalized `roleNames`,
 * and the legacy single `roles` join for backward compatibility.
 */
export interface User {
  id: string;
  email: string;
  full_name: string;
  role_id: number | null;
  /** Process areas assigned to the user for document visibility and reading obligations. */
  assigned_processes?: string[];
  /** Legacy single process fallback when assigned_processes is not populated. */
  process_area?: string | null;
  is_active: boolean;
  created_at: string;
  /** UTC ISO timestamp recording when the user accepted Terms & Conditions. */
  terms_accepted_at?: string | null;
  /** Accepted Terms & Conditions version identifier (e.g. '1.0'). */
  terms_version?: string | null;
  /** Whether the user has completed or dismissed the interactive onboarding tour. */
  has_completed_onboarding?: boolean;
  /** Legacy nested role object returned by the Supabase single-role join. */
  roles?: Role | null;
  /** Multi-role relations joined from public.user_roles(role_id, roles(id, name)). */
  user_roles?: UserRoleRelation[] | null;
  /** Normalized, deduplicated, priority-sorted role names derived from user_roles. */
  roleNames?: string[];
}

/** Joined role relation returned by Supabase PostgREST queries (object, array, or null). */
export type RoleRelation = Pick<Role, 'name'> | Pick<Role, 'name'>[] | null | undefined;

/** Accepted inputs for extracting normalized role names from User or PostgREST payloads. */
export type RoleSource =
  | {
      user_roles?: UserRoleRelation[] | null;
      roles?: RoleRelation | Role | null;
      roleNames?: string[];
    }
  | RoleRelation
  | null
  | undefined;

function collectRoleRelationNames(roles: RoleRelation, target: Set<string>): void {
  if (!roles) {
    return;
  }
  const items = Array.isArray(roles) ? roles : [roles];
  for (const item of items) {
    const normalized = item?.name?.trim().toUpperCase();
    if (normalized) {
      target.add(normalized);
    }
  }
}

/**
 * Extracts all unique, normalized role names from `user_roles` (falling back to
 * `roleNames` or the legacy single `roles` relation) ordered by `ROLE_PRIORITY`.
 */
export function extractRoleNames(source: RoleSource): string[] {
  if (!source) {
    return [];
  }

  const uniqueRoles = new Set<string>();

  if (Array.isArray(source)) {
    collectRoleRelationNames(source, uniqueRoles);
  } else {
    if ('user_roles' in source && Array.isArray(source.user_roles)) {
      for (const relation of source.user_roles) {
        collectRoleRelationNames(relation?.roles, uniqueRoles);
      }
    }

    if (uniqueRoles.size === 0 && 'roleNames' in source && Array.isArray(source.roleNames)) {
      for (const roleName of source.roleNames) {
        const normalized = roleName?.trim().toUpperCase();
        if (normalized) {
          uniqueRoles.add(normalized);
        }
      }
    }

    if (uniqueRoles.size === 0 && 'roles' in source && source.roles) {
      collectRoleRelationNames(source.roles, uniqueRoles);
    }

    if (uniqueRoles.size === 0 && 'name' in source && typeof source.name === 'string') {
      collectRoleRelationNames(source, uniqueRoles);
    }
  }

  return Array.from(uniqueRoles).sort((a, b) => {
    const indexA = ROLE_PRIORITY.indexOf(a);
    const indexB = ROLE_PRIORITY.indexOf(b);
    const rankA = indexA === -1 ? ROLE_PRIORITY.length : indexA;
    const rankB = indexB === -1 ? ROLE_PRIORITY.length : indexB;
    return rankA !== rankB ? rankA - rankB : a.localeCompare(b);
  });
}

/**
 * Extracts the highest-priority role name from a User profile or joined relation
 * (`ADMIN` > `APPROVER` > `REVIEWER` > `EDITOR` > `READER`).
 */
export function extractRoleName(source: RoleSource): string | null {
  return extractRoleNames(source)[0] ?? null;
}

/**
 * Returns true when the given role source includes the `READER` role.
 */
export function hasReaderRole(source: RoleSource): boolean {
  return extractRoleNames(source).includes('READER');
}

/**
 * Resolves all unique, trimmed process codes assigned to a user, combining
 * `assigned_processes` and the legacy `process_area` fallback column.
 */
export function resolveUserProcesses(
  user: Pick<User, 'assigned_processes' | 'process_area'> | null | undefined,
): string[] {
  if (!user) {
    return [];
  }

  const seen = new Set<string>();
  const resolved: string[] = [];

  for (const raw of user.assigned_processes ?? []) {
    const trimmed = raw?.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      resolved.push(trimmed);
    }
  }

  const legacy = user.process_area?.trim();
  if (legacy && !seen.has(legacy.toLowerCase())) {
    resolved.push(legacy);
  }

  return resolved;
}

/**
 * Translates an internal role code (e.g. 'ADMIN') into its Spanish UI label.
 */
export function formatRoleLabel(roleName: string | null | undefined): string {
  const normalized = roleName?.trim().toUpperCase();
  if (!normalized) {
    return 'Usuario';
  }
  return ROLE_LABELS_ES[normalized] ?? roleName!.trim();
}

/**
 * Extracts unique numeric role IDs from `user_roles` (falling back to
 * legacy `role_id` or `roles.id` when `user_roles` is absent or empty).
 */
export function extractRoleIds(
  user: Pick<User, 'user_roles' | 'role_id' | 'roles'> | null | undefined,
): number[] {
  if (!user) {
    return [];
  }

  const uniqueIds = new Set<number>();

  if (Array.isArray(user.user_roles)) {
    for (const relation of user.user_roles) {
      if (typeof relation?.role_id === 'number' && Number.isFinite(relation.role_id)) {
        uniqueIds.add(relation.role_id);
        continue;
      }
      const relRoles = relation?.roles;
      const items = Array.isArray(relRoles) ? relRoles : relRoles ? [relRoles] : [];
      for (const item of items) {
        if (typeof item?.id === 'number' && Number.isFinite(item.id)) {
          uniqueIds.add(item.id);
        }
      }
    }
  }

  if (uniqueIds.size === 0) {
    if (typeof user.role_id === 'number' && Number.isFinite(user.role_id)) {
      uniqueIds.add(user.role_id);
    } else if (typeof user.roles?.id === 'number' && Number.isFinite(user.roles.id)) {
      uniqueIds.add(user.roles.id);
    }
  }

  return Array.from(uniqueIds);
}

/**
 * Payload for creating a new user.
 * `password` is required on creation but omitted on update flows.
 */
export interface CreateUserPayload {
  email: string;
  password?: string;
  full_name: string;
  role_ids: number[];
  role_id?: number;
  assigned_processes?: string[];
}

/**
 * Payload for updating an existing user.
 */
export interface UpdateUserPayload {
  full_name: string;
  role_ids: number[];
  role_id?: number;
  assigned_processes?: string[];
}
