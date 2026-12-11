import {
  EmploymentType,
  LedgerEntryType,
  LeaveType,
  Prisma,
  type EmploymentHistory,
  type LeavePolicyConfig,
  type LeaveLedgerEntry,
} from "@prisma/client";
import {
  parseDateOnlyToUtcMidnight,
  toDhakaDateString,
} from "@/modules/attendance/time";
import {
  availableLeaveDays,
  isLeaveYearRolledOver,
} from "@/modules/leave/accounting";

export type LeaveTenure = Pick<
  EmploymentHistory,
  | "id"
  | "employeeId"
  | "joiningDate"
  | "confirmationDate"
  | "exitDate"
  | "employmentTypeAtStart"
>;

export function proRataLeaveQuota(
  joiningDate: Date,
  year: number,
  quota: Prisma.Decimal,
) {
  const joiningYear = joiningDate.getUTCFullYear();
  if (joiningYear < year) return quota;
  if (joiningYear > year) return new Prisma.Decimal(0);

  const months =
    11 - joiningDate.getUTCMonth() + (joiningDate.getUTCDate() <= 15 ? 1 : 0.5);
  return quota
    .times(months)
    .div(12)
    .times(2)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .div(2);
}

export function effectiveConfirmationDate(
  tenure: Pick<
    LeaveTenure,
    "joiningDate" | "confirmationDate" | "employmentTypeAtStart"
  >,
) {
  return (
    tenure.confirmationDate ??
    (tenure.employmentTypeAtStart === EmploymentType.PERMANENT
      ? tenure.joiningDate
      : null)
  );
}

export function completedEarnedMonths(
  tenure: LeaveTenure,
  year: number,
  asOf: Date,
) {
  const confirmed = effectiveConfirmationDate(tenure);
  if (!confirmed) return [];

  const today = parseDateOnlyToUtcMidnight(toDhakaDateString(asOf));
  return Array.from({ length: 12 }, (_, month) => ({
    start: new Date(Date.UTC(year, month, 1)),
    end: new Date(Date.UTC(year, month + 1, 0)),
  })).filter(
    ({ start, end }) =>
      start >= tenure.joiningDate &&
      start >= confirmed &&
      end < today &&
      (!tenure.exitDate || end <= tenure.exitDate),
  );
}

export async function ensureLeavePolicy(
  tx: Prisma.TransactionClient,
  year: number,
) {
  const existing = await tx.leavePolicyConfig.findUnique({
    where: { leaveYear: year },
  });
  if (existing) return existing;
  await tx.leavePolicyConfig.createMany({
    data: { leaveYear: year },
    skipDuplicates: true,
  });
  return tx.leavePolicyConfig.findUniqueOrThrow({ where: { leaveYear: year } });
}

async function grantTenureEntitlements(
  tx: Prisma.TransactionClient,
  tenure: LeaveTenure,
  actorId: string,
  asOf: Date,
  rehire = false,
) {
  const year = Math.max(
    Number(toDhakaDateString(asOf).slice(0, 4)),
    tenure.joiningDate.getUTCFullYear(),
  );
  const policy = await ensureLeavePolicy(tx, year);
  const existing = await tx.leaveBalance.findMany({
    where: { employeeId: tenure.employeeId, leaveYear: year },
  });
  const grants = await tx.leaveLedgerEntry.findMany({
    where: {
      referenceType: "TENURE_GRANT",
      referenceId: tenure.id,
      leaveYear: year,
    },
    select: { leaveType: true },
  });
  const entryType =
    year === tenure.joiningDate.getUTCFullYear()
      ? LedgerEntryType.PRO_RATA_GRANT
      : LedgerEntryType.INITIAL_GRANT;
  const entries: Prisma.LeaveLedgerEntryCreateManyInput[] = [];

  for (const [leaveType, quota] of [
    [LeaveType.SICK, policy.sickAnnualQuota],
    [LeaveType.CASUAL, policy.casualAnnualQuota],
    [LeaveType.EARNED, new Prisma.Decimal(0)],
  ] as const) {
    const balance = existing.find((row) => row.leaveType === leaveType);
    if (
      grants.some((entry) => entry.leaveType === leaveType) ||
      (balance && (!rehire || leaveType === LeaveType.EARNED))
    )
      continue;

    const entitled = proRataLeaveQuota(tenure.joiningDate, year, quota);
    let balanceAfter = entitled;
    if (balance) {
      const next = await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { entitled: { increment: entitled } },
      });
      balanceAfter = availableLeaveDays(next);
    } else {
      const inserted = await tx.leaveBalance.createMany({
        data: {
          employeeId: tenure.employeeId,
          leaveYear: year,
          leaveType,
          entitled,
        },
        skipDuplicates: true,
      });
      if (!inserted.count) continue;
    }
    entries.push({
      employeeId: tenure.employeeId,
      leaveYear: year,
      leaveType,
      entryType,
      delta: entitled,
      balanceAfter,
      referenceType: "TENURE_GRANT",
      referenceId: tenure.id,
      actorId,
    });
  }
  if (entries.length) await tx.leaveLedgerEntry.createMany({ data: entries });
  return policy;
}

