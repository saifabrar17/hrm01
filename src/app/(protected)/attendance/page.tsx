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
import {
  MyAttendancePunchCard,
  type PunchCardRecordView,
} from "@/modules/attendance/components/my-attendance-punch-card";
import { myAttendanceQuerySchema } from "@/modules/attendance/schemas";
import { getMyAttendance } from "@/modules/attendance/service";
import {
  formatDhakaDate,
  formatDhakaTime,
  parseDateOnlyToUtcMidnight,
} from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";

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

function toPunchView(
  record: {
    id: string;
    attendanceDate: Date;
    status: AttendanceStatus;
    checkInAt: Date | null;
    checkOutAt: Date | null;
    lateMinutes: number;
    workedMinutes: number;
    isOverridden: boolean;
    overrideReason: string | null;
  } | null,
): PunchCardRecordView | null {
  if (!record) return null;
  return {
    id: record.id,
    attendanceDateLabel: formatDhakaDate(record.attendanceDate),
    status: record.status,
    checkInLabel: record.checkInAt ? formatDhakaTime(record.checkInAt) : null,
    checkOutLabel: record.checkOutAt
      ? formatDhakaTime(record.checkOutAt)
      : null,
    lateMinutes: record.lateMinutes,
    workedMinutes: record.workedMinutes,
    isOverridden: record.isOverridden,
    overrideReason: record.overrideReason,
  };
}

export default async function MyAttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser("/attendance");
  const rawParams = await searchParams;
  const parsed = myAttendanceQuerySchema.safeParse({
    month: strParam(rawParams.month),
  });

  const data = await getMyAttendance(
    user,
    parsed.success ? parsed.data : undefined,
  );

  return (
    <main className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            My Attendance
          </h1>
          <p className="text-muted-foreground text-sm">
            All dates and times are displayed in Asia/Dhaka (UTC+6).
          </p>
        </div>

        <form method="GET" className="flex items-center gap-2">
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

      <MyAttendancePunchCard
        punchState={data.punchState}
        todayDateLabel={formatDhakaDate(
          parseDateOnlyToUtcMidnight(data.todayDateStr),
        )}
        shift={data.hasEmployeeProfile ? data.shift : undefined}
        openRecord={toPunchView(data.openRecord)}
        todayRecord={toPunchView(data.todayRecord)}
      />

      {data.hasEmployeeProfile ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Monthly Summary ({data.month})</CardTitle>
              <CardDescription>
                Totals across your recorded attendance for this month.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-5 lg:grid-cols-9">
                <div>
                  <p className="text-muted-foreground text-xs">Present</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.present}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Late</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.late}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Half-Day</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.halfDay}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Absent</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.absent}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">On Leave</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.onLeave}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Weekend</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.weekend}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Holiday</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.holiday}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">
                    Missing Check-out
                  </p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.incompleteCount}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Worked Hours</p>
                  <p className="mt-1 text-lg font-semibold">
                    {data.summary.totalWorkedHours}h
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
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
                      colSpan={8}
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
                        {record.lateMinutes > 0
                          ? `${record.lateMinutes}m`
                          : "—"}
                      </TableCell>
                      <TableCell>
                        {formatWorked(record.workedMinutes)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {record.isIncomplete ? (
                            <Badge variant="destructive">
                              Missing Check-out
                            </Badge>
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
        </>
      ) : null}
    </main>
  );
}
