import {
  EmployeeStatus,
  LedgerEntryType,
  LeaveRequestStatus,
  type Prisma,
} from "@prisma/client";
import type { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { syncAttendanceForLeaveDates } from "@/modules/attendance/leave-coverage";
import { toDhakaDateString } from "@/modules/attendance/time";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import { postRequestBalanceMovement } from "@/modules/leave/accounting";
import { cancelLeaveSchema } from "@/modules/leave/schemas";

export const pendingLeaveStatuses: LeaveRequestStatus[] = [
  LeaveRequestStatus.PENDING_HR,
  LeaveRequestStatus.PENDING_MANAGER,
];

export async function getActiveLeaveActor(
  tx: Prisma.TransactionClient,
  actorId: string,
) {
  const user = await tx.user.findUnique({
    where: { id: actorId },
    select: {
      isActive: true,
      role: true,
      employee: { select: { id: true, status: true } },
    },
  });
  if (
    !user?.isActive ||
    (user.employee && user.employee.status !== EmployeeStatus.ACTIVE)
  ) {
    throw new ForbiddenError();
  }
  return user;
}

export async function cancelRequestInTransaction(
  tx: Prisma.TransactionClient,
  request: {
    id: string;
    employeeId: string;
    status: LeaveRequestStatus;
    slots: { date: Date }[];
  },
  actorId: string,
  now: Date,
  reason?: string,
  correction = false,
) {
  const approved = request.status === LeaveRequestStatus.APPROVED;
  const cancelled = await tx.leaveRequest.updateMany({
    where: { id: request.id, status: request.status },
    data: {
      status: LeaveRequestStatus.CANCELLED,
      cancelledAt: now,
      cancellationReason: reason || null,
      recalculationRequired: false,
    },
  });
  if (!cancelled.count)
    throw new ConflictError("This request has already changed.");
  await postRequestBalanceMovement(
    tx,
    request.id,
    approved ? LedgerEntryType.LEAVE_RESTORE : LedgerEntryType.LEAVE_RELEASE,
    actorId,
    reason,
  );
  if (approved)
    await syncAttendanceForLeaveDates(
      tx,
      request.employeeId,
      request.slots,
      now,
    );
  await writeAuditLog(
    {
      actorId,
      action: correction
        ? "LEAVE_REQUEST_VOIDED_BY_HR"
        : "LEAVE_REQUEST_CANCELLED",
      entityType: "LeaveRequest",
      entityId: request.id,
      beforeJson: { status: request.status },
      afterJson: {
        status: LeaveRequestStatus.CANCELLED,
        reasonLength: reason?.length ?? 0,
      },
    },
    tx,
  );
  return { status: LeaveRequestStatus.CANCELLED };
}

export async function cancelLeaveRequest(
  actor: AuthUser,
  input: z.input<typeof cancelLeaveSchema>,
  client = prisma,
  now = new Date(),
) {
  const parsed = cancelLeaveSchema.safeParse(input);
  if (!parsed.success)
    throw new ValidationError("Check the cancellation details.");
  const { requestId, reason, version } = parsed.data;
  return serializableTransaction(
    client,
    async (tx) => {
      const user = await getActiveLeaveActor(tx, actor.id);
      const request = await tx.leaveRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          employeeId: true,
          assignedApproverId: true,
          status: true,
          updatedAt: true,
          startDate: true,
          slots: { where: { releasedAt: null }, select: { date: true } },
        },
      });
      if (!request) throw new ForbiddenError();
      const own = user.employee?.id === request.employeeId;
      const approved = request.status === LeaveRequestStatus.APPROVED;
      const pending = pendingLeaveStatuses.includes(request.status);
      const canCancelApproved =
        !own &&
        (hasPermission(user.role, "leave:approve_hr") ||
          (Boolean(
            user.employee && user.employee.id === request.assignedApproverId,
          ) &&
            hasPermission(user.role, "leave:approve_manager")));
      const canWithdraw = own && hasPermission(user.role, "leave:apply");
      if (!(approved ? canCancelApproved : canWithdraw))
        throw new ForbiddenError();
      if (version && request.updatedAt.toISOString() !== version) {
        throw new ConflictError(
          "This request changed. Reload it before cancelling.",
        );
      }
      if (!approved && !pending)
        throw new ConflictError("This request can no longer be cancelled.");
      if (approved) {
        if (!reason)
          throw new ValidationError(
            "Enter a reason for cancelling approved leave.",
          );
        if (toDhakaDateString(request.startDate) <= toDhakaDateString(now)) {
          throw new ConflictError(
            "Leave that has already started requires an HR correction.",
          );
        }
      }
      return cancelRequestInTransaction(tx, request, actor.id, now, reason);
    },
    { timeout: 15_000 },
  );
}
