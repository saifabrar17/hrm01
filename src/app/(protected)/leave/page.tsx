import { LeaveRequestStatus } from "@prisma/client";
import { io } from "next/cache";
import Link from "next/link";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge, leaveStatusTone } from "@/components/ui/status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ForbiddenError } from "@/lib/errors";
import { formatDhakaDate, toDhakaDateString } from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { LeaveCancellationForm } from "@/modules/leave/components/leave-maintenance-form";
import { LeaveRequestForm } from "@/modules/leave/components/leave-request-form";
import {
  formatLeaveDays,
  leaveDurationLabels,
  leaveStatusLabels,
  leaveTypeLabels,
  selfServiceLeaveTypes,
} from "@/modules/leave/labels";
import {
  getMyLeaveBalances,
  getMyLeaveRequests,
} from "@/modules/leave/service";

export const instant = false;

export default async function MyLeavePage({
  searchParams,
}: {
  searchParams: Promise<{ requestPage?: string | string[] }>;
}) {
  const user = await requirePageUser("/leave");
  await io();
  const { requestPage } = await searchParams;
  const parsedPage = typeof requestPage === "string" ? Number(requestPage) : 1;
  const page =
    Number.isInteger(parsedPage) && parsedPage > 0 && parsedPage <= 100000
      ? parsedPage
      : 1;
  const now = new Date();
  const year = toDhakaDateString(now).slice(0, 4);
  const data =
    user.employeeId && hasPermission(user.role, "leave:read")
      ? await Promise.all([
          getMyLeaveBalances(user, undefined, now),
          getMyLeaveRequests(user, page),
        ])
          .then(([balances, requests]) => ({ balances, requests }))
          .catch((error: unknown) => {
            if (error instanceof ForbiddenError) return null;
            throw error;
          })
      : null;

  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader
        title="My Leave"
        description={`Track your ${year} leave balances and submit or withdraw requests.`}
      />
      {data ? (
        <>
          <section aria-labelledby="leave-balances" className="space-y-3">
            <h2 id="leave-balances" className="text-base font-semibold">
              {year} leave balances
            </h2>
            {data.balances.length ? (
              <div className="grid gap-3 sm:grid-cols-3">
                {selfServiceLeaveTypes.map((leaveType) => {
                  const balance = data.balances.find(
                    (row) => row.leaveType === leaveType,
                  );
                  return (
                    <StatCard
                      key={leaveType}
                      label={leaveTypeLabels[leaveType]}
                      value={balance ? formatLeaveDays(balance.available) : "—"}
                      state={balance ? "default" : "empty"}
                      detail={
                        balance
                          ? `Available · ${formatLeaveDays(balance.pending)} reserved`
                          : "No balance record"
                      }
                    />
                  );
                })}
              </div>
            ) : (
              <EmptyState
                variant="no-data"
                title={`No leave balances for ${year}`}
                description="Leave balances will appear here once initialized for your tenure."
              />
            )}
          </section>

          {hasPermission(user.role, "leave:apply") && <LeaveRequestForm />}

          <Card id="leave-requests" className="min-w-0">
            <CardHeader>
              <CardTitle>
                <h2>Recent requests</h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {data.requests.rows.length ? (
                <Table aria-label="Recent leave requests">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Leave type</TableHead>
                      <TableHead>Dates</TableHead>
                      <TableHead>Days</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.requests.rows.map((request) => {
                      const start = formatDhakaDate(request.startDate);
                      const end = formatDhakaDate(request.endDate);
                      return (
                        <TableRow key={request.id}>
                          <TableCell className="font-medium">
                            {leaveTypeLabels[request.leaveType]}
                          </TableCell>
                          <TableCell>
                            {start === end ? start : `${start} – ${end}`}
                            <div className="text-muted-foreground text-xs">
                              {leaveDurationLabels[request.durationType]}
                            </div>
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {request.totalDays.toString()}
                          </TableCell>
                          <TableCell>
                            <StatusBadge tone={leaveStatusTone[request.status]}>
                              {leaveStatusLabels[request.status]}
                            </StatusBadge>
                            {request.status === LeaveRequestStatus.REJECTED && (
                              <p className="text-muted-foreground mt-1 max-w-xs text-xs break-words whitespace-normal">
                                {request.managerComment ?? request.hrComment}
                              </p>
                            )}
                            {request.cancellationReason && (
                              <p className="text-muted-foreground mt-1 max-w-xs text-xs break-words whitespace-normal">
                                {request.cancellationReason}
                              </p>
                            )}
                          </TableCell>
                          <TableCell>
                            {hasPermission(user.role, "leave:apply") &&
                              (request.status ===
                                LeaveRequestStatus.PENDING_HR ||
                                request.status ===
                                  LeaveRequestStatus.PENDING_MANAGER) && (
                                <LeaveCancellationForm
                                  requestId={request.id}
                                  version={request.updatedAt.toISOString()}
                                  withdrawal
                                />
                              )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState
                  variant="no-data"
                  title={
                    page === 1
                      ? "No leave requests yet"
                      : "No requests on this page"
                  }
                  description={
                    page === 1
                      ? "You haven’t submitted any leave requests yet."
                      : "Try returning to the first page."
                  }
                />
              )}
              {(page > 1 || data.requests.hasNextPage) && (
                <nav
                  aria-label="My leave request pages"
                  className="flex gap-4 text-sm"
                >
                  {page > 1 && (
                    <Link
                      className="underline"
                      href={`?requestPage=${page - 1}#leave-requests`}
                    >
                      Previous
                    </Link>
                  )}
                  {data.requests.hasNextPage && (
                    <Link
                      className="underline"
                      href={`?requestPage=${page + 1}#leave-requests`}
                    >
                      Next
                    </Link>
                  )}
                </nav>
              )}
            </CardContent>
          </Card>
        </>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>My Leave is unavailable</CardTitle>
            <CardDescription>
              An active employee profile with leave access is required.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}
