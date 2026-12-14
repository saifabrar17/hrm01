import { AttendanceStatus, EmployeeStatus, Role } from "@prisma/client";
import {
  ArrowUpRight,
  CalendarCheck,
  ClipboardCheck,
  ClipboardList,
  Clock,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge, leaveStatusTone } from "@/components/ui/status-badge";
import {
  MyAttendancePunchCard,
  type PunchCardRecordView,
} from "@/modules/attendance/components/my-attendance-punch-card";
import {
  getCompanyAttendance,
  getMyAttendance,
  getTeamAttendance,
} from "@/modules/attendance/service";
import {
  addDaysToDateString,
  formatDhakaDate,
  formatDhakaTime,
  parseDateOnlyToUtcMidnight,
  toDhakaDateString,
} from "@/modules/attendance/time";
import { ChangePasswordForm } from "@/modules/auth/components/change-password-form";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { getEmployeeProfile, listEmployees } from "@/modules/employees/service";
import {
  formatLeaveDays,
  leaveStatusLabels,
  leaveTypeLabels,
  selfServiceLeaveTypes,
} from "@/modules/leave/labels";
import { getLeaveReviewQueue } from "@/modules/leave/review";
import {
  getMyLeaveBalances,
  getMyUpcomingApprovedLeave,
} from "@/modules/leave/service";

export const instant = false;

export const metadata: Metadata = {
  title: "Dashboard",
};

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

