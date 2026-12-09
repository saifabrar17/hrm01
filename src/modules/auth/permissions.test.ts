import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSIONS,
  canManageTargetRole,
  hasPermission,
} from "@/modules/auth/permissions";

describe("permissions map", () => {
  it("grants SUPER_ADMIN every permission", () => {
    for (const permission of ALL_PERMISSIONS) {
      expect(hasPermission(Role.SUPER_ADMIN, permission)).toBe(true);
    }
  });

  it("grants HR_ADMIN HR permissions but not global admin permissions", () => {
    expect(hasPermission(Role.HR_ADMIN, "users:read")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "users:create_for_employee")).toBe(
      true,
    );
    expect(hasPermission(Role.HR_ADMIN, "users:deactivate")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "users:reset_password")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "settings:manage_hr_policy")).toBe(
      true,
    );
    expect(hasPermission(Role.HR_ADMIN, "audit:read_hr")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "leave:approve_hr")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "holidays:manage")).toBe(true);

    expect(hasPermission(Role.HR_ADMIN, "users:manage")).toBe(false);
    expect(hasPermission(Role.HR_ADMIN, "settings:manage_global")).toBe(false);
    expect(hasPermission(Role.HR_ADMIN, "audit:read_all")).toBe(false);
    expect(hasPermission(Role.HR_ADMIN, "leave:approve_manager")).toBe(false);
  });

  it("limits HR_ADMIN target user management to EMPLOYEE and MANAGER", () => {
    expect(canManageTargetRole(Role.HR_ADMIN, Role.EMPLOYEE)).toBe(true);
    expect(canManageTargetRole(Role.HR_ADMIN, Role.MANAGER)).toBe(true);
    expect(canManageTargetRole(Role.HR_ADMIN, Role.HR_ADMIN)).toBe(false);
    expect(canManageTargetRole(Role.HR_ADMIN, Role.SUPER_ADMIN)).toBe(false);

    expect(canManageTargetRole(Role.SUPER_ADMIN, Role.SUPER_ADMIN)).toBe(true);
    expect(canManageTargetRole(Role.SUPER_ADMIN, Role.HR_ADMIN)).toBe(true);
    expect(canManageTargetRole(Role.MANAGER, Role.EMPLOYEE)).toBe(false);
  });

  it("restricts MANAGER and EMPLOYEE appropriately", () => {
    expect(hasPermission(Role.MANAGER, "leave:approve_manager")).toBe(true);
    expect(hasPermission(Role.MANAGER, "leave:approve_hr")).toBe(false);
    expect(hasPermission(Role.MANAGER, "employees:write")).toBe(false);
    expect(hasPermission(Role.MANAGER, "holidays:manage")).toBe(false);
    expect(hasPermission(Role.MANAGER, "attendance:override")).toBe(false);

    expect(hasPermission(Role.EMPLOYEE, "leave:apply")).toBe(true);
    expect(hasPermission(Role.EMPLOYEE, "attendance:checkin")).toBe(true);
    expect(hasPermission(Role.EMPLOYEE, "leave:approve_manager")).toBe(false);
    expect(hasPermission(Role.EMPLOYEE, "departments:write")).toBe(false);
    expect(hasPermission(Role.EMPLOYEE, "holidays:manage")).toBe(false);
    expect(hasPermission(Role.EMPLOYEE, "attendance:override")).toBe(false);
  });

  it("grants holidays:manage to SUPER_ADMIN and HR_ADMIN only", () => {
    expect(hasPermission(Role.SUPER_ADMIN, "holidays:manage")).toBe(true);
    expect(hasPermission(Role.HR_ADMIN, "holidays:manage")).toBe(true);
    expect(hasPermission(Role.MANAGER, "holidays:manage")).toBe(false);
    expect(hasPermission(Role.EMPLOYEE, "holidays:manage")).toBe(false);
  });
});
