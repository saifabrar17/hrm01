import {
  LedgerEntryType,
  LeaveRequestStatus,
  Prisma,
  type LeaveBalance,
} from "@prisma/client";
import { ConflictError, ValidationError } from "@/lib/errors";

const Movement = LedgerEntryType;
const correctionPrefix = (approved: boolean) =>
  approved ? "LEAVE_CORRECTION_APPROVED:" : "LEAVE_CORRECTION_PENDING:";
type RequestMovement =
  | typeof Movement.LEAVE_RESERVE
  | typeof Movement.LEAVE_RELEASE
  | typeof Movement.LEAVE_DEDUCTION
  | typeof Movement.LEAVE_RESTORE;

export function availableLeaveDays(balance: LeaveBalance) {
  return balance.entitled
    .plus(balance.carriedForward)
    .plus(balance.accrued)
    .minus(balance.used)
    .minus(balance.pending)
    .minus(balance.expired);
}

export function leaveDaysByYear(slots: { date: Date }[]) {
  const days = new Map<number, Prisma.Decimal>();
  for (const { date } of slots) {
    const year = date.getUTCFullYear();
    days.set(year, (days.get(year) ?? new Prisma.Decimal(0)).plus(0.5));
  }
  return days;
}

export function getRequestTenure(
  tx: Prisma.TransactionClient,
  request: { employeeId: string; startDate: Date; createdAt: Date },
) {
  return tx.employmentHistory.findFirst({
    where: {
      employeeId: request.employeeId,
      joiningDate: { lte: request.startDate },
      createdAt: { lte: request.createdAt },
    },
    orderBy: [{ joiningDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
    select: { joiningDate: true, exitDate: true },
  });
}

async function hasClosedLeaveYear(
  tx: Prisma.TransactionClient,
  employeeId: string,
  leaveYear: number,
) {
  if (await isLeaveYearRolledOver(tx, leaveYear)) return true;
  return Boolean(
    await tx.leaveLedgerEntry.findFirst({
      where: { employeeId, leaveYear, entryType: Movement.YEAR_END_RESET },
      select: { id: true },
    }),
  );
}

export function leaveRolloverAuditId(leaveYear: number) {
  // The deterministic audit key also makes the company-wide close unique.
  return `leave-year-rollover:${leaveYear}`;
}

export async function isLeaveYearRolledOver(
  tx: Prisma.TransactionClient,
  leaveYear: number,
) {
  return Boolean(
    await tx.auditLog.findUnique({
      where: { id: leaveRolloverAuditId(leaveYear) },
      select: { id: true },
    }),
  );
}

export async function recordOpeningBalance(
  tx: Prisma.TransactionClient,
  balance: LeaveBalance,
) {
  const key = {
    referenceType: "BALANCE_OPENING",
    referenceId: balance.id,
    entryType: LedgerEntryType.OPENING_BALANCE,
    leaveType: balance.leaveType,
    leaveYear: balance.leaveYear,
  };
  const balanceAfter = availableLeaveDays(balance);
  await tx.leaveLedgerEntry.upsert({
    where: { referenceType_referenceId_entryType_leaveType_leaveYear: key },
    update: {},
    create: {
      ...key,
      employeeId: balance.employeeId,
      delta: balanceAfter,
      balanceAfter,
      openingBalance: {
        entitled: balance.entitled.toFixed(2),
        carriedForward: balance.carriedForward.toFixed(2),
        accrued: balance.accrued.toFixed(2),
        used: balance.used.toFixed(2),
        pending: balance.pending.toFixed(2),
        expired: balance.expired.toFixed(2),
      },
    },
  });
}

const allowedStatuses: Record<RequestMovement, readonly LeaveRequestStatus[]> =
  {
    LEAVE_RESERVE: [LeaveRequestStatus.PENDING_HR],
    LEAVE_RELEASE: [LeaveRequestStatus.REJECTED, LeaveRequestStatus.CANCELLED],
    LEAVE_DEDUCTION: [LeaveRequestStatus.APPROVED],
    LEAVE_RESTORE: [LeaveRequestStatus.CANCELLED],
  };

type RequestLedgerRow = {
  leaveYear: number;
  entryType: LedgerEntryType;
  requestDays: Prisma.Decimal | null;
  referenceType: string | null;
};

function postedRequestDays(entries: RequestLedgerRow[], approved: boolean) {
  const baseEvent = approved
    ? Movement.LEAVE_DEDUCTION
    : Movement.LEAVE_RESERVE;
  return entries.reduce((total, entry) => {
    const base =
      entry.referenceType === "LEAVE_REQUEST" && entry.entryType === baseEvent;
    const correction =
      entry.entryType === Movement.LEAVE_CORRECTION &&
      entry.referenceType?.startsWith(correctionPrefix(approved));
    return base || correction ? total.plus(entry.requestDays ?? 0) : total;
  }, new Prisma.Decimal(0));
}

function getRequestLedger(
  tx: Prisma.TransactionClient,
  requestId: string,
  leaveType: LeaveBalance["leaveType"],
) {
  return tx.leaveLedgerEntry.findMany({
    where: {
      referenceId: requestId,
      leaveType,
      OR: [
        { referenceType: "LEAVE_REQUEST" },
        { entryType: Movement.LEAVE_CORRECTION },
      ],
    },
    select: {
      leaveYear: true,
      entryType: true,
      requestDays: true,
      referenceType: true,
    },
  });
}

/**
 * Call inside the serializable transaction that inserts or transitions the request.
 * The caller authorizes the transition before posting its balance movement.
 */
export async function postRequestBalanceMovement(
  tx: Prisma.TransactionClient,
  requestId: string,
  movement: RequestMovement,
  actorId: string,
  reason?: string,
) {
  const request = await tx.leaveRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: {
      employeeId: true,
      leaveType: true,
      status: true,
      startDate: true,
      createdAt: true,
      slots: {
        where: { releasedAt: null },
        select: { date: true },
        orderBy: { date: "asc" },
      },
    },
  });
  if (!allowedStatuses[movement].includes(request.status)) {
    throw new ConflictError(
      "The leave request is not ready for this balance change.",
    );
  }

  const slotsByYear = leaveDaysByYear(request.slots);
  const reference = {
    referenceType: "LEAVE_REQUEST",
    referenceId: requestId,
    leaveType: request.leaveType,
  };
  const priorEntries = await getRequestLedger(tx, requestId, request.leaveType);
  const restoring = movement === Movement.LEAVE_RESTORE;
  const releasing = restoring || movement === Movement.LEAVE_RELEASE;
  if (!slotsByYear.size) {
    if (releasing && priorEntries.some((entry) => entry.entryType === movement))
      return;
    throw new ConflictError("The leave request has no occupied slots.");
  }
  const tenure = restoring ? await getRequestTenure(tx, request) : null;
  for (const [leaveYear, days] of slotsByYear) {
    if (
      movement === Movement.LEAVE_RESERVE &&
      (await isLeaveYearRolledOver(tx, leaveYear))
    ) {
      throw new ValidationError(
        `Leave year ${leaveYear} is closed. Contact HR for corrections.`,
      );
    }
    const entries = priorEntries.filter(
      (entry) => entry.leaveYear === leaveYear,
    );
    const posted = new Map(
      entries
        .filter((entry) => entry.referenceType === reference.referenceType)
        .map((entry) => [entry.entryType, entry.requestDays]),
    );
    if (posted.has(movement)) {
      if (!posted.get(movement)?.eq(days)) {
        throw new ConflictError(
          "The request slots no longer match its ledger.",
        );
      }
      continue;
    }
    const priorDays = postedRequestDays(entries, restoring);
    const conflictsWithPriorMovement =
      (movement === Movement.LEAVE_RELEASE ||
        movement === Movement.LEAVE_DEDUCTION) &&
      (posted.has(Movement.LEAVE_RELEASE) ||
        posted.has(Movement.LEAVE_DEDUCTION));
    if (
      movement !== Movement.LEAVE_RESERVE &&
      (!priorDays.eq(days) || conflictsWithPriorMovement)
    ) {
      throw new ConflictError(
        "The prior leave balance movement is missing or has already been settled.",
      );
    }

    const key = {
      employeeId: request.employeeId,
      leaveYear,
      leaveType: request.leaveType,
    };
    const balance = await tx.leaveBalance.findUnique({
      where: { employeeId_leaveYear_leaveType: key },
    });
    if (
      !balance ||
      (movement === Movement.LEAVE_RESERVE &&
        availableLeaveDays(balance).lt(days))
    ) {
      throw new ValidationError(
        `Insufficient funded leave balance for ${leaveYear}.`,
      );
    }

    let pending = balance.pending;
    let used = balance.used;
    let expired = balance.expired;
    switch (movement) {
      case Movement.LEAVE_RESERVE:
        pending = pending.plus(days);
        break;
      case Movement.LEAVE_RELEASE:
        pending = pending.minus(days);
        break;
      case Movement.LEAVE_DEDUCTION:
        pending = pending.minus(days);
        used = used.plus(days);
        break;
      case Movement.LEAVE_RESTORE:
        used = used.minus(days);
        if (
          tenure?.exitDate ||
          (await hasClosedLeaveYear(tx, request.employeeId, leaveYear))
        ) {
          expired = expired.plus(days);
        }
        break;
    }
    if (pending.isNegative() || used.isNegative()) {
      throw new ConflictError(
        "The request balance no longer matches its ledger.",
      );
    }

    const updated = await tx.leaveBalance.update({
      where: { id: balance.id },
      data: { pending, used, expired },
    });
    const balanceAfter = availableLeaveDays(updated);
    await tx.leaveLedgerEntry.create({
      data: {
        ...reference,
        employeeId: request.employeeId,
        leaveYear,
        entryType: movement,
        requestDays: days,
        delta: balanceAfter.minus(availableLeaveDays(balance)),
        balanceAfter,
        actorId,
        reason,
      },
    });
  }

  if (releasing) {
    await tx.leaveRequestSlot.updateMany({
      where: { requestId, releasedAt: null },
      data: { releasedAt: new Date() },
    });
  }
}

