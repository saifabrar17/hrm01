import { LeaveRequestStatus, LeaveType } from "@prisma/client";
import { io } from "next/cache";
import Link from "next/link";
import { StatusBadge, leaveStatusTone } from "@/components/ui/status-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDhakaDate, toDhakaDateString } from "@/modules/attendance/time";
import type { AuthUser } from "@/modules/auth/scope";
import { hasPermission } from "@/modules/auth/permissions";
import {
  LeaveCancellationForm,
  LeaveCorrectionForm,
} from "@/modules/leave/components/leave-maintenance-form";
import {
  LeaveReviewerAssignment,
  LeaveReviewForm,
} from "@/modules/leave/components/leave-review-form";
import {
  formatLeaveDays,
  leaveDurationLabels,
  leaveStatusLabels,
  leaveTypeLabels,
} from "@/modules/leave/labels";
import {
  getLeaveMaintenanceQueue,
  getLeaveReviewQueue,
} from "@/modules/leave/review";

type Assignment = Awaited<
  ReturnType<typeof getLeaveReviewQueue>
>["assignments"][number];

function RequestSummary({ request }: { request: Assignment }) {
  const start = formatDhakaDate(request.startDate);
  const end = formatDhakaDate(request.endDate);
  return (
    <CardHeader>
      <CardTitle>
        {request.employee.firstName} {request.employee.lastName}
      </CardTitle>
      <CardDescription>
        {request.employee.employeeCode} · {request.employee.department.name}
      </CardDescription>
      <p className="text-sm">
        {leaveTypeLabels[request.leaveType]} ·{" "}
        {formatLeaveDays(request.totalDays)} ·{" "}
        {leaveDurationLabels[request.durationType]}
      </p>
      <p className="text-muted-foreground text-sm">
        {start === end ? start : `${start} – ${end}`}
      </p>
      {request.recalculationRequired && (
        <StatusBadge tone="warning">Needs recalculation</StatusBadge>
      )}
    </CardHeader>
  );
}

export async function LeaveApprovalQueue({
  actor,
  stage,
  maintenancePage,
}: {
  actor: AuthUser;
  stage: "hr" | "manager";
  maintenancePage?: string | string[];
}) {
  const hr = stage === "hr";
  const pageNumber =
    typeof maintenancePage === "string" ? Number(maintenancePage) : 1;
  const page =
    Number.isInteger(pageNumber) && pageNumber > 0 && pageNumber <= 100000
      ? pageNumber
      : 1;
  await io();
  const now = new Date();
  const today = toDhakaDateString(now);
  const [queue, maintenance] = await Promise.all([
    getLeaveReviewQueue(actor, stage),
    getLeaveMaintenanceQueue(actor, stage, page, undefined, now),
  ]);
  return (
    <main className="max-w-4xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {hr ? "HR leave reviews" : "Manager leave reviews"}
        </h1>
        <p className="text-muted-foreground text-sm">
          {hr
            ? "Review new requests before they go to a second reviewer."
            : "Review requests that have passed HR review."}
        </p>
        {hr && hasPermission(actor.role, "leave:policy_write") && (
          <Link href="/leave/rollover" className="text-sm underline">
            Year-end leave rollover
          </Link>
        )}
      </div>

      {queue.requests.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No requests are waiting for your review.
        </p>
      ) : (
        <div className="space-y-4">
          {queue.requests.map((request) => (
            <Card key={request.id}>
              <RequestSummary request={request} />
              <CardContent className="space-y-4">
                {hr && (
                  <div className="space-y-2 text-sm">
                    {"reason" in request &&
                      typeof request.reason === "string" && (
                        <p className="wrap-break-word whitespace-pre-wrap">
                          {request.reason}
                        </p>
                      )}
                    <p className="text-muted-foreground text-xs">
                      {request.assignedApprover
                        ? `Second reviewer · ${request.assignedApprover}`
                        : "A second reviewer will need to be assigned."}
                    </p>
                  </div>
                )}
                <LeaveReviewForm
                  requestId={request.id}
                  stage={stage}
                  proofRequired={
                    "proofRequired" in request && request.proofRequired === true
                  }
                  recalculationRequired={request.recalculationRequired}
                />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {hr && queue.assignments.length > 0 && (
        <section aria-labelledby="leave-needs-reviewer" className="space-y-3">
          <h2 id="leave-needs-reviewer" className="text-base font-semibold">
            Needs a second reviewer
          </h2>
          {queue.assignments.map((request) => (
            <Card key={request.id}>
              <RequestSummary request={request} />
              <CardContent>
                <LeaveReviewerAssignment
                  requestId={request.id}
                  reviewers={queue.reviewers
                    .filter(
                      (reviewer) =>
                        reviewer.id !== request.employeeId &&
                        reviewer.userId !== request.hrReviewerId,
                    )
                    .map((reviewer) => ({
                      id: reviewer.id,
                      label: `${reviewer.firstName} ${reviewer.lastName} · ${reviewer.employeeCode}`,
                    }))}
                />
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      <section
        id="leave-maintenance"
        aria-labelledby="leave-maintenance-heading"
        className="space-y-3"
      >
        <h2 id="leave-maintenance-heading" className="text-base font-semibold">
          {hr ? "Cancellations and corrections" : "Upcoming approved leave"}
        </h2>
        {maintenance.requests.length === 0 && (
          <p className="text-muted-foreground text-sm">
            No requests on this page.
          </p>
        )}
        {maintenance.requests.map((request) => {
          const startDate = toDhakaDateString(request.startDate);
          const canCancel =
            request.status === LeaveRequestStatus.APPROVED && startDate > today;
          return (
            <Card key={request.id}>
              <RequestSummary request={request} />
              <CardContent className="space-y-3">
                <StatusBadge tone={leaveStatusTone[request.status]}>
                  {leaveStatusLabels[request.status]}
                </StatusBadge>
                {canCancel && (
                  <LeaveCancellationForm
                    requestId={request.id}
                    version={request.version}
                  />
                )}
                {hr && (
                  <LeaveCorrectionForm
                    key={request.version}
                    requestId={request.id}
                    version={request.version}
                    startDate={startDate}
                    endDate={toDhakaDateString(request.endDate)}
                    initialDuration={request.durationType}
                    sickLeave={request.leaveType === LeaveType.SICK}
                  />
                )}
              </CardContent>
            </Card>
          );
        })}
        {(page > 1 || maintenance.hasNextPage) && (
          <nav aria-label="Leave request pages" className="flex gap-4 text-sm">
            {page > 1 && (
              <Link
                className="underline"
                href={`?maintenancePage=${page - 1}#leave-maintenance`}
              >
                Previous
              </Link>
            )}
            {maintenance.hasNextPage && (
              <Link
                className="underline"
                href={`?maintenancePage=${page + 1}#leave-maintenance`}
              >
                Next
              </Link>
            )}
          </nav>
        )}
      </section>
    </main>
  );
}
