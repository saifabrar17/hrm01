// @vitest-environment node
import {
  LeaveDuration,
  LeaveType,
  Prisma,
  Role,
  type PrismaClient,
} from "@prisma/client";
import { expect, it, vi } from "vitest";
import { applyLeave } from "@/modules/leave/service";

it("retries submit three times on P2034 and returns a clear conflict", async () => {
  const $transaction = vi.fn().mockRejectedValue(
    new Prisma.PrismaClientKnownRequestError("Serialization conflict", {
      code: "P2034",
      clientVersion: "test",
    }),
  );
  await expect(
    applyLeave(
      {
        id: "account",
        employeeId: "employee",
        role: Role.EMPLOYEE,
        email: "test@example.test",
        departmentId: null,
        managerId: null,
        headedDepartmentIds: [],
      },
      {
        startDate: "2026-12-10",
        endDate: "2026-12-10",
        duration: LeaveDuration.FULL_DAY,
        leaveType: LeaveType.CASUAL,
        reason: "Appointment",
      },
      { $transaction } as unknown as PrismaClient,
    ),
  ).rejects.toMatchObject({
    code: "CONFLICT",
    message:
      "Another update happened at the same time. Please reload and try again.",
  });
  expect($transaction).toHaveBeenCalledTimes(3);
});
