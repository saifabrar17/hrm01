import {
  EmployeeStatus,
  LedgerEntryType,
  LeaveRequestStatus,
  LeaveType,
  Role,
  type Prisma,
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
import { canApproveLeaveRequest, type AuthUser } from "@/modules/auth/scope";
import { postRequestBalanceMovement } from "@/modules/leave/accounting";
import { pendingLeaveStatuses } from "@/modules/leave/cancellation";
import {
  assignLeaveReviewerSchema,
  leaveReviewPermission,
  reviewLeaveSchema,
} from "@/modules/leave/schemas";

type ReviewStage = keyof typeof leaveReviewPermission;
const pendingStatus = {
  hr: LeaveRequestStatus.PENDING_HR,
  manager: LeaveRequestStatus.PENDING_MANAGER,
} as const;
const managerRoles = Object.values(Role).filter((role) =>
  hasPermission(role, leaveReviewPermission.manager),
);
const reviewerEligible = {
  status: EmployeeStatus.ACTIVE,
  user: { is: { isActive: true, role: { in: managerRoles } } },
} satisfies Prisma.EmployeeWhereInput;

const queueSelect = {
  id: true,
  employeeId: true,
  status: true,
  leaveType: true,
  startDate: true,
  endDate: true,
  durationType: true,
  totalDays: true,
  recalculationRequired: true,
  hrReviewerId: true,
  assignedApproverId: true,
  employee: {
    select: {
      firstName: true,
      lastName: true,
      employeeCode: true,
      department: { select: { name: true } },
    },
  },
  assignedApprover: {
    select: {
      firstName: true,
      lastName: true,
      status: true,
      user: { select: { id: true, role: true, isActive: true } },
    },
  },
} satisfies Prisma.LeaveRequestSelect;

function reviewerAvailable(
  request: Prisma.LeaveRequestGetPayload<{ select: typeof queueSelect }>,
) {
  const assigned = request.assignedApprover;
  return Boolean(
    assigned?.user?.isActive &&
    assigned.status === EmployeeStatus.ACTIVE &&
    hasPermission(assigned.user.role, leaveReviewPermission.manager) &&
    request.assignedApproverId !== request.employeeId &&
    assigned.user.id !== request.hrReviewerId,
  );
}

function sickProofRequired(
  totalDays: Prisma.Decimal,
  dates: { date: Date }[],
  thresholds: ReadonlyMap<number, number>,
) {
  if (!dates.length)
    throw new ConflictError("This request has no recorded leave dates.");
  return dates.some(({ date }) => {
    const threshold = thresholds.get(date.getUTCFullYear());
    return threshold !== undefined && totalDays.gt(threshold);
  });
}

export async function getLeaveReviewQueue(
  actor: AuthUser,
  stage: ReviewStage,
  client = prisma,
) {
  if (!hasPermission(actor.role, leaveReviewPermission[stage]))
    throw new ForbiddenError();
  const employeeFilter = actor.employeeId
    ? { employeeId: { not: actor.employeeId } }
    : {};
  if (stage === "manager") {
    if (actor.role !== Role.SUPER_ADMIN && !actor.employeeId)
      return { requests: [], assignments: [], reviewers: [] };
    const rows = await client.leaveRequest.findMany({
      where: {
        ...employeeFilter,
        status: LeaveRequestStatus.PENDING_MANAGER,
        hrReviewerId: { not: actor.id },
        ...(actor.role === Role.SUPER_ADMIN
          ? {}
          : { assignedApproverId: actor.employeeId }),
      },
      select: queueSelect,
      orderBy: [{ hrReviewedAt: "asc" }, { id: "asc" }],
    });
    return { requests: rows.map(toReviewItem), assignments: [], reviewers: [] };
  }

  const [rows, managerRows, reviewers, policies] = await Promise.all([
    client.leaveRequest.findMany({
      where: { ...employeeFilter, status: LeaveRequestStatus.PENDING_HR },
      select: {
        ...queueSelect,
        reason: true,
        slots: { where: { releasedAt: null }, select: { date: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
    client.leaveRequest.findMany({
      where: { ...employeeFilter, status: LeaveRequestStatus.PENDING_MANAGER },
      select: queueSelect,
      orderBy: [{ hrReviewedAt: "asc" }, { id: "asc" }],
    }),
    client.employee.findMany({
      where: reviewerEligible,
      select: {
        id: true,
        employeeCode: true,
        firstName: true,
        lastName: true,
        userId: true,
      },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }, { id: "asc" }],
    }),
    client.leavePolicyConfig.findMany({
      select: { leaveYear: true, sickProofThresholdDays: true },
    }),
  ]);
  const thresholds = new Map(
    policies.map((policy) => [policy.leaveYear, policy.sickProofThresholdDays]),
  );
  return {
    requests: rows.map((row) => ({
      ...toReviewItem(row),
      reason: row.reason,
      proofRequired:
        row.leaveType === LeaveType.SICK &&
        row.slots.length > 0 &&
        sickProofRequired(row.totalDays, row.slots, thresholds),
    })),
    assignments: managerRows
      .filter((row) => !reviewerAvailable(row))
      .map(toReviewItem),
    reviewers,
  };
}

function toReviewItem(
  row: Prisma.LeaveRequestGetPayload<{ select: typeof queueSelect }>,
) {
  return {
    id: row.id,
    employeeId: row.employeeId,
    status: row.status,
    leaveType: row.leaveType,
    startDate: row.startDate,
    endDate: row.endDate,
    durationType: row.durationType,
    totalDays: row.totalDays.toString(),
    recalculationRequired: row.recalculationRequired,
    hrReviewerId: row.hrReviewerId,
    assignedApproverId: row.assignedApproverId,
    employee: row.employee,
    assignedApprover:
      row.assignedApprover && reviewerAvailable(row)
        ? `${row.assignedApprover.firstName} ${row.assignedApprover.lastName}`
        : null,
  };
}

export async function getLeaveMaintenanceQueue(
  actor: AuthUser,
  stage: ReviewStage,
  page: number,
  client = prisma,
  now = new Date(),
) {
  if (!hasPermission(actor.role, leaveReviewPermission[stage]))
    throw new ForbiddenError();
  if (stage === "manager" && !actor.employeeId)
    return { requests: [], hasNextPage: false };
  const pageSize = 15;
  const rows = await client.leaveRequest.findMany({
    where: {
      ...(actor.employeeId ? { employeeId: { not: actor.employeeId } } : {}),
      ...(stage === "hr"
        ? {
            OR: [
              { status: LeaveRequestStatus.APPROVED },
              {
                status: { in: pendingLeaveStatuses },
                recalculationRequired: true,
              },
            ],
          }
        : {
            assignedApproverId: actor.employeeId,
            status: LeaveRequestStatus.APPROVED,
            startDate: {
              gt: parseDateOnlyToUtcMidnight(toDhakaDateString(now)),
            },
          }),
    },
    select: { ...queueSelect, updatedAt: true },
    orderBy:
      stage === "hr"
        ? [
            { recalculationRequired: "desc" },
            { startDate: "desc" },
            { id: "asc" },
          ]
        : [{ startDate: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize + 1,
  });
  return {
    requests: rows.slice(0, pageSize).map((row) => ({
      ...toReviewItem(row),
      version: row.updatedAt.toISOString(),
    })),
    hasNextPage: rows.length > pageSize,
  };
}

async function verifyReviewer(
  tx: Prisma.TransactionClient,
  actor: AuthUser,
  stage: ReviewStage,
) {
  const reviewer = await tx.user.findUnique({
    where: { id: actor.id },
    select: {
      isActive: true,
      role: true,
      employee: { select: { id: true, status: true } },
    },
  });
  if (
    !reviewer?.isActive ||
    !hasPermission(reviewer.role, leaveReviewPermission[stage]) ||
    (reviewer.employee && reviewer.employee.status !== EmployeeStatus.ACTIVE)
  ) {
    throw new ForbiddenError();
  }
  return {
    ...actor,
    role: reviewer.role,
    employeeId: reviewer.employee?.id ?? null,
  };
}

export async function reviewLeaveRequest(
  actor: AuthUser,
  input: z.input<typeof reviewLeaveSchema>,
  client = prisma,
  now = new Date(),
) {
  const parsed = reviewLeaveSchema.safeParse(input);
  if (!parsed.success)
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? "Check the review details.",
    );
  const { requestId, stage, decision, reason, proofReviewed } = parsed.data;
  if (!hasPermission(actor.role, leaveReviewPermission[stage]))
    throw new ForbiddenError();
  return serializableTransaction(
    client,
    async (tx) => {
      const reviewer = await verifyReviewer(tx, actor, stage);
      const request = await tx.leaveRequest.findUnique({
        where: { id: requestId },
        select: {
          ...queueSelect,
          slots: { where: { releasedAt: null }, select: { date: true } },
        },
      });
      if (!request || !canApproveLeaveRequest(reviewer, stage, request))
        throw new ForbiddenError();
      const expected = pendingStatus[stage];
      if (
        request.status !== expected ||
        (stage === "manager" && !request.hrReviewerId)
      ) {
        throw new ConflictError(
          "This request is no longer waiting for your review.",
        );
      }
      const approve = decision === "approve";
      if (approve && request.recalculationRequired) {
        throw new ConflictError(
          "Resolve the leave calculation before approving this request.",
        );
      }

      let recordProof = false;
      if (approve && stage === "hr" && request.leaveType === LeaveType.SICK) {
        const years = [
          ...new Set(request.slots.map(({ date }) => date.getUTCFullYear())),
        ];
        const policies = await tx.leavePolicyConfig.findMany({
          where: { leaveYear: { in: years } },
          select: { leaveYear: true, sickProofThresholdDays: true },
        });
        if (policies.length !== years.length)
          throw new ConflictError(
            "Leave policy is missing for a requested year.",
          );
        recordProof = sickProofRequired(
          request.totalDays,
          request.slots,
          new Map(
            policies.map((policy) => [
              policy.leaveYear,
              policy.sickProofThresholdDays,
            ]),
          ),
        );
        if (recordProof && !proofReviewed)
          throw new ValidationError(
            "Confirm the offline Sick Leave proof review before approving.",
          );
      }

      const status = !approve
        ? LeaveRequestStatus.REJECTED
        : stage === "hr"
          ? LeaveRequestStatus.PENDING_MANAGER
          : LeaveRequestStatus.APPROVED;
      const clearAssignment =
        approve &&
        stage === "hr" &&
        request.assignedApproverId !== null &&
        (!reviewerAvailable(request) ||
          request.assignedApprover?.user?.id === reviewer.id);
      const data =
        stage === "hr"
          ? {
              hrReviewerId: reviewer.id,
              hrReviewedAt: now,
              hrComment: reason || null,
              ...(clearAssignment ? { assignedApproverId: null } : {}),
            }
          : {
              managerReviewerId: reviewer.id,
              managerReviewedAt: now,
              managerComment: reason || null,
            };

      const updated = await tx.leaveRequest.updateMany({
        where: { id: requestId, status: expected },
        data: { ...data, status },
      });
      if (!updated.count)
        throw new ConflictError("This request has already been reviewed.");

      if (!approve || stage === "manager") {
        await postRequestBalanceMovement(
          tx,
          requestId,
          approve
            ? LedgerEntryType.LEAVE_DEDUCTION
            : LedgerEntryType.LEAVE_RELEASE,
          actor.id,
        );
      }
      if (status === LeaveRequestStatus.APPROVED) {
        await syncAttendanceForLeaveDates(
          tx,
          request.employeeId,
          request.slots,
          now,
        );
      }
      await writeAuditLog(
        {
          actorId: actor.id,
          action:
            stage === "hr"
              ? approve
                ? "LEAVE_HR_APPROVED"
                : "LEAVE_HR_REJECTED"
              : approve
                ? "LEAVE_MANAGER_APPROVED"
                : "LEAVE_MANAGER_REJECTED",
          entityType: "LeaveRequest",
          entityId: requestId,
          beforeJson: { status: expected },
          afterJson: {
            status,
            reasonLength: reason.length,
            proofReviewed: recordProof,
            override:
              stage === "manager" &&
              reviewer.role === Role.SUPER_ADMIN &&
              (reviewer.employeeId === null ||
                reviewer.employeeId !== request.assignedApproverId),
            ...(clearAssignment
              ? {
                  previousApproverId: request.assignedApproverId,
                  assignedApproverId: null,
                }
              : {}),
          },
        },
        tx,
      );
      return { status };
    },
    { timeout: 15_000 },
  );
}

export async function assignLeaveReviewer(
  actor: AuthUser,
  input: z.input<typeof assignLeaveReviewerSchema>,
  client = prisma,
) {
  if (!hasPermission(actor.role, leaveReviewPermission.hr))
    throw new ForbiddenError();
  const parsed = assignLeaveReviewerSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Choose a reviewer.");
  const { requestId, reviewerId } = parsed.data;
  return serializableTransaction(client, async (tx) => {
    const reviewer = await verifyReviewer(tx, actor, "hr");
    const request = await tx.leaveRequest.findUnique({
      where: { id: requestId },
      select: {
        status: true,
        hrReviewerId: true,
        employeeId: true,
        assignedApproverId: true,
      },
    });
    if (!request || !canApproveLeaveRequest(reviewer, "hr", request))
      throw new ForbiddenError();
    if (
      request.status !== pendingStatus.hr &&
      request.status !== pendingStatus.manager
    ) {
      throw new ConflictError("Only pending requests can be reassigned.");
    }
    const candidate = await tx.employee.findFirst({
      where: { id: reviewerId, ...reviewerEligible },
      select: { userId: true },
    });
    if (
      !candidate ||
      reviewerId === request.employeeId ||
      candidate.userId === request.hrReviewerId
    ) {
      throw new ValidationError(
        "Choose an active reviewer who did not submit or complete the HR review for this request.",
      );
    }
    if (request.assignedApproverId === reviewerId) return;
    await tx.leaveRequest.update({
      where: { id: requestId, status: request.status },
      data: { assignedApproverId: reviewerId },
    });
    await writeAuditLog(
      {
        actorId: actor.id,
        action: "LEAVE_REVIEWER_ASSIGNED",
        entityType: "LeaveRequest",
        entityId: requestId,
        beforeJson: { assignedApproverId: request.assignedApproverId },
        afterJson: { assignedApproverId: reviewerId },
      },
      tx,
    );
  });
}
