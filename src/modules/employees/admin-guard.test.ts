// @vitest-environment node
import { EmployeeStatus, Role, type PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { ConflictError } from "@/lib/errors";
import {
  deactivateEmployee,
  updateEmployee,
} from "@/modules/employees/service";

const actor = {
  id: "admin-actor",
  email: "actor@example.test",
  employeeId: null,
  role: Role.SUPER_ADMIN,
  departmentId: null,
  managerId: null,
  headedDepartmentIds: [],
};
const employee = {
  id: "linked-admin",
  status: EmployeeStatus.ACTIVE,
  user: { id: "admin-user", role: Role.SUPER_ADMIN, isActive: true },
  userId: "admin-user",
  currentJoiningDate: new Date("2025-01-01"),
  confirmationDate: null,
  updatedAt: new Date("2026-01-01"),
  firstName: "Current",
  lastName: "Admin",
  departmentId: "department",
  designationId: "designation",
  defaultShiftId: "shift",
  workEmail: "admin@example.test",
  baseSalary: 1,
  currency: "BDT",
};

function lastAdminClient() {
  const tx = {
    employee: {
      findUnique: vi.fn().mockResolvedValue(employee),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    user: { findFirst: vi.fn().mockResolvedValue(null), update: vi.fn() },
  };
  const client = {
    $transaction: async (work: (data: typeof tx) => unknown) => work(tx),
  } as unknown as PrismaClient;
  return { client, tx };
}

it("blocks deactivation of the last active Super Admin before writing", async () => {
  const { client, tx } = lastAdminClient();
  await expect(
    deactivateEmployee(
      actor,
      {
        employeeId: employee.id,
        exitDate: new Date("2026-01-01"),
        exitReason: "Test exit",
      },
      client,
    ),
  ).rejects.toBeInstanceOf(ConflictError);
  expect(tx.user.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        role: Role.SUPER_ADMIN,
        isActive: true,
        id: { not: employee.userId },
      }),
    }),
  );
  expect(tx.user.update).not.toHaveBeenCalled();
  expect(tx.employee.update).not.toHaveBeenCalled();
});

it("blocks changing the role of the last active Super Admin before writing", async () => {
  const { client, tx } = lastAdminClient();
  await expect(
    updateEmployee(actor, { ...employee, userRole: Role.HR_ADMIN }, client),
  ).rejects.toBeInstanceOf(ConflictError);
  expect(tx.user.findFirst).toHaveBeenCalledOnce();
  expect(tx.user.update).not.toHaveBeenCalled();
  expect(tx.employee.updateMany).not.toHaveBeenCalled();
});
