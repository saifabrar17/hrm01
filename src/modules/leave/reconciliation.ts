import { LedgerEntryType, Prisma } from "@prisma/client";
import { ForbiddenError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { serializableTransaction } from "@/lib/transaction";
import { hasPermission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import { availableLeaveDays } from "@/modules/leave/accounting";
import { getActiveLeaveActor } from "@/modules/leave/cancellation";

/** Compare each materialized available balance to its opening baseline and later ledger deltas. */
export function reconcileLeaveBalances(
  actor: AuthUser,
  leaveYear: number,
  client = prisma,
) {
  if (!hasPermission(actor.role, "leave:policy_write"))
    throw new ForbiddenError();
  return serializableTransaction(
    client,
    async (tx) => {
      const user = await getActiveLeaveActor(tx, actor.id);
      if (!hasPermission(user.role, "leave:policy_write"))
        throw new ForbiddenError();
      const balances = await tx.leaveBalance.findMany({
        where: { leaveYear },
        orderBy: [{ employeeId: "asc" }, { leaveType: "asc" }],
      });
      const entries = await tx.leaveLedgerEntry.findMany({
        where: { leaveYear },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          employeeId: true,
          leaveType: true,
          entryType: true,
          balanceAfter: true,
          delta: true,
        },
      });
      const expected = new Map<string, Prisma.Decimal>();
      for (const entry of entries) {
        const key = `${entry.employeeId}:${entry.leaveType}`;
        const available = expected.get(key) ?? new Prisma.Decimal(0);
        expected.set(
          key,
          entry.entryType === LedgerEntryType.OPENING_BALANCE
            ? entry.balanceAfter
            : available.plus(entry.delta),
        );
      }
      const discrepancies = balances.flatMap((row) => {
        const key = `${row.employeeId}:${row.leaveType}`;
        const ledger = expected.get(key) ?? new Prisma.Decimal(0);
        expected.delete(key);
        const actual = availableLeaveDays(row);
        return actual.eq(ledger)
          ? []
          : [
              {
                employeeId: row.employeeId,
                leaveType: row.leaveType,
                actual: actual.toString(),
                expected: ledger.toString(),
              },
            ];
      });
      const missingBalances = [...expected].map(([key, amount]) => ({
        key,
        expected: amount.toString(),
      }));
      return {
        leaveYear,
        balancesChecked: balances.length,
        discrepancies,
        missingBalances,
      };
    },
    { timeout: 30_000 },
  );
}