export function unpaidEarnedMonths(
  tenure: LeaveTenure,
  year: number,
  asOf: Date,
  prior: Pick<
    LeaveLedgerEntry,
    "referenceId" | "entryType" | "openingBalance" | "createdAt"
  >[],
) {
  const posted = new Set(
    prior
      .filter((entry) => entry.entryType === LedgerEntryType.MONTHLY_ACCRUAL)
      .map((entry) => entry.referenceId),
  );
  const opening = prior.find(
    (entry) => entry.entryType === LedgerEntryType.OPENING_BALANCE,
  );
  const snapshot = opening?.openingBalance;
  // An imported positive accrual has no monthly provenance before its opening snapshot.
  const throughOpening =
    opening &&
    snapshot &&
    typeof snapshot === "object" &&
    !Array.isArray(snapshot) &&
    typeof snapshot.accrued === "string" &&
    new Prisma.Decimal(snapshot.accrued).gt(0)
      ? parseDateOnlyToUtcMidnight(toDhakaDateString(opening.createdAt))
      : null;
  return completedEarnedMonths(tenure, year, asOf)
    .map(({ start, end }) => ({
      end,
      referenceId: tenure.employeeId + ":" + start.toISOString().slice(0, 7),
    }))
    .filter(
      ({ end, referenceId }) =>
        !posted.has(referenceId) && (!throughOpening || end >= throughOpening),
    )
    .map(({ referenceId }) => referenceId);
}

export function earnedMonthEntry(
  key: { employeeId: string; leaveYear: number; leaveType: LeaveType },
  referenceId: string,
  rate: Prisma.Decimal,
  balanceAfter: Prisma.Decimal,
  actorId: string,
) {
  return {
    ...key,
    entryType: LedgerEntryType.MONTHLY_ACCRUAL,
    delta: rate,
    balanceAfter,
    referenceType: "MONTHLY_ACCRUAL",
    referenceId,
    actorId,
  };
}

export async function accrueEarnedLeave(
  tx: Prisma.TransactionClient,
  tenure: LeaveTenure,
  policy: Pick<LeavePolicyConfig, "leaveYear" | "earnedMonthlyAccrual">,
  actorId: string,
  asOf: Date,
) {
  const year = policy.leaveYear;
  const rate = policy.earnedMonthlyAccrual;
  if (
    rate.lte(0) ||
    !completedEarnedMonths(tenure, year, asOf).length ||
    (await isLeaveYearRolledOver(tx, year))
  )
    return;
  const key = {
    employeeId: tenure.employeeId,
    leaveYear: year,
    leaveType: LeaveType.EARNED,
  };
  const prior = await tx.leaveLedgerEntry.findMany({
    where: {
      ...key,
      entryType: {
        in: [LedgerEntryType.MONTHLY_ACCRUAL, LedgerEntryType.OPENING_BALANCE],
      },
    },
    select: {
      referenceId: true,
      entryType: true,
      openingBalance: true,
      createdAt: true,
    },
  });
  const due = unpaidEarnedMonths(tenure, year, asOf, prior);
  if (!due.length) return;
  const increase = rate.times(due.length);
  const balance = await tx.leaveBalance.upsert({
    where: { employeeId_leaveYear_leaveType: key },
    create: { ...key, accrued: increase },
    update: { accrued: { increment: increase } },
  });
  const before = availableLeaveDays(balance).minus(increase);
  await tx.leaveLedgerEntry.createMany({
    data: due.map((referenceId, index) =>
      earnedMonthEntry(
        key,
        referenceId,
        rate,
        before.plus(rate.times(index + 1)),
        actorId,
      ),
    ),
  });
}

export async function accrueEarnedLeaveForOpenPriorYear(
  tx: Prisma.TransactionClient,
  tenure: LeaveTenure,
  year: number,
  actorId: string,
  asOf: Date,
) {
  const priorYear = year - 1;
  if (!completedEarnedMonths(tenure, priorYear, asOf).length) return;
  const key = {
    employeeId: tenure.employeeId,
    leaveYear: priorYear,
    leaveType: LeaveType.EARNED,
  };
  const balance = await tx.leaveBalance.findUnique({
    where: { employeeId_leaveYear_leaveType: key },
    select: { id: true },
  });
  if (!balance) return;
  const rollover = await tx.leaveLedgerEntry.findFirst({
    where: {
      employeeId: tenure.employeeId,
      leaveType: LeaveType.EARNED,
      OR: [
        { leaveYear: priorYear, entryType: LedgerEntryType.YEAR_END_RESET },
        { leaveYear: year, entryType: LedgerEntryType.YEAR_END_CARRY_FORWARD },
      ],
    },
    select: { id: true },
  });
  if (rollover) return;
  const policy = await tx.leavePolicyConfig.findUnique({
    where: { leaveYear: priorYear },
  });
  if (policy) await accrueEarnedLeave(tx, tenure, policy, actorId, asOf);
}

export async function refreshLeaveEntitlements(
  tx: Prisma.TransactionClient,
  tenure: LeaveTenure,
  employmentType: EmploymentType,
  actorId: string,
  asOf: Date,
  rehire = false,
) {
  const policy = await grantTenureEntitlements(
    tx,
    tenure,
    actorId,
    asOf,
    rehire,
  );
  if (employmentType === EmploymentType.PERMANENT) {
    await accrueEarnedLeaveForOpenPriorYear(
      tx,
      tenure,
      policy.leaveYear,
      actorId,
      asOf,
    );
    await accrueEarnedLeave(tx, tenure, policy, actorId, asOf);
  }
}
