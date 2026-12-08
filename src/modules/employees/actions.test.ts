// @vitest-environment node
import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as serviceMod from "@/modules/employees/service";

const mockGetCurrentUser = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ host: "localhost:3000" })),
}));

vi.mock("@/modules/auth/dal", async () => {
  const actual =
    await vi.importActual<typeof import("@/modules/auth/dal")>(
      "@/modules/auth/dal",
    );
  const { hasPermission } = await import("@/modules/auth/permissions");
  const { ForbiddenError, UnauthorizedError } = await import("@/lib/errors");

  return {
    ...actual,
    getCurrentUser: mockGetCurrentUser,
    requireUser: async () => {
      const user = await mockGetCurrentUser();
      if (!user) throw new UnauthorizedError();
      return user;
    },
    requirePermission: async (
      permission: Parameters<typeof hasPermission>[1],
    ) => {
      const user = await mockGetCurrentUser();
      if (!user) throw new UnauthorizedError();
      if (!hasPermission(user.role, permission)) throw new ForbiddenError();
      return user;
    },
  };
});

vi.mock("@/modules/employees/service", () => ({
  createEmployee: vi.fn(),
  updateEmployee: vi.fn(),
  confirmEmployee: vi.fn(),
  deactivateEmployee: vi.fn(),
  reactivateEmployee: vi.fn(),
  resendEmployeeSetupLink: vi.fn(),
}));

describe("employees Server Actions RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([Role.EMPLOYEE, Role.MANAGER])(
    "returns 403 ForbiddenError message for %s role on every employee write action",
    async (role) => {
      mockGetCurrentUser.mockResolvedValue({
        id: `u-${role}`,
        email: `${role.toLowerCase()}@hrm.local`,
        role,
        employeeId: "emp-1",
        departmentId: "dept-1",
        managerId: null,
        headedDepartmentIds: [],
      });

      const {
        createEmployeeAction,
        updateEmployeeAction,
        confirmEmployeeAction,
        deactivateEmployeeAction,
        reactivateEmployeeAction,
        resendEmployeeSetupLinkAction,
      } = await import("@/modules/employees/actions");

      const fd = new FormData();
      fd.set("id", "e1");
      fd.set("employeeId", "e1");

      const results = await Promise.all([
        createEmployeeAction(fd),
        updateEmployeeAction(fd),
        confirmEmployeeAction(fd),
        deactivateEmployeeAction(fd),
        reactivateEmployeeAction(fd),
        resendEmployeeSetupLinkAction("e1"),
      ]);

      for (const res of results) {
        expect(res).toEqual({
          ok: false,
          error: "You do not have permission to perform this action",
        });
      }

      expect(serviceMod.createEmployee).not.toHaveBeenCalled();
      expect(serviceMod.updateEmployee).not.toHaveBeenCalled();
      expect(serviceMod.confirmEmployee).not.toHaveBeenCalled();
      expect(serviceMod.deactivateEmployee).not.toHaveBeenCalled();
      expect(serviceMod.reactivateEmployee).not.toHaveBeenCalled();
      expect(serviceMod.resendEmployeeSetupLink).not.toHaveBeenCalled();
    },
  );
});
