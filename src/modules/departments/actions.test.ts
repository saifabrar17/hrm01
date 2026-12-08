// @vitest-environment node
import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import { requirePermission } from "@/modules/auth/dal";
import * as serviceMod from "@/modules/departments/service";

const mockRequirePermission = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/modules/auth/dal", () => ({
  requirePermission: (...args: unknown[]) => mockRequirePermission(...args),
}));

vi.mock("@/modules/departments/service", () => ({
  createDepartment: vi.fn(async () => ({ id: "d1" })),
  updateDepartment: vi.fn(async () => ({ id: "d1" })),
  setDepartmentArchiveStatus: vi.fn(async () => ({
    id: "d1",
    isActive: false,
  })),
  createDesignation: vi.fn(async () => ({ id: "g1" })),
  updateDesignation: vi.fn(async () => ({ id: "g1" })),
  setDesignationArchiveStatus: vi.fn(async () => ({
    id: "g1",
    isActive: false,
  })),
}));

describe("departments & designations Server Actions RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks EMPLOYEE role (403 ForbiddenError) on every write action", async () => {
    mockRequirePermission.mockRejectedValue(new ForbiddenError());

    const {
      createDepartmentAction,
      updateDepartmentAction,
      setDepartmentArchiveAction,
      createDesignationAction,
      updateDesignationAction,
      setDesignationArchiveAction,
    } = await import("@/modules/departments/actions");

    const deptFd = new FormData();
    deptFd.set("id", "d1");
    deptFd.set("name", "Engineering");
    deptFd.set("code", "ENG");

    const desigFd = new FormData();
    desigFd.set("id", "g1");
    desigFd.set("title", "Engineer");

    const results = await Promise.all([
      createDepartmentAction(deptFd),
      updateDepartmentAction(deptFd),
      setDepartmentArchiveAction("d1", false),
      createDesignationAction(desigFd),
      updateDesignationAction(desigFd),
      setDesignationArchiveAction("g1", false),
    ]);

    for (const res of results) {
      expect(res).toEqual({
        ok: false,
        error: "You do not have permission to perform this action",
      });
    }

    expect(mockRequirePermission).toHaveBeenCalledTimes(6);
    for (const call of mockRequirePermission.mock.calls) {
      expect(call[0]).toBe("departments:write");
    }
    expect(serviceMod.createDepartment).not.toHaveBeenCalled();
    expect(serviceMod.updateDepartment).not.toHaveBeenCalled();
    expect(serviceMod.setDepartmentArchiveStatus).not.toHaveBeenCalled();
    expect(serviceMod.createDesignation).not.toHaveBeenCalled();
    expect(serviceMod.updateDesignation).not.toHaveBeenCalled();
    expect(serviceMod.setDesignationArchiveStatus).not.toHaveBeenCalled();
  });

  it("allows HR_ADMIN to invoke write actions after requirePermission passes", async () => {
    mockRequirePermission.mockResolvedValue({
      id: "u-hr",
      email: "hr@hrm.local",
      role: Role.HR_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    });

    const { createDepartmentAction } =
      await import("@/modules/departments/actions");

    const fd = new FormData();
    fd.set("name", "Quality Assurance");
    fd.set("code", "qa");

    const res = await createDepartmentAction(fd);
    expect(res).toEqual({ ok: true });
    expect(requirePermission).toBeDefined();
    expect(serviceMod.createDepartment).toHaveBeenCalledTimes(1);
  });
});