async function safeRead<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export default async function DashboardPage() {
  const user = await requirePageUser("/dashboard");
  const now = new Date();
  const todayStr = toDhakaDateString(now);
  const role = user.role
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

  const isHrOrSuper =
    user.role === Role.HR_ADMIN || user.role === Role.SUPER_ADMIN;
  const isManager = user.role === Role.MANAGER;
  const isEmployee = user.role === Role.EMPLOYEE;

  const [
    activeEmployeesRes,
    inactiveEmployeesRes,
    recentJoinersRes,
    hrQueue,
    companyToday,
    managerTeam,
    managerQueue,
    myAttendance,
    myBalances,
    myUpcomingLeave,
    myProfile,
  ] = await Promise.all([
    isHrOrSuper
      ? safeRead(() =>
          listEmployees(user, {
            status: EmployeeStatus.ACTIVE,
            page: 1,
            pageSize: 1,
          }),
        )
      : Promise.resolve(null),
    isHrOrSuper
      ? safeRead(() =>
          listEmployees(user, {
            status: EmployeeStatus.INACTIVE,
            page: 1,
            pageSize: 1,
          }),
        )
      : Promise.resolve(null),
    isHrOrSuper
      ? safeRead(() =>
          listEmployees(user, {
            status: EmployeeStatus.ACTIVE,
            sortBy: "currentJoiningDate",
            sortDir: "desc",
            page: 1,
            pageSize: 100,
          }),
        )
      : Promise.resolve(null),
    isHrOrSuper && hasPermission(user.role, "leave:approve_hr")
      ? safeRead(() => getLeaveReviewQueue(user, "hr"))
      : Promise.resolve(null),
    isHrOrSuper
      ? safeRead(() =>
          getCompanyAttendance(user, {
            from: todayStr,
            to: todayStr,
            page: 1,
            pageSize: 1,
          }),
        )
      : Promise.resolve(null),
    isManager
      ? safeRead(() => getTeamAttendance(user, { month: todayStr.slice(0, 7) }))
      : Promise.resolve(null),
    isManager && hasPermission(user.role, "leave:approve_manager")
      ? safeRead(() => getLeaveReviewQueue(user, "manager"))
      : Promise.resolve(null),
    isEmployee && hasPermission(user.role, "attendance:read")
      ? safeRead(() => getMyAttendance(user))
      : Promise.resolve(null),
    isEmployee && user.employeeId && hasPermission(user.role, "leave:read")
      ? safeRead(() => getMyLeaveBalances(user, undefined, now))
      : Promise.resolve(null),
    isEmployee && user.employeeId && hasPermission(user.role, "leave:read")
      ? safeRead(() => getMyUpcomingApprovedLeave(user, 5, undefined, now))
      : Promise.resolve(null),
    isEmployee && user.employeeId && hasPermission(user.role, "employees:read")
      ? safeRead(() => getEmployeeProfile(user, user.employeeId!))
      : Promise.resolve(null),
  ]);

  const joinerCutoff = addDaysToDateString(todayStr, -30);
  let recentJoinersCount = 0;
  if (recentJoinersRes) {
    for (const emp of recentJoinersRes.items) {
      if (!("currentJoiningDate" in emp) || !emp.currentJoiningDate) continue;
      if (toDhakaDateString(emp.currentJoiningDate) < joinerCutoff) break;
      recentJoinersCount += 1;
    }
  }

  const managerTodayRecords = managerTeam
    ? managerTeam.records.filter(
        (r) => toDhakaDateString(r.attendanceDate) === todayStr,
      )
    : [];
  const managerTodayPresent = managerTodayRecords.filter(
    (r) => r.status === AttendanceStatus.PRESENT,
  ).length;
  const managerTodayLate = managerTodayRecords.filter(
    (r) => r.status === AttendanceStatus.LATE,
  ).length;
  const managerTodayAbsent = managerTodayRecords.filter(
    (r) => r.status === AttendanceStatus.ABSENT,
  ).length;

  const upcomingApprovedLeave = myUpcomingLeave?.rows ?? [];

  const shortcuts = [
    {
      href: "/attendance",
      label: "Time and check-in",
      description: "Clock in or view your time records.",
      icon: Clock,
      visible: hasPermission(user.role, "attendance:read"),
    },
    {
      href: "/leave",
      label: "Leave balances and requests",
      description: "View balances and manage leave requests.",
      icon: CalendarCheck,
      visible: hasPermission(user.role, "leave:read"),
    },
    {
      href: "/employees",
      label: "Employee Directory",
      description: "Find coworkers and their work information.",
      icon: Users,
      visible: hasPermission(user.role, "employees:read"),
    },
    {
      href: "/leave/approvals/hr",
      label: "HR Leave Reviews",
      description: "Open the HR leave review queue.",
      icon: ClipboardList,
      visible: hasPermission(user.role, "leave:approve_hr"),
    },
    {
      href: "/leave/approvals",
      label: "Manager Leave Reviews",
      description: "Open your assigned leave review queue.",
      icon: ClipboardList,
      visible: hasPermission(user.role, "leave:approve_manager"),
    },
  ].filter(({ visible }) => visible);

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <div className="bg-card rounded-xl border p-5 sm:p-7">
        <PageHeader
          eyebrow={
            <span className="bg-accent text-accent-foreground inline-flex rounded-md px-2.5 py-1 text-xs font-semibold">
              {role}
            </span>
          }
          title="HRM Dashboard"
          description={`Today in Asia/Dhaka: ${formatDhakaDate(parseDateOnlyToUtcMidnight(todayStr))}`}
        />
      </div>

      {isHrOrSuper ? (
        <section aria-labelledby="hr-overview" className="space-y-3">
          <h2 id="hr-overview" className="text-lg font-semibold">
            HR Operations Overview
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard
              label="Active staff"
              value={activeEmployeesRes ? activeEmployeesRes.total : "—"}
              state={activeEmployeesRes ? "default" : "unavailable"}
              detail="Currently active employees"
              href="/employees?status=ACTIVE"
              hrefLabel="View active"
              icon={<UserCheck className="size-4" />}
            />
            <StatCard
              label="Inactive staff"
              value={inactiveEmployeesRes ? inactiveEmployeesRes.total : "—"}
              state={inactiveEmployeesRes ? "default" : "unavailable"}
              detail="Offboarded / alumni records"
              href="/employees?status=INACTIVE"
              hrefLabel="View inactive"
              icon={<UserMinus className="size-4" />}
            />
            <StatCard
              label="New joiners (30d)"
              value={recentJoinersRes ? recentJoinersCount : "—"}
              state={recentJoinersRes ? "default" : "unavailable"}
              detail={
                recentJoinersRes && recentJoinersRes.total > 100
                  ? "Counted from newest 100 active"
                  : "Joined in trailing 30 days"
              }
              href="/employees?sortBy=currentJoiningDate&sortDir=desc"
              hrefLabel="Browse by joining date"
              icon={<UserPlus className="size-4" />}
            />
            <StatCard
              label="Pending HR reviews"
              value={hrQueue ? hrQueue.requests.length : "—"}
              state={hrQueue ? "default" : "unavailable"}
              detail={
                hrQueue && hrQueue.assignments.length > 0
                  ? `${hrQueue.assignments.length} needing stage-2 reviewer`
                  : "Awaiting stage-1 HR decision"
              }
              href="/leave/approvals/hr"
              hrefLabel="Open HR queue"
              icon={<ClipboardCheck className="size-4" />}
            />
            <StatCard
              label="Attendance today"
              value={companyToday ? companyToday.total : "—"}
              state={
                !companyToday
                  ? "unavailable"
                  : companyToday.total === 0
                    ? "empty"
                    : "default"
              }
              detail={
                !companyToday
                  ? "Could not load attendance"
                  : companyToday.total === 0
                    ? "No attendance records logged yet today"
                    : `${companyToday.summary.present} present · ${companyToday.summary.late} late · ${companyToday.summary.absent} absent`
              }
              href="/attendance/company"
              hrefLabel="Company attendance"
              icon={<Clock className="size-4" />}
            />
          </div>
        </section>
      ) : null}

      {isManager ? (
        <section aria-labelledby="manager-overview" className="space-y-3">
          <h2 id="manager-overview" className="text-lg font-semibold">
            Team Overview
          </h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Team size"
              value={managerTeam ? managerTeam.members.length : "—"}
              state={managerTeam ? "default" : "unavailable"}
              detail="Direct reports & headed department"
              href="/attendance/team"
              hrefLabel="Team attendance"
              icon={<Users className="size-4" />}
            />
            <StatCard
              label="Team attendance today"
              value={managerTeam ? managerTodayRecords.length : "—"}
              state={
                !managerTeam
                  ? "unavailable"
                  : managerTodayRecords.length === 0
                    ? "empty"
                    : "default"
              }
              detail={
                !managerTeam
                  ? "Could not load team records"
                  : managerTodayRecords.length === 0
                    ? "No team records logged yet today"
                    : `${managerTodayPresent} present · ${managerTodayLate} late · ${managerTodayAbsent} absent`
              }
              href="/attendance/team"
              hrefLabel="View team log"
              icon={<Clock className="size-4" />}
            />
            <StatCard
              label="Pending approvals"
              value={managerQueue ? managerQueue.requests.length : "—"}
              state={managerQueue ? "default" : "unavailable"}
              detail="HR-approved requests awaiting your review"
              href="/leave/approvals"
              hrefLabel="Open approval queue"
              icon={<ClipboardCheck className="size-4" />}
            />
          </div>
        </section>
      ) : null}

      {isEmployee ? (
        <section aria-labelledby="employee-overview" className="space-y-4">
          <h2 id="employee-overview" className="text-lg font-semibold">
            My Workspace
          </h2>

          {myAttendance ? (
            <MyAttendancePunchCard
              punchState={myAttendance.punchState}
              todayDateLabel={formatDhakaDate(
                parseDateOnlyToUtcMidnight(myAttendance.todayDateStr),
              )}
              shift={
                myAttendance.hasEmployeeProfile ? myAttendance.shift : undefined
              }
              openRecord={toPunchView(myAttendance.openRecord)}
              todayRecord={toPunchView(myAttendance.todayRecord)}
            />
          ) : null}

          <div className="grid gap-3 sm:grid-cols-3">
            {selfServiceLeaveTypes.map((leaveType) => {
              const balance = myBalances?.find(
                (row) => row.leaveType === leaveType,
              );
              return (
                <StatCard
                  key={leaveType}
                  label={leaveTypeLabels[leaveType]}
                  value={balance ? formatLeaveDays(balance.available) : "—"}
                  state={
                    !myBalances ? "unavailable" : balance ? "default" : "empty"
                  }
                  detail={
                    balance
                      ? `Available · ${formatLeaveDays(balance.pending)} reserved`
                      : "No balance record for current year"
                  }
                  href="/leave"
                  hrefLabel="Manage leave"
                  icon={<CalendarCheck className="size-4" />}
                />
              );
            })}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>
                  <h3>Upcoming approved leave</h3>
                </CardTitle>
                <CardDescription>
                  Approved leave ending on or after today, ordered by start
                  date.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {!myUpcomingLeave ? (
                  <p className="text-muted-foreground">
                    Leave requests are currently unavailable.
                  </p>
                ) : upcomingApprovedLeave.length === 0 ? (
                  <p className="text-muted-foreground">
                    No upcoming approved leave scheduled.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {upcomingApprovedLeave.map((req) => (
                      <li
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5"
                      >
                        <div>
                          <p className="font-medium">
                            {leaveTypeLabels[req.leaveType]} ·{" "}
                            {formatLeaveDays(req.totalDays.toString())}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {formatDhakaDate(req.startDate)} –{" "}
                            {formatDhakaDate(req.endDate)}
                          </p>
                        </div>
                        <StatusBadge tone={leaveStatusTone[req.status]}>
                          {leaveStatusLabels[req.status]}
                        </StatusBadge>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="pt-1">
                  {myUpcomingLeave?.hasMore ? (
                    <p className="text-muted-foreground mb-1 text-xs">
                      Showing the next {upcomingApprovedLeave.length} upcoming
                      approved requests.
                    </p>
                  ) : null}
                  <Link
                    href="/leave"
                    className="text-accent-text text-xs font-medium underline underline-offset-4"
                  >
                    View all requests in My Leave
                  </Link>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <h3>My profile</h3>
                </CardTitle>
                <CardDescription>
                  Your current employment summary.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-1.5 text-sm">
                {myProfile ? (
                  <>
                    <p>
                      <span className="font-medium">Name:</span>{" "}
                      {myProfile.employee.firstName}{" "}
                      {myProfile.employee.lastName} (
                      {myProfile.employee.employeeCode})
                    </p>
                    <p>
                      <span className="font-medium">Department:</span>{" "}
                      {myProfile.employee.department.name}
                    </p>
                    <p>
                      <span className="font-medium">Designation:</span>{" "}
                      {myProfile.employee.designation.title}
                    </p>
                    {myProfile.scope !== "directory" ? (
                      <p>
                        <span className="font-medium">Default shift:</span>{" "}
                        {myProfile.employee.defaultShift.name}
                      </p>
                    ) : null}
                    <div className="pt-1">
                      <Link
                        href={`/employees/${myProfile.employee.id}`}
                        className="text-accent-text text-xs font-medium underline underline-offset-4"
                      >
                        Open full profile
                      </Link>
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground">
                    Employee profile summary is unavailable.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </section>
      ) : null}

      <section aria-labelledby="quick-access" className="space-y-3">
        <h2 id="quick-access" className="text-lg font-semibold">
          Quick access
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shortcuts.map(({ href, label, description, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              prefetch={false}
              className="bg-card text-card-foreground hover:bg-accent focus-visible:outline-ring group grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 rounded-xl border p-4 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <span className="bg-accent text-accent-foreground grid size-10 place-items-center rounded-lg">
                <Icon className="size-5" aria-hidden="true" />
              </span>
              <span>
                <span className="block text-sm font-semibold">{label}</span>
                <span className="text-muted-foreground mt-1 block text-sm">
                  {description}
                </span>
              </span>
              <ArrowUpRight
                className="text-accent-foreground size-4"
                aria-hidden="true"
              />
            </Link>
          ))}
        </div>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card className="h-full">
          <CardHeader>
            <CardTitle>
              <h2>Account Summary</h2>
            </CardTitle>
            <CardDescription>Your HRM account details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            <p>
              <span className="font-medium">Email:</span>{" "}
              <span className="break-all">{user.email}</span>
            </p>
            <p>
              <span className="font-medium">Role:</span> {role}
            </p>
            <p>
              <span className="font-medium">Employee ID:</span>{" "}
              {user.employeeId ?? "System Account"}
            </p>
          </CardContent>
        </Card>

        <ChangePasswordForm />
      </div>
    </div>
  );
}
