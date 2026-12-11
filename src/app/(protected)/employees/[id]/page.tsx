import Link from "next/link";
import { notFound } from "next/navigation";
import { StatusBadge } from "@/components/ui/status-badge";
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
import { NotFoundError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import {
  listDepartments,
  listDesignations,
} from "@/modules/departments/service";
import { EmployeeLifecycleActions } from "@/modules/employees/components/employee-lifecycle-actions";
import { MaskedNid } from "@/modules/employees/components/masked-nid";
import {
  getEmployeeProfile,
  listActiveShifts,
  listEligibleManagers,
} from "@/modules/employees/service";

export const instant = false;

function formatDate(date: Date | null): string {
  if (!date) return "—";
  return date.toISOString().slice(0, 10);
}

export default async function EmployeeProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePageUser(`/employees/${id}`);

  let profile;
  try {
    profile = await getEmployeeProfile(user, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      notFound();
    }
    throw error;
  }

  const emp = profile.employee;
  const canWrite = hasPermission(user.role, "employees:write");
  const canResetPassword = hasPermission(user.role, "users:reset_password");

  const [departments, designations, shifts, managers] =
    profile.scope === "all" && canWrite
      ? await Promise.all([
          listDepartments({ includeArchived: false }),
          listDesignations({ includeArchived: false }),
          listActiveShifts(),
          listEligibleManagers(emp.id),
        ])
      : [[], [], [], []];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link
            href="/employees"
            className="text-muted-foreground hover:text-foreground text-xs underline"
          >
            Back to Employees
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">
            {emp.firstName} {emp.lastName}
          </h1>
          <p className="text-muted-foreground font-mono text-sm">
            {emp.employeeCode}
          </p>
        </div>
        <StatusBadge tone={emp.status === "ACTIVE" ? "success" : "info"}>
          {emp.status}
        </StatusBadge>
      </div>

      {profile.scope === "all" && (canWrite || canResetPassword) ? (
        <EmployeeLifecycleActions
          employeeId={profile.employee.id}
          status={profile.employee.status}
          employmentType={profile.employee.employmentType}
          departmentId={profile.employee.department.id}
          designationId={profile.employee.designation.id}
          defaultShiftId={profile.employee.defaultShift.id}
          managerId={profile.employee.manager?.id ?? null}
          hasUserLogin={profile.employee.hasUserLogin}
          userRole={profile.employee.userRole}
          actorRole={user.role}
          canWrite={canWrite}
          canResetPassword={canResetPassword}
          departments={departments.map((d) => ({ id: d.id, label: d.name }))}
          designations={designations.map((d) => ({
            id: d.id,
            label: d.grade ? `${d.title} (${d.grade})` : d.title,
          }))}
          shifts={shifts.map((s) => ({
            id: s.id,
            label: `${s.name} (${s.code})`,
          }))}
          managers={managers.map((m) => ({
            id: m.id,
            label: `${m.firstName} ${m.lastName} (${m.employeeCode})`,
          }))}
        />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Work Profile</CardTitle>
          <CardDescription>
            {profile.scope === "directory"
              ? "Directory information"
              : "Organization and role details"}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <span className="text-muted-foreground">Work Email:</span>{" "}
            {emp.workEmail}
          </div>
          <div>
            <span className="text-muted-foreground">Department:</span>{" "}
            {emp.department.name}
          </div>
          <div>
            <span className="text-muted-foreground">Designation:</span>{" "}
            {emp.designation.title}
            {emp.designation.grade ? ` (${emp.designation.grade})` : ""}
          </div>

          {profile.scope !== "directory" ? (
            <>
              <div>
                <span className="text-muted-foreground">Employment Type:</span>{" "}
                {profile.employee.employmentType}
              </div>
              <div>
                <span className="text-muted-foreground">Joining Date:</span>{" "}
                {formatDate(profile.employee.currentJoiningDate)}
              </div>
              <div>
                <span className="text-muted-foreground">
                  Confirmation Date:
                </span>{" "}
                {formatDate(profile.employee.confirmationDate)}
              </div>
              <div>
                <span className="text-muted-foreground">Manager:</span>{" "}
                {profile.employee.manager
                  ? `${profile.employee.manager.firstName} ${profile.employee.manager.lastName} (${profile.employee.manager.employeeCode})`
                  : "None"}
              </div>
              <div>
                <span className="text-muted-foreground">Default Shift:</span>{" "}
                {profile.employee.defaultShift.name} (
                {profile.employee.defaultShift.code})
              </div>
            </>
          ) : null}
        </CardContent>
      </Card>

      {profile.sensitive ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Sensitive Personal &amp; Compensation Data</CardTitle>
              <CardDescription>
                Restricted to HR Admin, Super Admin, and the employee.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">Base Salary:</span>{" "}
                {profile.sensitive.currency} {profile.sensitive.baseSalary}
              </div>
              <div>
                <span className="text-muted-foreground">NID:</span>{" "}
                <MaskedNid nid={profile.sensitive.nid} />
              </div>
              <div>
                <span className="text-muted-foreground">Personal Phone:</span>{" "}
                {profile.sensitive.personalPhone ?? "—"}
              </div>
              <div>
                <span className="text-muted-foreground">Personal Email:</span>{" "}
                {profile.sensitive.personalEmail ?? "—"}
              </div>
              <div className="sm:col-span-2">
                <span className="text-muted-foreground">Home Address:</span>{" "}
                {profile.sensitive.homeAddress ?? "—"}
              </div>
              <div>
                <span className="text-muted-foreground">
                  Emergency Contact:
                </span>{" "}
                {profile.sensitive.emergencyContactName ?? "—"}
              </div>
              <div>
                <span className="text-muted-foreground">Emergency Phone:</span>{" "}
                {profile.sensitive.emergencyContactPhone ?? "—"}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Employment History</CardTitle>
              <CardDescription>
                Tenure records across initial hire and any rehires.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Joining Date</TableHead>
                    <TableHead>Confirmation Date</TableHead>
                    <TableHead>Exit Date</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead>Designation</TableHead>
                    <TableHead>Type at Start</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {profile.employmentHistory.map((h) => (
                    <TableRow key={h.id}>
                      <TableCell>{formatDate(h.joiningDate)}</TableCell>
                      <TableCell>{formatDate(h.confirmationDate)}</TableCell>
                      <TableCell>{formatDate(h.exitDate)}</TableCell>
                      <TableCell>{h.departmentSnapshot}</TableCell>
                      <TableCell>{h.designationSnapshot}</TableCell>
                      <TableCell>{h.employmentTypeAtStart}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
