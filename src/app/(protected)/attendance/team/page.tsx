import { notFound } from "next/navigation";
import { AttendanceStatus } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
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

function statusBadgeVariant(
  status: AttendanceStatus,
): "default" | "secondary" | "destructive" | "outline" {
  switch (status) {
    case AttendanceStatus.PRESENT:
      return "default";
    case AttendanceStatus.LATE:
    case AttendanceStatus.HALF_DAY:
      return "secondary";
    case AttendanceStatus.ABSENT:
      return "destructive";
    default:
      return "outline";
  }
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
    <main className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Team Attendance
          </h1>
          <p className="text-muted-foreground text-sm">
            Direct reports and headed department members (Asia/Dhaka).
          </p>
        </div>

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
      </div>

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
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Department</TableHead>
                  <TableHead>Present</TableHead>
                  <TableHead>Late</TableHead>
                  <TableHead>Half-Day</TableHead>
                  <TableHead>Absent</TableHead>
                  <TableHead>Missing Out</TableHead>
                  <TableHead>Worked</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.members.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="text-muted-foreground py-6 text-center text-sm"
                    >
                      No team members found.
                    </TableCell>
                  </TableRow>
                ) : (
                  data.members.map(({ employee, summary }) => (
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
                  ))
                )}
              </TableBody>
            </Table>
          </div>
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
                      <Badge variant={statusBadgeVariant(record.status)}>
                        {record.status}
                      </Badge>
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
                          <Badge variant="destructive">Missing Check-out</Badge>
                        ) : null}
                        {record.isOverridden ? (
                          <Badge variant="secondary">Overridden</Badge>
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
    </main>
  );
}
