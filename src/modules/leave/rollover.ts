import { createHash } from "node:crypto";
import {
  EmployeeStatus,
  EmploymentType,
  LedgerEntryType,
  LeaveType,
  Prisma,
} from "@prisma/client";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { toDhakaDateString } from "@/modules/attendance/time";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import {
  availableLeaveDays,
  leaveRolloverAuditId,
} from "@/modules/leave/accounting";
import {
  getActiveLeaveActor,
  pendingLeaveStatuses,
} from "@/modules/leave/cancellation";
import {
  earnedMonthEntry,
  effectiveConfirmationDate,
  ensureLeavePolicy,
  proRataLeaveQuota,
  unpaidEarnedMonths,
} from "@/modules/leave/entitlements";
import { selfServiceLeaveTypes } from "@/modules/leave/labels";

const referenceType = "LEAVE_YEAR_ROLLOVER";
const zero = new Prisma.Decimal(0);
const maxBalanceColumn = new Prisma.Decimal("999.99");
export const leaveRolloverPermission = "leave:policy_write";

async function authorize(tx: Prisma.TransactionClient, actor: AuthUser) {
  if (!hasPermission(actor.role, leaveRolloverPermission))
    throw new ForbiddenError();
  const user = await getActiveLeaveActor(tx, actor.id);
  if (!hasPermission(user.role, leaveRolloverPermission))
    throw new ForbiddenError();
}

