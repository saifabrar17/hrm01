import { Role } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";
import {
  canAccessEmployeeRecord,
  canApproveLeaveRequest,
  getAccessScope,
  stripSensitiveEmployeeFields,
  type AuthUser,
} from "@/modules/auth/scope";

const superAdmin: AuthUser = {
  id: "u-sa",
  email: "sa@hrm.local",
  role: Role.SUPER_ADMIN,
  employeeId: null,
  departmentId: null,
  managerId: null,
  headedDepartmentIds: [],
};

const hrAdmin: AuthUser = {
  id: "u-hr",
  email: "hr@hrm.local",
  role: Role.HR_ADMIN,
  employeeId: "emp-hr",
  departmentId: "dept-hr",
  managerId: null,
  headedDepartmentIds: [],
};

const manager: AuthUser = {
  id: "u-mgr",
  email: "mgr@hrm.local",
  role: Role.MANAGER,
  employeeId: "emp-mgr",
  departmentId: "dept-eng",
  managerId: null,
  headedDepartmentIds: ["dept-eng"],
};

const employee: AuthUser = {
  id: "u-emp",
  email: "emp@hrm.local",
  role: Role.EMPLOYEE,
  employeeId: "emp-1",
  departmentId: "dept-eng",
  managerId: "emp-mgr",
  headedDepartmentIds: [],
};

describe("scope & ownership helpers", () => {
  it("resolves resource scopes by role", () => {
    expect(getAccessScope(superAdmin, "employees")).toBe("all");
    expect(getAccessScope(hrAdmin, "employees_sensitive")).toBe("all");
    expect(getAccessScope(manager, "leave")).toBe("team");
    expect(getAccessScope(manager, "employees_sensitive")).toBe("own");
    expect(getAccessScope(employee, "employees")).toBe("directory");
    expect(getAccessScope(employee, "leave")).toBe("own");
  });

  it("determines access level for target employee records", () => {
    const teamReport = {
      id: "emp-1",
      departmentId: "dept-eng",
      managerId: "emp-mgr",
    };
    const otherDeptEmployee = {
      id: "emp-2",
      departmentId: "dept-fin",
      managerId: "emp-fin-mgr",
    };

    expect(canAccessEmployeeRecord(hrAdmin, otherDeptEmployee)).toBe("all");
    expect(canAccessEmployeeRecord(manager, teamReport)).toBe("team");
    expect(canAccessEmployeeRecord(manager, otherDeptEmployee)).toBe(
      "directory",
    );
    expect(canAccessEmployeeRecord(employee, teamReport)).toBe("own");
    expect(canAccessEmployeeRecord(employee, otherDeptEmployee)).toBe(
      "directory",
    );
  });

  it("strips sensitive PII and salary unless actor is admin or self", () => {
    const record = {
      id: "emp-1",
      firstName: "Amina",
      baseSalary: "80000.00",
      currency: "BDT",
      nid: "1234567890",
      personalPhone: "+8801700000000",
      homeAddress: "Dhaka",
    };

    expect(stripSensitiveEmployeeFields(hrAdmin, record).baseSalary).toBe(
      "80000.00",
    );
    expect(stripSensitiveEmployeeFields(employee, record).nid).toBe(
      "1234567890",
    );

    const managerView = stripSensitiveEmployeeFields(manager, record);
    expect(managerView.firstName).toBe("Amina");
    expect(managerView.baseSalary).toBeUndefined();
    expect(managerView.nid).toBeUndefined();
    expect(managerView.personalPhone).toBeUndefined();
    expect(managerView.homeAddress).toBeUndefined();
  });

  it("enforces leave approval rules (assignedApproverId & never own request)", () => {
    const empRequest = {
      employeeId: "emp-1",
      assignedApproverId: "emp-mgr",
    };
    const mgrOwnRequest = {
      employeeId: "emp-mgr",
      assignedApproverId: "emp-mgr",
    };
    const hrOwnRequest = {
      employeeId: "emp-hr",
      assignedApproverId: "emp-mgr",
    };

    expect(canApproveLeaveRequest(hrAdmin, "hr", empRequest)).toBe(true);
    expect(canApproveLeaveRequest(hrAdmin, "hr", hrOwnRequest)).toBe(false);
    expect(canApproveLeaveRequest(hrAdmin, "manager", empRequest)).toBe(false);

    expect(canApproveLeaveRequest(manager, "manager", empRequest)).toBe(true);
    expect(canApproveLeaveRequest(manager, "manager", mgrOwnRequest)).toBe(
      false,
    );
    expect(
      canApproveLeaveRequest(manager, "manager", {
        employeeId: "emp-2",
        assignedApproverId: "emp-other-mgr",
      }),
    ).toBe(false);

    expect(canApproveLeaveRequest(superAdmin, "manager", empRequest)).toBe(
      true,
    );
  });

  it("rejects open-redirect next URLs", () => {
    expect(sanitizeRedirectPath("/employees")).toBe("/employees");
    expect(sanitizeRedirectPath("/leave?tab=pending")).toBe(
      "/leave?tab=pending",
    );
    expect(sanitizeRedirectPath("https://evil.com")).toBe("/dashboard");
    expect(sanitizeRedirectPath("//evil.com")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/\\evil.com")).toBe("/dashboard");
    expect(sanitizeRedirectPath("javascript:alert(1)")).toBe("/dashboard");
    expect(sanitizeRedirectPath(undefined)).toBe("/dashboard");
  });
});
