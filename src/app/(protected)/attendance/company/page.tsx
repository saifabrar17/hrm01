import Link from "next/link";
import { notFound } from "next/navigation";
import { AttendanceStatus } from "@prisma/client";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
  FinalizeAttendanceControl,
  OverrideAttendanceButton,
} from "@/modules/attendance/components/company-attendance-controls";
import { companyAttendanceQuerySchema } from "@/modules/attendance/schemas";
import { getCompanyAttendance } from "@/modules/attendance/service";
import {
  addDaysToDateString,
  formatDhakaDate,
  formatDhakaTime,
  toDhakaDateString,
  toDhakaTimeString,
} from "@/modules/attendance/time";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { getAccessScope } from "@/modules/auth/scope";
import { listDepartments } from "@/modules/departments/service";
import { listEmployees } from "@/modules/employees/service";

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

function toDhakaDateTimeLocal(date: Date | null): string {
  if (!date) return "";
  return `${toDhakaDateString(date)}T${toDhakaTimeString(date)}`;
}

function buildPageHref(
  params: Record<string, string | undefined>,
  page: number,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) sp.set(k, v);
  }
  sp.set("page", String(page));
  return `/attendance/company?${sp.toString()}`;
}

export default async function CompanyAttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePageUser("/attendance/company");
  if (getAccessScope(user, "attendance") !== "all") {
    notFound();
  }

  const canOverride = hasPermission(user.role, "attendance:override");
  const rawParams = await searchParams;
  const parsed = companyAttendanceQuerySchema.safeParse({
    from: strParam(rawParams.from),
    to: strParam(rawParams.to),
    departmentId: strParam(rawParams.departmentId),
    status: strParam(rawParams.status),
    search: strParam(rawParams.search),
    page: strParam(rawParams.page),
    pageSize: strParam(rawParams.pageSize),
  });

  const queryError = parsed.success
    ? null
    : (parsed.error.issues[0]?.message ?? "Invalid filter parameters.");

  const [data, departments, employeesRes] = await Promise.all([
    getCompanyAttendance(user, parsed.success ? parsed.data : {}),
    listDepartments({ includeArchived: false }),
    listEmployees(user, {
      page: 1,
      pageSize: 100,
      sortBy: "employeeCode",
      sortDir: "asc",
    }),
  ]);

  const employeeOptions = employeesRes.items.map((e) => ({
    id: e.id,
    employeeCode: e.employeeCode,
    firstName: e.firstName,
    lastName: e.lastName,
  }));

  const yesterdayDhaka = addDaysToDateString(toDhakaDateString(new Date()), -1);

  const filterParams = {
    from: strParam(rawParams.from),
    to: strParam(rawParams.to),
    departmentId: strParam(rawParams.departmentId),
    status: strParam(rawParams.status),
    search: strParam(rawParams.search),
  };

  return (
    <main className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Company Attendance
          </h1>
          <p className="text-muted-foreground text-sm">
            Company-wide attendance logs (max 92 days per query, Asia/Dhaka).
          </p>
        </div>

        {canOverride && employeeOptions.length > 0 ? (
          <OverrideAttendanceButton employees={employeeOptions} />
        ) : null}
      </div>

      {canOverride ? (
        <FinalizeAttendanceControl defaultDate={yesterdayDhaka} />
      ) : null}

      {queryError ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
        >
          {queryError}
        </div>
      ) : null}

      <form
        method="GET"
        className="grid grid-cols-1 gap-3 rounded-md border p-4 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div>
          <label htmlFor="from" className="text-xs font-medium">
            From
          </label>
          <Input
            id="from"
            name="from"
            type="date"
            defaultValue={data.from}
            className="mt-1"
          />
        </div>
        <div>
          <label htmlFor="to" className="text-xs font-medium">
            To
          </label>
          <Input
            id="to"
            name="to"
            type="date"
            defaultValue={data.to}
            className="mt-1"
          />
        </div>
        <div>
          <label htmlFor="departmentId" className="text-xs font-medium">
            Department
          </label>
          <select
            id="departmentId"
            name="departmentId"
            defaultValue={filterParams.departmentId ?? ""}
            className="border-input bg-background mt-1 flex h-9 w-full rounded-md border px-3 py-1 text-sm"
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="status" className="text-xs font-medium">
            Status
          </label>
          <select
            id="status"
            name="status"
            defaultValue={filterParams.status ?? ""}
            className="border-input bg-background mt-1 flex h-9 w-full rounded-md border px-3 py-1 text-sm"
          >
            <option value="">All Statuses</option>
            {Object.values(AttendanceStatus).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="search" className="text-xs font-medium">
            Search Employee
          </label>
          <Input
            id="search"
            name="search"
            defaultValue={filterParams.search ?? ""}
            placeholder="Name or code"
            className="mt-1"
          />
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit" size="sm">
            Apply
          </Button>
          <Link
            href="/attendance/company"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Reset
          </Link>
        </div>
      </form>

      <Card>
        <CardHeader>
          <CardTitle>
            Range Summary ({data.from} to {data.to})
          </CardTitle>
          <CardDescription>
            Totals across {data.total} matching attendance record(s).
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
              <p className="mt-1 text-lg font-semibold">{data.summary.late}</p>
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
              <p className="text-muted-foreground text-xs">Missing Check-out</p>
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
              <TableHead>Employee</TableHead>
              <TableHead>Department</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Check In</TableHead>
              <TableHead>Check Out</TableHead>
              <TableHead>Late</TableHead>
              <TableHead>Worked</TableHead>
              <TableHead>Flags</TableHead>
              {canOverride ? <TableHead>Action</TableHead> : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canOverride ? 10 : 9}
                  className="text-muted-foreground py-8 text-center text-sm"
                >
                  No attendance records found for the selected filters.
                </TableCell>
              </TableRow>
            ) : (
              data.items.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="font-medium">
                    {formatDhakaDate(record.attendanceDate)}
                  </TableCell>
                  <TableCell>
                    {record.employee.employeeCode} · {record.employee.firstName}{" "}
                    {record.employee.lastName}
                  </TableCell>
                  <TableCell>{record.employee.department.name}</TableCell>
                  <TableCell>
                    <Badge variant={statusBadgeVariant(record.status)}>
                      {record.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {record.checkInAt ? formatDhakaTime(record.checkInAt) : "—"}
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
                  {canOverride ? (
                    <TableCell>
                      <OverrideAttendanceButton
                        employees={employeeOptions}
                        label="Override"
                        variant="outline"
                        size="sm"
                        prefill={{
                          employeeId: record.employeeId,
                          attendanceDate: toDhakaDateString(
                            record.attendanceDate,
                          ),
                          status: record.status,
                          checkInLocal: toDhakaDateTimeLocal(record.checkInAt),
                          checkOutLocal: toDhakaDateTimeLocal(
                            record.checkOutAt,
                          ),
                        }}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm">
        <p className="text-muted-foreground">
          Showing page {data.page} of {data.totalPages} ({data.total} total)
        </p>
        <div className="flex items-center gap-2">
          {data.page > 1 ? (
            <Link
              href={buildPageHref(filterParams, data.page - 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Previous
            </Link>
          ) : (
            <Button variant="outline" size="sm" disabled>
              Previous
            </Button>
          )}
          {data.page < data.totalPages ? (
            <Link
              href={buildPageHref(filterParams, data.page + 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Next
            </Link>
          ) : (
            <Button variant="outline" size="sm" disabled>
              Next
            </Button>
          )}
        </div>
      </div>
    </main>
  );
}