async function planRollover(
  tx: Prisma.TransactionClient,
  year: number,
  now: Date,
) {
  const currentYear = Number(toDhakaDateString(now).slice(0, 4));
  if (!Number.isInteger(year) || year < 1900 || year > currentYear)
    throw new ValidationError("Choose a valid leave year.");
  const nextYear = year + 1;
  const nextStart = new Date(`${nextYear}-01-01T00:00:00.000Z`);
  const cutover = new Date(`${nextYear}-01-01T00:00:00+06:00`);
  const start = new Date(`${year}-01-01T00:00:00.000Z`);
  const recorded = await tx.auditLog.findMany({
    where: {
      id: { in: [leaveRolloverAuditId(year), leaveRolloverAuditId(nextYear)] },
    },
    select: { id: true, createdAt: true },
  });
  const completed = recorded.find(
    ({ id }) => id === leaveRolloverAuditId(year),
  );
  const blockers: string[] = [];
  if (completed)
    return {
      year,
      nextYear,
      completedAt: completed.createdAt.toISOString(),
      blockers,
      rows: [],
      rate: zero,
    };
  if (recorded.length)
    blockers.push(`Leave year ${nextYear} is already closed.`);
  if (now < cutover)
    blockers.push(`Rollover opens on 1 January ${nextYear} in Dhaka.`);

  const priorOpen = await tx.$queryRaw<{ leaveYear: number }[]>`
    SELECT MIN(b."leaveYear")::integer AS "leaveYear" FROM "LeaveBalance" b
    WHERE b."leaveYear" < ${year} AND b."leaveType"::text IN (${Prisma.join(selfServiceLeaveTypes)})
      AND (b."pending" > 0 OR b."entitled" + b."carriedForward" + b."accrued" > b."used" + b."pending" + b."expired")
      AND NOT EXISTS (SELECT 1 FROM "AuditLog" a WHERE a.id = ${"leave-year-rollover:"} || b."leaveYear"::text)
    HAVING COUNT(*) > 0`;
  if (priorOpen[0])
    blockers.push(`Close leave year ${priorOpen[0].leaveYear} first.`);

  const policies = await tx.leavePolicyConfig.findMany({
    where: { leaveYear: { in: [year, nextYear] } },
  });
  const closingPolicy = policies.find((policy) => policy.leaveYear === year);
  const openingPolicy = policies.find(
    (policy) => policy.leaveYear === nextYear,
  );
  const rate = closingPolicy?.earnedMonthlyAccrual ?? new Prisma.Decimal(1);
  const cap = closingPolicy?.earnedMaxCarryForward ?? new Prisma.Decimal(40);
  const balances = await tx.leaveBalance.findMany({
    where: {
      leaveYear: { in: [year, nextYear] },
      leaveType: { in: [...selfServiceLeaveTypes] },
    },
  });
  const employees = await tx.employee.findMany({
    where: {
      OR: [
        {
          status: EmployeeStatus.ACTIVE,
          employmentHistory: {
            some: { joiningDate: { lte: nextStart }, exitDate: null },
          },
        },
        {
          leaveBalances: {
            some: {
              leaveYear: year,
              leaveType: { in: [...selfServiceLeaveTypes] },
            },
          },
        },
      ],
    },
    orderBy: [{ employeeCode: "asc" }, { id: "asc" }],
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      status: true,
      employmentType: true,
      employmentHistory: {
        where: { exitDate: null, joiningDate: { lte: nextStart } },
        orderBy: [{ joiningDate: "desc" }, { id: "desc" }],
        take: 1,
      },
    },
  });
  const accruals = await tx.leaveLedgerEntry.findMany({
    where: {
      leaveYear: year,
      leaveType: LeaveType.EARNED,
      entryType: {
        in: [LedgerEntryType.MONTHLY_ACCRUAL, LedgerEntryType.OPENING_BALANCE],
      },
    },
    select: {
      employeeId: true,
      entryType: true,
      referenceId: true,
      openingBalance: true,
      createdAt: true,
    },
  });
  const pendingRequests = await tx.leaveRequest.count({
    where: {
      status: { in: pendingLeaveStatuses },
      slots: {
        some: { releasedAt: null, date: { gte: start, lt: nextStart } },
      },
    },
  });
  if (
    pendingRequests ||
    balances.some((row) => row.leaveYear === year && row.pending.gt(0))
  ) {
    blockers.push(
      `Settle all ${year} reservations before running rollover (${pendingRequests} pending requests with ${year} slots).`,
    );
  }
  if (rate.lt(0) || cap.lt(0))
    blockers.push(`Review the accrual rate and carry-forward cap for ${year}.`);

  const byBalance = new Map(
    balances.map((b) => [`${b.employeeId}:${b.leaveYear}:${b.leaveType}`, b]),
  );
  const byAccrual = new Map<string, typeof accruals>();
  for (const entry of accruals) {
    const group = byAccrual.get(entry.employeeId);
    if (group) group.push(entry);
    else byAccrual.set(entry.employeeId, [entry]);
  }
  const rows = employees.flatMap((employee) => {
    const tenure =
      employee.status === EmployeeStatus.ACTIVE
        ? employee.employmentHistory[0]
        : undefined;
    const confirmed = tenure && effectiveConfirmationDate(tenure);
    const canCarry = Boolean(
      confirmed &&
      confirmed < nextStart &&
      employee.employmentType === EmploymentType.PERMANENT,
    );
    return selfServiceLeaveTypes.flatMap((leaveType) => {
      const source = byBalance.get(`${employee.id}:${year}:${leaveType}`);
      const target = byBalance.get(`${employee.id}:${nextYear}:${leaveType}`);
      const months =
        leaveType === LeaveType.EARNED && canCarry && tenure && rate.gt(0)
          ? unpaidEarnedMonths(
              tenure,
              year,
              cutover,
              byAccrual.get(employee.id) ?? [],
            )
          : [];
      const accrued = rate.times(months.length);
      const available = (source ? availableLeaveDays(source) : zero).plus(
        accrued,
      );
      const carry =
        leaveType === LeaveType.EARNED && canCarry
          ? Prisma.Decimal.min(available, Prisma.Decimal.max(cap, zero))
          : zero;
      const initialize = Boolean(tenure && !target);
      if (!source && !months.length && !initialize && carry.isZero()) return [];
      const quota =
        leaveType === LeaveType.SICK
          ? (openingPolicy?.sickAnnualQuota ?? new Prisma.Decimal(10))
          : leaveType === LeaveType.CASUAL
            ? (openingPolicy?.casualAnnualQuota ?? new Prisma.Decimal(7))
            : zero;
      const grant =
        initialize && tenure
          ? proRataLeaveQuota(tenure.joiningDate, nextYear, quota)
          : zero;
      return [
        {
          employeeId: employee.id,
          employeeCode: employee.employeeCode,
          employeeName: `${employee.firstName} ${employee.lastName}`,
          leaveType,
          source,
          target,
          initialize,
          grant,
          tenureId: tenure?.id,
          joinedInNewYear: tenure?.joiningDate.getUTCFullYear() === nextYear,
          months,
          accrued,
          available,
          carry,
          lapse: available.minus(carry),
        },
      ];
    });
  });
  for (const row of rows) {
    if (row.carry.gt(0) && row.target?.carriedForward.gt(0)) {
      blockers.push(
        `${row.employeeCode} already has ${nextYear} Earned Leave carry-forward. Reconcile the existing credit first.`,
      );
    }
    if (
      row.grant.lt(0) ||
      row.grant.gt(maxBalanceColumn) ||
      (row.source?.accrued ?? zero).plus(row.accrued).gt(maxBalanceColumn) ||
      (row.source?.expired ?? zero).plus(row.available).gt(maxBalanceColumn)
    ) {
      blockers.push(
        `${row.employeeCode} has a ${row.leaveType.toLowerCase()} balance outside the supported range.`,
      );
    }
  }
  if (!rows.length)
    blockers.push(
      "There are no balances or grants to roll over for this year.",
    );
  return { year, nextYear, completedAt: null, blockers, rows, rate };
}

