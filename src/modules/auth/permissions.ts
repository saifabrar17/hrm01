import { Role } from "@prisma/client";

export const ALL_PERMISSIONS = [
  "users:read",
  "users:manage",
  "users:create_for_employee",
  "users:deactivate",
  "users:reset_password",
  "settings:manage_global",
  "settings:manage_hr_policy",
  "audit:read_all",
  "audit:read_hr",
  "departments:read",
  "departments:write",
  "employees:read",
  "employees:read_sensitive",
  "employees:write",
  "attendance:checkin",
  "attendance:read",
  "attendance:override",
  "leave:apply",
  "leave:read",
  "leave:approve_hr",
  "leave:approve_manager",
  "leave:policy_write",
  "holidays:manage",
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

/**
 * Single source-of-truth Role -> Permission mapping.
 * SUPER_ADMIN holds every permission.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  [Role.SUPER_ADMIN]: ALL_PERMISSIONS,
  [Role.HR_ADMIN]: [
    "users:read",
    "users:create_for_employee",
    "users:deactivate",
    "users:reset_password",
    "settings:manage_hr_policy",
    "audit:read_hr",
    "departments:read",
    "departments:write",
    "employees:read",
    "employees:read_sensitive",
    "employees:write",
    "attendance:checkin",
    "attendance:read",
    "attendance:override",
    "leave:apply",
    "leave:read",
    "leave:approve_hr",
    "leave:policy_write",
    "holidays:manage",
  ],
  [Role.MANAGER]: [
    "departments:read",
    "employees:read",
    "employees:read_sensitive",
    "attendance:checkin",
    "attendance:read",
    "leave:apply",
    "leave:read",
    "leave:approve_manager",
  ],
  [Role.EMPLOYEE]: [
    "departments:read",
    "employees:read",
    "employees:read_sensitive",
    "attendance:checkin",
    "attendance:read",
    "leave:apply",
    "leave:read",
  ],
};

const ROLE_PERMISSION_SETS: Record<Role, ReadonlySet<Permission>> = {
  [Role.SUPER_ADMIN]: new Set(ROLE_PERMISSIONS[Role.SUPER_ADMIN]),
  [Role.HR_ADMIN]: new Set(ROLE_PERMISSIONS[Role.HR_ADMIN]),
  [Role.MANAGER]: new Set(ROLE_PERMISSIONS[Role.MANAGER]),
  [Role.EMPLOYEE]: new Set(ROLE_PERMISSIONS[Role.EMPLOYEE]),
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSION_SETS[role]?.has(permission) ?? false;
}

/**
 * HR_ADMIN may create, deactivate, or reset passwords only for EMPLOYEE and MANAGER accounts.
 * Only SUPER_ADMIN can grant or manage HR_ADMIN or SUPER_ADMIN accounts.
 */
export function canManageTargetRole(
  actorRole: Role,
  targetRole: Role,
): boolean {
  if (actorRole === Role.SUPER_ADMIN) {
    return true;
  }
  if (actorRole === Role.HR_ADMIN) {
    return targetRole === Role.EMPLOYEE || targetRole === Role.MANAGER;
  }
  return false;
}