export async function postLeaveCorrection(
  tx: Prisma.TransactionClient,
  correction: {
    id: string;
    requestId: string;
    employeeId: string;
    leaveType: LeaveBalance["leaveType"];
    approved: boolean;
    closedTenure: boolean;
    previousSlots: { date: Date }[];
    revisedSlots: { date: Date }[];
    actorId: string;
    reason: string;
  },
) {
  const before = leaveDaysByYear(correction.previousSlots);
  const after = leaveDaysByYear(correction.revisedSlots);
  const years = [...new Set([...before.keys(), ...after.keys()])].sort(
    (a, b) => a - b,
  );
  const policies = await tx.leavePolicyConfig.count({
    where: { leaveYear: { in: [...after.keys()] } },
  });
  if (policies !== after.size)
    throw new ValidationError("Leave policy is missing for a corrected year.");
  const entries = await getRequestLedger(
    tx,
    correction.requestId,
    correction.leaveType,
  );

  const changes = [];
  for (const leaveYear of years) {
    const previous = before.get(leaveYear) ?? new Prisma.Decimal(0);
    const revised = after.get(leaveYear) ?? new Prisma.Decimal(0);
    if (
      !postedRequestDays(
        entries.filter((entry) => entry.leaveYear === leaveYear),
        correction.approved,
      ).eq(previous)
    ) {
      throw new ConflictError("The request slots no longer match its ledger.");
    }
    const difference = revised.minus(previous);
    const { employeeId, leaveType } = correction;
    const balance = await tx.leaveBalance.findUnique({
      where: {
        employeeId_leaveYear_leaveType: { employeeId, leaveType, leaveYear },
      },
    });
    if (!balance)
      throw new ValidationError(`No funded leave balance for ${leaveYear}.`);
    const available = availableLeaveDays(balance);
    const closed =
      correction.closedTenure ||
      (await hasClosedLeaveYear(tx, employeeId, leaveYear));
    if (difference.gt(0) && closed) {
      throw new ValidationError(
        `A correction cannot add charges to a closed balance for ${leaveYear}.`,
      );
    }
    if (difference.gt(available))
      throw new ValidationError(
        `Insufficient funded leave balance for ${leaveYear}.`,
      );
    const pending = correction.approved
      ? balance.pending
      : balance.pending.plus(difference);
    const used = correction.approved
      ? balance.used.plus(difference)
      : balance.used;
    const expired =
      closed && difference.lt(0)
        ? balance.expired.minus(difference)
        : balance.expired;
    if (pending.isNegative() || used.isNegative()) {
      throw new ConflictError(
        "The request balance no longer matches its ledger.",
      );
    }
    const updated = difference.isZero()
      ? balance
      : await tx.leaveBalance.update({
          where: { id: balance.id },
          data: { pending, used, expired },
        });
    const balanceAfter = availableLeaveDays(updated);
    await tx.leaveLedgerEntry.create({
      data: {
        employeeId,
        leaveType,
        leaveYear,
        entryType: Movement.LEAVE_CORRECTION,
        referenceType: `${correctionPrefix(correction.approved)}${correction.id}`,
        referenceId: correction.requestId,
        requestDays: difference,
        delta: balanceAfter.minus(available),
        balanceAfter,
        actorId: correction.actorId,
        reason: correction.reason,
      },
    });
    changes.push({
      leaveYear,
      previousDays: previous.toString(),
      revisedDays: revised.toString(),
      availableBefore: available.toString(),
      availableAfter: balanceAfter.toString(),
      expiredDays: expired.minus(balance.expired).toString(),
    });
  }
  return changes;
}