type RolloverPlan = Awaited<ReturnType<typeof planRollover>>;

function publicPreview(plan: RolloverPlan) {
  const rows = plan.rows.map((row) => ({
    employeeCode: row.employeeCode,
    employeeName: row.employeeName,
    leaveType: row.leaveType,
    pending: (row.source?.pending ?? zero).toString(),
    accrual: row.accrued.toString(),
    close: row.available.toString(),
    carry: row.carry.toString(),
    expire: row.lapse.toString(),
    grant: row.grant.toString(),
  }));
  const totals = {
    close: plan.rows
      .reduce((sum, row) => sum.plus(row.available), zero)
      .toString(),
    carry: plan.rows.reduce((sum, row) => sum.plus(row.carry), zero).toString(),
    expire: plan.rows
      .reduce((sum, row) => sum.plus(row.lapse), zero)
      .toString(),
  };
  return {
    year: plan.year,
    nextYear: plan.nextYear,
    completedAt: plan.completedAt,
    blockers: plan.blockers,
    rows,
    totals,
    version: createHash("sha256").update(JSON.stringify(plan)).digest("hex"),
  };
}

export function previewLeaveRollover(
  actor: AuthUser,
  year: number,
  client = prisma,
  now = new Date(),
) {
  return serializableTransaction(
    client,
    async (tx) => {
      await authorize(tx, actor);
      return publicPreview(await planRollover(tx, year, now));
    },
    { timeout: 30_000 },
  );
}

export function runLeaveRollover(
  actor: AuthUser,
  year: number,
  version: string,
  client = prisma,
  now = new Date(),
) {
  return serializableTransaction(
    client,
    async (tx) => {
      await authorize(tx, actor);
      const plan = await planRollover(tx, year, now);
      if (plan.completedAt) return publicPreview(plan);
      const [blocker] = plan.blockers;
      if (blocker) throw new ConflictError(blocker);
      const preview = publicPreview(plan);
      if (preview.version !== version)
        throw new ConflictError(
          "Balances changed. Refresh the preview before running rollover.",
        );

      const marker = await tx.auditLog.createMany({
        data: {
          id: leaveRolloverAuditId(year),
          actorId: actor.id,
          action: "LEAVE_YEAR_ROLLED_OVER",
          entityType: "LeaveYear",
          entityId: String(year),
          afterJson: {
            nextYear: plan.nextYear,
            balances: plan.rows.length,
            ...preview.totals,
          },
        },
        skipDuplicates: true,
      });
      if (!marker.count)
        throw new ConflictError(
          "This leave year has already been rolled over.",
        );
      await ensureLeavePolicy(tx, plan.nextYear);
      await writeRolloverBalances(tx, plan, actor.id);
      return { ...preview, completedAt: now.toISOString() };
    },
    { timeout: 60_000 },
  );
}

