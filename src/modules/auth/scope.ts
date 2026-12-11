import { Role } from "@prisma/client";

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  employeeId: string | null;
  departmentId: string | null;
  managerId: string | null;
  headedDepartmentIds: string[];
}

export type AccessScope = "all" | "team" | "directory" | "own" | "none";

export type ScopedResource =
  "employees" | "employees_sensitive" | "attendance" | "leave";

export const SENSITIVE_EMPLOYEE_FIELDS = [
  "baseSalary",
  "currency",
  "nid",
  "personalPhone",
  "personalEmail",
  "homeAddress",
  "emergencyContactName",
  "emergencyContactPhone",
] as const;

/**
 * Safe public directory projection for `"directory"` scope.
 */
export const DIRECTORY_EMPLOYEE_SELECT = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  workEmail: true,
  status: true,
  department: {
    select: {
      id: true,
      name: true,
    },
  },
  designation: {
    select: {
      id: true,
      title: true,
      grade: true,
    },
  },
} as const;

export function getAccessScope(
  actor: AuthUser,
  resource: ScopedResource,
): AccessScope {
  if (actor.role === Role.SUPER_ADMIN || actor.role === Role.HR_ADMIN) {
    return "all";
  }

  if (actor.role === Role.MANAGER) {
    switch (resource) {
      case "employees":
      case "attendance":
      case "leave":
        return "team";
      case "employees_sensitive":
        return "own";
    }
  }

  switch (resource) {
    case "employees":
      return "directory";
    case "employees_sensitive":
    case "attendance":
    case "leave":
      return "own";
  }
}

export interface TargetEmployeeContext {
  id: string;
  departmentId: string;
  managerId: string | null;
}

export function isInManagersTeam(
  actor: AuthUser,
  target: TargetEmployeeContext,
): boolean {
  if (!actor.employeeId) {
    return false;
  }
  if (target.managerId === actor.employeeId) {
    return true;
  }
  return actor.headedDepartmentIds.includes(target.departmentId);
}

export function canAccessEmployeeRecord(
  actor: AuthUser,
  target: TargetEmployeeContext,
): Exclude<AccessScope, "none"> {
  if (actor.role === Role.SUPER_ADMIN || actor.role === Role.HR_ADMIN) {
    return "all";
  }
  if (actor.employeeId && actor.employeeId === target.id) {
    return "own";
  }
  if (actor.role === Role.MANAGER && isInManagersTeam(actor, target)) {
    return "team";
  }
  return "directory";
}

export function canViewSensitiveEmployeeFields(
  actor: AuthUser,
  targetEmployeeId: string,
): boolean {
  if (actor.role === Role.SUPER_ADMIN || actor.role === Role.HR_ADMIN) {
    return true;
  }
  return actor.employeeId !== null && actor.employeeId === targetEmployeeId;
}

export function stripSensitiveEmployeeFields<
  T extends { id: string } & Partial<
    Record<(typeof SENSITIVE_EMPLOYEE_FIELDS)[number], unknown>
  >,
>(actor: AuthUser, employee: T): T {
  if (canViewSensitiveEmployeeFields(actor, employee.id)) {
    return employee;
  }

  const sanitized = { ...employee };
  for (const field of SENSITIVE_EMPLOYEE_FIELDS) {
    delete sanitized[field];
  }
  return sanitized;
}

export interface LeaveApprovalTarget {
  employeeId: string;
  assignedApproverId: string | null;
  hrReviewerId?: string | null;
}

/**
 * Enforces PRD/AUTH rules for leave approval:
 * - Actor can NEVER approve their own leave request.
 * - Stage 1 (HR): HR_ADMIN or SUPER_ADMIN override.
 * - Stage 2 (Manager): actor must be the request's assignedApproverId, or SUPER_ADMIN override.
 */
export function canApproveLeaveRequest(
  actor: AuthUser,
  stage: "hr" | "manager",
  request: LeaveApprovalTarget,
): boolean {
  if (actor.employeeId && actor.employeeId === request.employeeId) {
    return false;
  }
  if (stage === "manager" && actor.id === request.hrReviewerId) {
    return false;
  }

  if (actor.role === Role.SUPER_ADMIN) {
    return true;
  }

  if (stage === "hr") {
    return actor.role === Role.HR_ADMIN;
  }

  return (
    actor.role === Role.MANAGER &&
    actor.employeeId !== null &&
    request.assignedApproverId === actor.employeeId
  );
}
