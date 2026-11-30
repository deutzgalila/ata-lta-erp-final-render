import { useSessionStore, type UserProfile } from './session';

export const DEPARTMENTS = [
  'Management',
  'Accounting',
  'Operations',
  'Documentation',
  'HR',
] as const;

export type CanonicalDepartment = (typeof DEPARTMENTS)[number];

/**
 * Master catalog of 52 concrete and wildcard permission keys.
 * Frozen at docs/api-contracts/rbac-matrix.md (Contract Version 2.0.0).
 */
export const PERMISSION_KEYS = [
  'approve_change:*',
  'approve_change:disbursements',
  'approve_change:invoices',
  'approve_change:tasks',
  'audit:view_all',
  'billing:delete',
  'billing:edit',
  'billing:edit_client_address',
  'billing:mark_paid',
  'billing:payments',
  'billing:request',
  'billing:templates',
  'billing:view',
  'bypass_review:*',
  'bypass_review:tasks',
  'clients:edit',
  'clients:view',
  'disbursement:approve',
  'disbursement:create',
  'disbursement:edit',
  'disbursement:mark_released',
  'disbursement:request',
  'disbursement:view',
  'dms:delete',
  'dms:edit',
  'dms:handover',
  'dms:view',
  'notifications:view',
  'reports:view',
  'retainers:edit',
  'retainers:use',
  'timelog:create',
  'timelog:edit_all',
  'timelog:edit_own',
  'timelog:view',
  'transmittal:approve',
  'transmittal:create',
  'transmittal:delete',
  'transmittal:edit',
  'transmittal:mark',
  'transmittal:request',
  'transmittal:view',
  'users:manage',
  'users:view',
  'workflow:edit',
  'workflow:phase_transition',
  'workflow:qa_review',
  'workflow:task_add',
  'workflow:task_approve',
  'workflow:task_upload',
  'workflow:transition_request',
  'workflow:view',
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

/**
 * Check whether a granted permission set satisfies a required permission key.
 * Wildcard semantics (matching backend hasPermission in backend/src/lib/permissions.js):
 * - If required is in granted, return true.
 * - Split required on ':'; if 2 parts, check `<prefix>:*` in granted.
 */
export function hasPermission(
  granted: ReadonlySet<string> | readonly string[] | string[],
  required: PermissionKey | string
): boolean {
  const set = granted instanceof Set ? granted : new Set(granted);
  if (set.has(required)) return true;

  const parts = required.split(':');
  if (parts.length === 2 && parts[0]) {
    const wildcard = `${parts[0]}:*`;
    if (set.has(wildcard)) return true;
  }

  return false;
}

/**
 * Hook to test if current session has the given permission.
 * Contract frozen per Spec §3.3: `(key: string) => boolean`.
 */
export function usePermission(key: PermissionKey | string): boolean {
  const permissions = useSessionStore((state) => state.permissions);
  return hasPermission(permissions, key);
}

type RoleDeptProfile = Pick<UserProfile, 'role' | 'departments'> | null | undefined;

/**
 * Case-insensitive Admin role check (mirrors backend isAdminUser).
 */
export function isAdminUser(user: RoleDeptProfile): boolean {
  return Boolean(user && String(user.role || '').trim().toLowerCase() === 'admin');
}

/**
 * Resolve a user's canonical effective departments by unifying explicit
 * `departments` assignments with any legacy role equivalent (e.g. Manager -> Management).
 * Unknown or non-department roles (e.g. 'Staff', 'Admin') are ignored.
 */
export function getEffectiveDepartments(user: RoleDeptProfile): CanonicalDepartment[] {
  if (!user) return [];
  const effective: CanonicalDepartment[] = [];
  const addCanonical = (val: unknown) => {
    if (!val) return;
    const trimmed = String(val).trim();
    if (!trimmed) return;
    const mapped = trimmed.toLowerCase() === 'manager' ? 'Management' : trimmed;
    const matched = DEPARTMENTS.find((d) => d.toLowerCase() === mapped.toLowerCase());
    if (matched && !effective.includes(matched)) {
      effective.push(matched);
    }
  };

  if (Array.isArray(user.departments)) {
    user.departments.forEach(addCanonical);
  }
  addCanonical(user.role);
  return effective;
}

/**
 * Check whether a user belongs to the given canonical department (via departments[] or legacy role).
 */
export function hasDepartment(user: RoleDeptProfile, departmentName: string): boolean {
  if (!user || !departmentName) return false;
  const target = String(departmentName).trim().toLowerCase();
  return getEffectiveDepartments(user).some((d) => d.toLowerCase() === target);
}

/**
 * True ONLY when a non-Admin user's sole effective department is Accounting.
 * Multi-department users (e.g. Accounting + Documentation + Operations) unify permissions
 * across departments and are NOT treated as Accounting-only.
 */
export function isAccountingOnlyUser(user: RoleDeptProfile): boolean {
  if (!user || isAdminUser(user)) return false;
  const depts = getEffectiveDepartments(user);
  return depts.length === 1 && depts[0] === 'Accounting';
}

/**
 * True ONLY when a non-Admin user's sole effective department is Documentation.
 * Multi-department users (e.g. Documentation + Operations) unify permissions
 * across departments and are NOT treated as Documentation-only.
 */
export function isDocumentationOnlyUser(user: RoleDeptProfile): boolean {
  if (!user || isAdminUser(user)) return false;
  const depts = getEffectiveDepartments(user);
  return depts.length === 1 && depts[0] === 'Documentation';
}
