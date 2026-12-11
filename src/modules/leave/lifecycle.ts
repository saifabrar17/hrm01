import {
  EmploymentType,
  LedgerEntryType,
  LeaveRequestStatus,
  type Prisma,
} from "@prisma/client";
import { writeAuditLog } from "@/lib/audit";
import { ConflictError } from "@/lib/errors";
import { toDhakaDateString } from "@/modules/attendance/time";
import {
  availableLeaveDays,
  postRequestBalanceMovement,
} from "@/modules/leave/accounting";
import {
  accrueEarnedLeave,
  accrueEarnedLeaveForOpenPriorYear,
  completedEarnedMonths,
  ensureLeavePolicy,
  type LeaveTenure,
} from "@/modules/leave/entitlements";

async function expireTenureBalances(
  tx: Prisma.TransactionClient,
  employeeId: string,
  referenceType: "TENURE_EXIT" | "REHIRE_CLOSE",
  referenceId: string,
  actorId: string,
) {
  const balances = await tx.leaveBalance.findMany({
    where: { employeeId },
    orderBy: [{ leaveYear: "asc" }, { leaveType: "asc" }],
  });
  const settled = await tx.leaveLedgerEntry.findMany({
    where: {
      employeeId,
      referenceType,
      referenceId,
      entryType: LedgerEntryType.TENURE_EXPIRY,
    },
    select: { leaveYear: true, leaveType: true },
  });
  const entries: Prisma.LeaveLedgerEntryCreateManyInput[] = [];
  for (const balance of balances) {
    if (balance.pending.gt(0)) {
      throw new ConflictError(
        "Resolve unmatched leave reservations before closing this tenure.",
      );
    }
    const unused = availableLeaveDays(balance);
    if (
      unused.isZero() ||
      settled.some(
        ({ leaveYear, leaveType }) =>
          leaveYear === balance.leaveYear && leaveType === balance.leaveType,
      )
    )
      continue;

    await tx.leaveBalance.update({
      where: { id: balance.id },
      data: { expired: { increment: unused } },
    });
    entries.push({
      employeeId,
      leaveYear: balance.leaveYear,
      leaveType: balance.leaveType,
      entryType: LedgerEntryType.TENURE_EXPIRY,
      delta: unused.negated(),
      balanceAfter: 0,
      referenceType,
      referenceId,
      actorId,
    });
  }
  if (entries.length) await tx.leaveLedgerEntry.createMany({ data: entries });
}

const pendingStatuses: LeaveRequestStatus[] = [
  LeaveRequestStatus.PENDING_HR,
  LeaveRequestStatus.PENDING_MANAGER,
];

export async function clearIneligibleLeaveAssignments(
  tx: Prisma.TransactionClient,
  employeeId: string,
  actorId: string,
) {
  const result = await tx.leaveRequest.updateMany({
    where: { assignedApproverId: employeeId, status: { in: pendingStatuses } },
    data: { assignedApproverId: null },
  });
  if (result.count) {
    await writeAuditLog(
      {
        actorId,
        action: "LEAVE_REVIEWER_ASSIGNMENTS_CLEARED",
        entityType: "Employee",
        entityId: employeeId,
        afterJson: { awaitingReassignment: result.count },
      },
      tx,
    );
  }
}

async function cancelPendingLeave(
  tx: Prisma.TransactionClient,
  employeeId: string,
  actorId: string,
  now: Date,
) {
  const pending = await tx.leaveRequest.findMany({
    where: { employeeId, status: { in: pendingStatuses } },
    select: { id: true, status: true },
    orderBy: { id: "asc" },
  });
  for (const request of pending) {
    await tx.leaveRequest.update({
      where: { id: request.id, status: request.status },
      data: { status: LeaveRequestStatus.CANCELLED, cancelledAt: now },
    });
    await postRequestBalanceMovement(
      tx,
      request.id,
      LedgerEntryType.LEAVE_RELEASE,
      actorId,
    );
    await writeAuditLog(
      {
        actorId,
        action: "LEAVE_REQUEST_CANCELLED_ON_EXIT",
        entityType: "LeaveRequest",
        entityId: request.id,
        beforeJson: { status: request.status },
        afterJson: { status: LeaveRequestStatus.CANCELLED },
      },
      tx,
    );
  }
}

export async function closeLeaveOnExit(
  tx: Prisma.TransactionClient,
  employeeId: string,
  tenure: LeaveTenure | null,
  employmentType: EmploymentType,
  exitDate: Date,
  actorId: string,
  now: Date,
) {
  if (tenure && employmentType === EmploymentType.PERMANENT) {
    const year = Math.min(
      exitDate.getUTCFullYear(),
      Number(toDhakaDateString(now).slice(0, 4)),
    );
    await accrueEarnedLeaveForOpenPriorYear(tx, tenure, year, actorId, now);
    if (completedEarnedMonths(tenure, year, now).length) {
      const policy = await ensureLeavePolicy(tx, year);
      await accrueEarnedLeave(tx, tenure, policy, actorId, now);
    }
  }

  await cancelPendingLeave(tx, employeeId, actorId, now);

  const reassigned = await tx.leaveRequest.updateMany({
    where: { assignedApproverId: employeeId, status: { in: pendingStatuses } },
    data: { assignedApproverId: null },
  });
  const flagged = await tx.leaveRequest.updateMany({
    where: {
      employeeId,
      status: LeaveRequestStatus.APPROVED,
      recalculationRequired: false,
      slots: { some: { date: { gt: exitDate }, releasedAt: null } },
    },
    data: { recalculationRequired: true },
  });
  if (reassigned.count || flagged.count) {
    await writeAuditLog(
      {
        actorId,
        action: "LEAVE_REQUESTS_FLAGGED_ON_EXIT",
        entityType: "Employee",
        entityId: employeeId,
        afterJson: {
          awaitingReassignment: reassigned.count,
          awaitingCorrection: flagged.count,
        },
      },
      tx,
    );
  }

  const referenceId =
    tenure?.id ?? `${employeeId}:${exitDate.toISOString().slice(0, 10)}`;
  await expireTenureBalances(
    tx,
    employeeId,
    "TENURE_EXIT",
    referenceId,
    actorId,
  );
}

export async function closePreviousLeaveOnRehire(
  tx: Prisma.TransactionClient,
  newTenure: LeaveTenure,
  actorId: string,
) {
  await cancelPendingLeave(tx, newTenure.employeeId, actorId, new Date());
  await expireTenureBalances(
    tx,
    newTenure.employeeId,
    "REHIRE_CLOSE",
    newTenure.id,
    actorId,
  );
}
