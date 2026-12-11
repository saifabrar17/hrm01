import { randomUUID } from "node:crypto";
import {
  LeaveDuration,
  LeaveRequestStatus,
  LeaveType,
  Prisma,
} from "@prisma/client";
import type { z } from "zod";
import { writeAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { syncAttendanceForLeaveDates } from "@/modules/attendance/leave-coverage";
import {
  parseDateOnlyToUtcMidnight,
  toDhakaDateString,
} from "@/modules/attendance/time";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import {
  getRequestTenure,
  leaveDaysByYear,
  postLeaveCorrection,
} from "@/modules/leave/accounting";
import {
  cancelRequestInTransaction,
  getActiveLeaveActor,
  pendingLeaveStatuses,
} from "@/modules/leave/cancellation";
import { countLeaveSlots } from "@/modules/leave/counting";
import { correctLeaveSchema } from "@/modules/leave/schemas";

function slotKey(slot: ReturnType<typeof countLeaveSlots>[number]) {
  return `${slot.date.getTime()}:${slot.half}:${slot.isWorkingDay}`;
}

export async function correctLeaveRequest(
  actor: AuthUser,
  input: z.input<typeof correctLeaveSchema>,
  client = prisma,
  now = new Date(),
) {
  if (!hasPermission(actor.role, "leave:approve_hr"))
    throw new ForbiddenError();
  const parsed = correctLeaveSchema.safeParse(input);
  if (!parsed.success)
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? "Check the correction details.",
    );
  const change = parsed.data;
  return serializableTransaction(
    client,
    async (tx) => {
      const user = await getActiveLeaveActor(tx, actor.id);
      if (!hasPermission(user.role, "leave:approve_hr"))
        throw new ForbiddenError();
      const request = await tx.leaveRequest.findUnique({
        where: { id: change.requestId },
        include: {
          slots: { where: { releasedAt: null } },
          employee: {
            select: { defaultShift: { select: { defaultOffDays: true } } },
          },
        },
      });
      if (!request || user.employee?.id === request.employeeId)
        throw new ForbiddenError();
      if (request.updatedAt.toISOString() !== change.version) {
        throw new ConflictError(
          "This request changed. Reload it before applying a correction.",
        );
      }
      const approved = request.status === LeaveRequestStatus.APPROVED;
      const flaggedPending =
        request.recalculationRequired &&
        pendingLeaveStatuses.includes(request.status);
      if (!approved && !flaggedPending)
        throw new ConflictError(
          "This request is no longer eligible for an HR correction.",
        );
      if (change.decision === "cancel") {
        return cancelRequestInTransaction(
          tx,
          request,
          actor.id,
          now,
          change.reason,
          true,
        );
      }

      const start = parseDateOnlyToUtcMidnight(change.startDate);
      const end = parseDateOnlyToUtcMidnight(change.endDate);
      if (start < request.startDate || end > request.endDate || start > end) {
        throw new ValidationError(
          "Keep corrected dates within the current request dates.",
        );
      }
      if (
        request.durationType !== LeaveDuration.FULL_DAY &&
        change.duration !== request.durationType
      ) {
        throw new ValidationError(
          "A half-day correction must keep the requested half.",
        );
      }
      const tenure = await getRequestTenure(tx, request);
      if (
        !tenure ||
        start < tenure.joiningDate ||
        (tenure.exitDate && end > tenure.exitDate)
      ) {
        throw new ValidationError(
          "Keep corrected dates within the original employment tenure, or void the request.",
        );
      }
      const holidays = await tx.publicHoliday.findMany({
        where: { isActive: true, date: { gte: start, lte: end } },
        select: { date: true },
      });
      const revised = countLeaveSlots({
        startDate: change.startDate,
        endDate: change.endDate,
        duration: change.duration,
        leaveType: request.leaveType,
        offDays: request.employee.defaultShift.defaultOffDays,
        holidays: new Set(holidays.map(({ date }) => toDhakaDateString(date))),
      });

      const totalDays = new Prisma.Decimal(revised.length).div(2);
      const previousKeys = new Set(request.slots.map(slotKey));
      const revisedKeys = new Set(revised.map(slotKey));
      const removed = request.slots.filter(
        (slot) => !revisedKeys.has(slotKey(slot)),
      );
      const added = revised.filter((slot) => !previousKeys.has(slotKey(slot)));
      const changed =
        removed.length > 0 ||
        added.length > 0 ||
        start.getTime() !== request.startDate.getTime() ||
        end.getTime() !== request.endDate.getTime();
      let proofRequired = false;
      if (approved && changed && request.leaveType === LeaveType.SICK) {
        const years = [...leaveDaysByYear(revised).keys()];
        const policies = await tx.leavePolicyConfig.findMany({
          where: { leaveYear: { in: years } },
        });
        proofRequired = policies.some((policy) =>
          totalDays.gt(policy.sickProofThresholdDays),
        );
        if (proofRequired && !change.proofReviewed) {
          throw new ValidationError(
            "Confirm the offline Sick Leave proof review for the revised request.",
          );
        }
      }
      const repeatReview =
        changed && request.status === LeaveRequestStatus.PENDING_MANAGER;
      const status = repeatReview
        ? LeaveRequestStatus.PENDING_HR
        : request.status;
      const correctionId = randomUUID();
      const balances = await postLeaveCorrection(tx, {
        id: correctionId,
        requestId: request.id,
        employeeId: request.employeeId,
        leaveType: request.leaveType,
        approved,
        closedTenure: Boolean(tenure.exitDate),
        previousSlots: request.slots,
        revisedSlots: revised,
        actorId: actor.id,
        reason: change.reason,
      });
      if (removed.length) {
        await tx.leaveRequestSlot.updateMany({
          where: { id: { in: removed.map(({ id }) => id) }, releasedAt: null },
          data: { releasedAt: now },
        });
      }
      if (added.length) {
        try {
          await tx.leaveRequestSlot.createMany({
            data: added.map((slot) => ({
              ...slot,
              requestId: request.id,
              employeeId: request.employeeId,
            })),
          });
        } catch (error) {
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === "P2002"
          ) {
            throw new ConflictError(
              "The correction overlaps an occupied leave slot.",
            );
          }
          throw error;
        }
      }
      await tx.leaveRequest.update({
        where: { id: request.id, updatedAt: request.updatedAt },
        data: {
          startDate: start,
          endDate: end,
          durationType: change.duration,
          totalDays,
          status,
          recalculationRequired: false,
          updatedAt: new Date(
            Math.max(Date.now(), request.updatedAt.getTime() + 1),
          ),
          ...(repeatReview
            ? {
                hrReviewerId: null,
                hrReviewedAt: null,
                hrComment: null,
                managerReviewerId: null,
                managerReviewedAt: null,
                managerComment: null,
              }
            : {}),
        },
      });
      if (approved)
        await syncAttendanceForLeaveDates(
          tx,
          request.employeeId,
          [...request.slots, ...revised],
          now,
        );
      await writeAuditLog(
        {
          actorId: actor.id,
          action: "LEAVE_REQUEST_CORRECTED",
          entityType: "LeaveRequest",
          entityId: request.id,
          beforeJson: {
            status: request.status,
            totalDays: request.totalDays.toString(),
            startDate: toDhakaDateString(request.startDate),
            endDate: toDhakaDateString(request.endDate),
            duration: request.durationType,
            recalculationRequired: request.recalculationRequired,
            hrReviewerId: request.hrReviewerId,
          },
          afterJson: {
            correctionId,
            status,
            startDate: change.startDate,
            endDate: change.endDate,
            duration: change.duration,
            totalDays: totalDays.toString(),
            reasonLength: change.reason.length,
            proofReviewed: proofRequired,
            slotsRemoved: removed.length,
            slotsAdded: added.length,
            balances,
          },
        },
        tx,
      );
      return { status };
    },
    { timeout: 15_000 },
  );
}
