// @vitest-environment node
import { Role } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ValidationError } from "@/lib/errors";
import * as serviceMod from "@/modules/attendance/service";

const mockGetCurrentUser = vi.fn();

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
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

vi.mock("@/modules/attendance/service", () => ({
  checkIn: vi.fn(),
  checkOut: vi.fn(),
  finalizeAttendanceDay: vi.fn(),
  finalizeAttendanceRange: vi.fn(),
  overrideAttendance: vi.fn(),
  createPublicHoliday: vi.fn(),
  updatePublicHoliday: vi.fn(),
  togglePublicHolidayArchive: vi.fn(),
}));

describe("attendance Server Actions RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 403 ForbiddenError message when requirePermission('attendance:checkin') denies", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "user_denied",
      email: "denied@test.local",
      role: "UNKNOWN_ROLE" as Role,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    });

    const { checkInAction, checkOutAction } =
      await import("@/modules/attendance/actions");

    expect(await checkInAction()).toEqual({
      ok: false,
      error: "You do not have permission to perform this action",
    });
    expect(await checkOutAction()).toEqual({
      ok: false,
      error: "You do not have permission to perform this action",
    });
  });

  it.each([Role.EMPLOYEE, Role.MANAGER])(
    "returns 403 ForbiddenError message for %s role on every attendance admin & holiday write action",
    async (role) => {
      mockGetCurrentUser.mockResolvedValue({
        id: `user_${role.toLowerCase()}`,
        email: `${role.toLowerCase()}@test.local`,
        role,
        employeeId: "emp_1",
        departmentId: "dept_1",
        managerId: null,
        headedDepartmentIds: [],
      });

      const {
        finalizeAttendanceAction,
        overrideAttendanceAction,
        createPublicHolidayAction,
        updatePublicHolidayAction,
        togglePublicHolidayArchiveAction,
      } = await import("@/modules/attendance/actions");

      const fd = new FormData();
      const expected = {
        ok: false,
        error: "You do not have permission to perform this action",
      };

      expect(await finalizeAttendanceAction(fd)).toEqual(expected);
      expect(await overrideAttendanceAction(fd)).toEqual(expected);
      expect(await createPublicHolidayAction(fd)).toEqual(expected);
      expect(await updatePublicHolidayAction(fd)).toEqual(expected);
      expect(await togglePublicHolidayArchiveAction(fd)).toEqual(expected);

      expect(serviceMod.finalizeAttendanceDay).not.toHaveBeenCalled();
      expect(serviceMod.overrideAttendance).not.toHaveBeenCalled();
      expect(serviceMod.createPublicHoliday).not.toHaveBeenCalled();
      expect(serviceMod.updatePublicHoliday).not.toHaveBeenCalled();
      expect(serviceMod.togglePublicHolidayArchive).not.toHaveBeenCalled();
    },
  );

  it("returns clear message when user has no linked employee profile", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "user_sa",
      email: "sa@test.local",
      role: Role.SUPER_ADMIN,
      employeeId: null,
      departmentId: null,
      managerId: null,
      headedDepartmentIds: [],
    });

    vi.mocked(serviceMod.checkIn).mockRejectedValueOnce(
      new ValidationError(
        "Your account is not linked to an employee profile, so web check-in is unavailable.",
      ),
    );

    const { checkInAction } = await import("@/modules/attendance/actions");
    const result = await checkInAction();
    expect(result).toEqual({
      ok: false,
      error:
        "Your account is not linked to an employee profile, so web check-in is unavailable.",
    });
  });

  it("delegates checkInAction and checkOutAction when authorized", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "user_emp",
      email: "emp@test.local",
      role: Role.EMPLOYEE,
      employeeId: "emp_1",
      departmentId: "dept_1",
      managerId: null,
      headedDepartmentIds: [],
    });

    vi.mocked(serviceMod.checkIn).mockResolvedValueOnce({
      id: "att_1",
    } as never);
    vi.mocked(serviceMod.checkOut).mockResolvedValueOnce({
      id: "att_1",
    } as never);

    const { checkInAction, checkOutAction } =
      await import("@/modules/attendance/actions");

    expect(await checkInAction()).toEqual({ ok: true, id: "att_1" });
    expect(await checkOutAction()).toEqual({ ok: true, id: "att_1" });
  });
});
