import { notFound } from "next/navigation";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import {
  StatusBadge,
  attendanceStatusTone,
} from "@/components/ui/status-badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { teamAttendanceQuerySchema } from "@/modules/attendance/schemas";
import { getTeamAttendance } from "@/modules/attendance/service";
import { formatDhakaDate, formatDhakaTime } from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";
import { getAccessScope } from "@/modules/auth/scope";

export const instant = false;

function strParam(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function formatWorked(minutes: number): string {
  if (minutes <= 0) return "—";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default async function TeamAttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser("/attendance/team");
  const scope = getAccessScope(user, "attendance");
  if (scope !== "team" && scope !== "all") {
    notFound();
  }

  const rawParams = await searchParams;
  const parsed = teamAttendanceQuerySchema.safeParse({
    month: strParam(rawParams.month),
    employeeId: strParam(rawParams.employeeId),
  });

  let data;
  let filterError: string | null = null;
  try {
    data = await getTeamAttendance(
      user,
      parsed.success ? parsed.data : undefined,
    );
  } catch (error) {
    filterError =
      error instanceof Error
        ? error.message
        : "Unable to load selected team member.";
    data = await getTeamAttendance(user, {
      month: parsed.success ? parsed.data.month : undefined,
    });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team Attendance"
        description="Direct reports and headed department members (Asia/Dhaka)."
        action={
          <form method="GET" className="flex flex-wrap items-center gap-2">
            <label htmlFor="month" className="text-sm font-medium">
              Month
            </label>
            <Input
              id="month"
              name="month"
              type="month"
              defaultValue={data.month}
              className="w-44"
            />
            <Button type="submit" variant="outline" size="sm">
              Apply
            </Button>
          </form>
        }
      />

      {filterError ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {filterError}
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Team Monthly Summary ({data.month})</CardTitle>
          <CardDescription>
            Per-employee attendance totals for your team.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.members.length === 0 ? (
            <EmptyState
              variant="no-data"
              title="No team members found"
              description="Direct reports and headed department members will appear here."
            />
          ) : (
            <div className="rounded-md border">
              <Table aria-label="Team monthly attendance summary">
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Employee</TableHead>
                    <TableHead scope="col">Department</TableHead>
                    <TableHead scope="col">Present</TableHead>
                    <TableHead scope="col">Late</TableHead>
                    <TableHead scope="col">Half-Day</TableHead>
                    <TableHead scope="col">Absent</TableHead>
                    <TableHead scope="col">Missing Out</TableHead>
                    <TableHead scope="col">Worked</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.members.map(({ employee, summary }) => (
                    <TableRow key={employee.id}>
                      <TableCell className="font-medium">
                        {employee.employeeCode} · {employee.firstName}{" "}
                        {employee.lastName}
                      </TableCell>
                      <TableCell>{employee.department.name}</TableCell>
                      <TableCell>{summary.present}</TableCell>
                      <TableCell>{summary.late}</TableCell>
                      <TableCell>{summary.halfDay}</TableCell>
                      <TableCell>{summary.absent}</TableCell>
                      <TableCell>{summary.incompleteCount}</TableCell>
                      <TableCell>{summary.totalWorkedHours}h</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Team Daily Log ({data.month})</h2>
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Employee</TableHead>
                <TableHead>Shift</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Check In</TableHead>
                <TableHead>Check Out</TableHead>
                <TableHead>Late</TableHead>
                <TableHead>Worked</TableHead>
                <TableHead>Flags</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.records.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={9}
                    className="text-muted-foreground py-8 text-center text-sm"
                  >
                    No attendance records found for {data.month}.
                  </TableCell>
                </TableRow>
              ) : (
                data.records.map((record) => (
                  <TableRow key={record.id}>
                    <TableCell className="font-medium">
                      {formatDhakaDate(record.attendanceDate)}
                    </TableCell>
                    <TableCell>
                      {record.employee.employeeCode} ·{" "}
                      {record.employee.firstName} {record.employee.lastName}
                    </TableCell>
                    <TableCell>{record.shift.name}</TableCell>
                    <TableCell>
                      <StatusBadge tone={attendanceStatusTone[record.status]}>
                        {record.status}
                      </StatusBadge>
                    </TableCell>
                    <TableCell>
                      {record.checkInAt
                        ? formatDhakaTime(record.checkInAt)
                        : "—"}
                    </TableCell>
                    <TableCell>
                      {record.checkOutAt
                        ? formatDhakaTime(record.checkOutAt)
                        : "—"}
                    </TableCell>
                    <TableCell>
                      {record.lateMinutes > 0 ? `${record.lateMinutes}m` : "—"}
                    </TableCell>
                    <TableCell>{formatWorked(record.workedMinutes)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {record.isIncomplete ? (
                          <StatusBadge tone="warning">
                            Missing Check-out
                          </StatusBadge>
                        ) : null}
                        {record.isOverridden ? (
                          <StatusBadge tone="info">Overridden</StatusBadge>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  );
}
