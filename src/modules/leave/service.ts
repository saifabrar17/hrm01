import {
  EmployeeStatus,
  EmploymentType,
  LedgerEntryType,
  LeaveRequestStatus,
  LeaveType,
  Prisma,
} from "@prisma/client";
import type { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import {
  addDaysToDateString,
  parseDateOnlyToUtcMidnight,
  toDhakaDateString,
} from "@/modules/attendance/time";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import {
  availableLeaveDays,
  postRequestBalanceMovement,
} from "@/modules/leave/accounting";
import { countLeaveSlots } from "@/modules/leave/counting";
import {
  effectiveConfirmationDate,
  refreshLeaveEntitlements,
} from "@/modules/leave/entitlements";

import { applyLeaveSchema } from "@/modules/leave/schemas";

const approverSelect = {
  id: true,
  status: true,
  user: { select: { isActive: true, role: true } },
} satisfies Prisma.EmployeeSelect;

const activeTenure = {
  where: { exitDate: null },
  orderBy: [{ joiningDate: "desc" }, { id: "desc" }],
  take: 1,
} satisfies Prisma.Employee$employmentHistoryArgs;

function ownActiveEmployee(
  actor: AuthUser,
  permission: "leave:apply" | "leave:read",
) {
  if (!actor.employeeId || !hasPermission(actor.role, permission)) {
    throw new ForbiddenError();
  }
  return {
    id: actor.employeeId,
    status: EmployeeStatus.ACTIVE,
    user: { id: actor.id, isActive: true },
  };
}

export async function getMyLeaveBalances(
  actor: AuthUser,
  client = prisma,
  now = new Date(),
) {
  const where = ownActiveEmployee(actor, "leave:read");
  const leaveYear = Number(toDhakaDateString(now).slice(0, 4));
  return serializableTransaction(
    client,
    async (tx) => {
      const employee = await tx.employee.findFirst({
        where,
        select: { employmentType: true, employmentHistory: activeTenure },
      });
      if (!employee) throw new ForbiddenError();
      const tenure = employee.employmentHistory[0];
      if (tenure && tenure.joiningDate.getUTCFullYear() <= leaveYear) {
        await refreshLeaveEntitlements(
          tx,
          tenure,
          employee.employmentType,
          actor.id,
          now,
        );
      }
      const balances = await tx.leaveBalance.findMany({
        where: {
          employeeId: where.id,
          leaveYear,
          leaveType: {
            in: [LeaveType.SICK, LeaveType.CASUAL, LeaveType.EARNED],
          },
        },
        orderBy: { leaveType: "asc" },
      });
      return balances.map((balance) => ({
        leaveYear,
        leaveType: balance.leaveType,
        available: availableLeaveDays(balance).toString(),
        pending: balance.pending.toString(),
      }));
    },
    { timeout: 15_000 },
  );
}

export async function getMyLeaveRequests(
  actor: AuthUser,
  page: number,
  client = prisma,
) {
  const employee = ownActiveEmployee(actor, "leave:read");
  const pageSize = 10;
  const rows = await client.leaveRequest.findMany({
    where: { employee },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize + 1,
    select: {
      id: true,
      leaveType: true,
      durationType: true,
      startDate: true,
      endDate: true,
      totalDays: true,
      status: true,
      hrComment: true,
      managerComment: true,
      cancellationReason: true,
      updatedAt: true,
    },
  });
  return { rows: rows.slice(0, pageSize), hasNextPage: rows.length > pageSize };
}

export async function getMyUpcomingApprovedLeave(
  actor: AuthUser,
  limit = 5,
  client = prisma,
  now = new Date(),
) {
  const employee = ownActiveEmployee(actor, "leave:read");
  const safeLimit = Math.max(1, Math.min(20, Math.trunc(limit)));
  const today = parseDateOnlyToUtcMidnight(toDhakaDateString(now));
  const rows = await client.leaveRequest.findMany({
    where: {
      employee,
      status: LeaveRequestStatus.APPROVED,
      endDate: { gte: today },
    },
    orderBy: [{ startDate: "asc" }, { id: "asc" }],
    take: safeLimit + 1,
    select: {
      id: true,
      leaveType: true,
      durationType: true,
      startDate: true,
      endDate: true,
      totalDays: true,
      status: true,
    },
  });
  return {
    rows: rows.slice(0, safeLimit),
    hasMore: rows.length > safeLimit,
  };
}

export async function applyLeave(
  actor: AuthUser,
  input: z.input<typeof applyLeaveSchema>,
  client = prisma,
  now = new Date(),
) {
  const where = ownActiveEmployee(actor, "leave:apply");
  const employeeId = where.id;
  const parsed = applyLeaveSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? "Invalid leave request.",
    );
  }
  const { startDate, endDate, duration, leaveType, reason } = parsed.data;
  const start = parseDateOnlyToUtcMidnight(startDate);
  const end = parseDateOnlyToUtcMidnight(endDate);
  const today = toDhakaDateString(now);

  return serializableTransaction(
    client,
    async (tx) => {
      const employee = await tx.employee.findFirst({
        where,
        select: {
          employmentType: true,
          defaultShift: { select: { defaultOffDays: true } },
          employmentHistory: activeTenure,
          manager: { select: approverSelect },
          department: {
            select: {
              isActive: true,
              headEmployee: { select: approverSelect },
            },
          },
        },
      });
      if (!employee) {
        throw new ForbiddenError();
      }
      const tenure = employee.employmentHistory[0];
      if (!tenure || start < tenure.joiningDate) {
        throw new ValidationError(
          "The requested dates must fall within your current tenure.",
        );
      }
      const confirmationDate = effectiveConfirmationDate(tenure);
      if (
        leaveType === LeaveType.EARNED &&
        (employee.employmentType !== EmploymentType.PERMANENT ||
          !confirmationDate ||
          start < confirmationDate ||
          confirmationDate > parseDateOnlyToUtcMidnight(today))
      ) {
        throw new ValidationError(
          "Earned Leave requires confirmed permanent employment on the requested dates.",
        );
      }
      await refreshLeaveEntitlements(
        tx,
        tenure,
        employee.employmentType,
        actor.id,
        now,
      );

      const [holidays, policies] = await Promise.all([
        tx.publicHoliday.findMany({
          where: { date: { gte: start, lte: end }, isActive: true },
          select: { date: true },
        }),
        tx.leavePolicyConfig.findMany({
          where: {
            leaveYear: {
              gte: start.getUTCFullYear(),
              lte: end.getUTCFullYear(),
            },
          },
          select: {
            leaveYear: true,
            maxBackdatedDays: true,
            minNoticeDays: true,
          },
        }),
      ]);
      const slotRows = countLeaveSlots({
        startDate,
        endDate,
        duration,
        leaveType,
        offDays: employee.defaultShift.defaultOffDays,
        holidays: new Set(holidays.map(({ date }) => toDhakaDateString(date))),
      });
      const policy = policies.find(
        ({ leaveYear }) => leaveYear === start.getUTCFullYear(),
      );
      if (
        !policy ||
        slotRows.some(
          ({ date }) =>
            !policies.some(
              ({ leaveYear }) => date.getUTCFullYear() === leaveYear,
            ),
        )
      ) {
        throw new ValidationError(
          "Leave policy is missing for the requested year.",
        );
      }
      if (
        startDate < addDaysToDateString(today, -policy.maxBackdatedDays) ||
        (policy.minNoticeDays > 0 &&
          startDate < addDaysToDateString(today, policy.minNoticeDays))
      ) {
        throw new ValidationError(
          "The request is outside the allowed notice or backdating window.",
        );
      }

      const approver = [
        employee.manager,
        employee.department.isActive ? employee.department.headEmployee : null,
      ].find(
        (candidate) =>
          candidate &&
          candidate.id !== employeeId &&
          candidate.status === EmployeeStatus.ACTIVE &&
          candidate.user?.isActive &&
          hasPermission(candidate.user.role, "leave:approve_manager"),
      );
      const request = await tx.leaveRequest.create({
        data: {
          employeeId,
          leaveType,
          startDate: start,
          endDate: end,
          durationType: duration,
          totalDays: new Prisma.Decimal(slotRows.length).div(2),
          reason,
          assignedApproverId: approver?.id ?? null,
        },
        select: { id: true, status: true, totalDays: true },
      });

      try {
        await tx.leaveRequestSlot.createMany({
          data: slotRows.map((slot) => ({
            ...slot,
            employeeId,
            requestId: request.id,
          })),
        });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          throw new ConflictError(
            "This request overlaps an occupied leave slot.",
          );
        }
        throw error;
      }

      await postRequestBalanceMovement(
        tx,
        request.id,
        LedgerEntryType.LEAVE_RESERVE,
        actor.id,
      );
      await writeAuditLog(
        {
          actorId: actor.id,
          action: "LEAVE_REQUEST_SUBMITTED",
          entityType: "LeaveRequest",
          entityId: request.id,
          afterJson: {
            status: request.status,
            leaveType,
            startDate,
            endDate,
            duration,
            totalDays: request.totalDays.toString(),
            reasonLength: reason.length,
          },
        },
        tx,
      );

      return { ...request, totalDays: request.totalDays.toString() };
    },
    { timeout: 15_000 },
  );
}
