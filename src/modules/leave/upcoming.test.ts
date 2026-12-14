import {
  LeaveDuration,
  LeaveRequestStatus,
  LeaveType,
  Prisma,
  Role,
} from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { ForbiddenError } from "@/lib/errors";
import { getMyUpcomingApprovedLeave } from "@/modules/leave/service";

const baseActor = {
  id: "user-1",
  email: "emp@company.com.bd",
  role: Role.EMPLOYEE,
  employeeId: "emp-1",
  departmentId: "dept-1",
  managerId: null,
  sessionId: "sess-1",
  headedDepartmentIds: [],
};

describe("getMyUpcomingApprovedLeave", () => {
  it("throws ForbiddenError when actor has no linked employeeId", async () => {
    const mockClient = {
      leaveRequest: { findMany: vi.fn() },
    } as unknown as Parameters<typeof getMyUpcomingApprovedLeave>[2];

    await expect(
      getMyUpcomingApprovedLeave(
        { ...baseActor, employeeId: null },
        5,
        mockClient,
      ),
    ).rejects.toThrow(ForbiddenError);
  });

  it("queries APPROVED leave with endDate >= Dhaka today ordered by startDate asc", async () => {
    const rows = Array.from({ length: 6 }, (_, i) => ({
      id: `req-${i + 1}`,
      leaveType: LeaveType.CASUAL,
      durationType: LeaveDuration.FULL_DAY,
      startDate: new Date(`2026-12-${15 + i}T00:00:00.000Z`),
      endDate: new Date(`2026-12-${15 + i}T00:00:00.000Z`),
      totalDays: new Prisma.Decimal("1.0"),
      status: LeaveRequestStatus.APPROVED,
    }));
    const findMany = vi.fn().mockResolvedValue(rows);
    const mockClient = {
      leaveRequest: { findMany },
    } as unknown as Parameters<typeof getMyUpcomingApprovedLeave>[2];

    // 2026-12-14T18:30:00.000Z is 2026-12-15 00:30 in Asia/Dhaka
    const now = new Date("2026-12-14T18:30:00.000Z");
    const result = await getMyUpcomingApprovedLeave(
      baseActor,
      5,
      mockClient,
      now,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: LeaveRequestStatus.APPROVED,
          endDate: { gte: new Date("2026-12-15T00:00:00.000Z") },
        }),
        orderBy: [{ startDate: "asc" }, { id: "asc" }],
        take: 6,
      }),
    );
    expect(result.rows).toHaveLength(5);
    expect(result.hasMore).toBe(true);
  });
});