async function writeRolloverBalances(
  tx: Prisma.TransactionClient,
  plan: RolloverPlan,
  actorId: string,
) {
  const creates: Prisma.LeaveBalanceCreateManyInput[] = [];
  const updates: {
    id: string;
    accrued: Prisma.Decimal;
    expired: Prisma.Decimal;
    carry: Prisma.Decimal;
  }[] = [];
  const entries: Prisma.LeaveLedgerEntryCreateManyInput[] = [];
  for (const row of plan.rows) {
    const source = {
      employeeId: row.employeeId,
      leaveYear: plan.year,
      leaveType: row.leaveType,
    };
    const target = { ...source, leaveYear: plan.nextYear };
    const reference = {
      referenceType,
      referenceId: `${plan.year}:${row.employeeId}`,
      actorId,
    };
    if (row.source || row.months.length) {
      if (!row.source)
        creates.push({
          ...source,
          accrued: row.accrued,
          expired: row.available,
        });
      else if (row.available.gt(0))
        updates.push({
          id: row.source.id,
          accrued: row.accrued,
          expired: row.available,
          carry: zero,
        });
      const before = row.available.minus(row.accrued);
      entries.push(
        ...row.months.map((month, index) =>
          earnedMonthEntry(
            source,
            month,
            plan.rate,
            before.plus(plan.rate.times(index + 1)),
            actorId,
          ),
        ),
      );
      entries.push({
        ...source,
        ...reference,
        entryType: LedgerEntryType.YEAR_END_RESET,
        delta: row.available.negated(),
        balanceAfter: zero,
      });
    }
    if (row.initialize) {
      creates.push({
        ...target,
        entitled: row.grant,
        carriedForward: row.carry,
      });
      entries.push({
        ...target,
        actorId,
        referenceType: "TENURE_GRANT",
        referenceId: row.tenureId,
        entryType: row.joinedInNewYear
          ? LedgerEntryType.PRO_RATA_GRANT
          : LedgerEntryType.INITIAL_GRANT,
        delta: row.grant,
        balanceAfter: row.grant,
      });
    } else if (row.target && row.carry.gt(0)) {
      updates.push({
        id: row.target.id,
        accrued: zero,
        expired: zero,
        carry: row.carry,
      });
    }
    if (row.carry.gt(0))
      entries.push({
        ...target,
        ...reference,
        entryType: LedgerEntryType.YEAR_END_CARRY_FORWARD,
        delta: row.carry,
        balanceAfter: (row.target
          ? availableLeaveDays(row.target)
          : row.grant
        ).plus(row.carry),
      });
  }
  if (creates.length) await tx.leaveBalance.createMany({ data: creates });
  for (let start = 0; start < updates.length; start += 500) {
    const values = updates
      .slice(start, start + 500)
      .map(
        ({ id, accrued, expired, carry }) =>
          Prisma.sql`(${id}, ${accrued}::numeric, ${expired}::numeric, ${carry}::numeric)`,
      );
    await tx.$executeRaw`UPDATE "LeaveBalance" b SET "accrued" = b."accrued" + v.accrued,
      "expired" = b."expired" + v.expired, "carriedForward" = b."carriedForward" + v.carry,
      "updatedAt" = CURRENT_TIMESTAMP
      FROM (VALUES ${Prisma.join(values)}) AS v(id, accrued, expired, carry) WHERE v.id = b.id`;
  }
  if (entries.length) await tx.leaveLedgerEntry.createMany({ data: entries });
}
