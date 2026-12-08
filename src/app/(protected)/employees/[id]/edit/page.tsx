import { notFound } from "next/navigation";
import { NotFoundError } from "@/lib/errors";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import {
  listDepartments,
  listDesignations,
} from "@/modules/departments/service";
import { EmployeeEditForm } from "@/modules/employees/components/employee-edit-form";
import {
  getEmployeeProfile,
  listActiveShifts,
  listEligibleManagers,
} from "@/modules/employees/service";

export const instant = false;

export default async function EditEmployeePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requirePageUser(`/employees/${id}/edit`);
  if (!hasPermission(user.role, "employees:write")) {
    notFound();
  }

  let profile;
  try {
    profile = await getEmployeeProfile(user, id);
  } catch (error) {
    if (error instanceof NotFoundError) {
      notFound();
    }
    throw error;
  }

  if (profile.scope !== "all" && profile.scope !== "own") {
    notFound();
  }

  const [departments, designations, shifts, managers] = await Promise.all([
    listDepartments({ includeArchived: false }),
    listDesignations({ includeArchived: false }),
    listActiveShifts(),
    listEligibleManagers(id),
  ]);

  const emp = profile.employee;
  const sens = profile.sensitive;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <EmployeeEditForm
        employee={{
          id: emp.id,
          updatedAtIso: emp.updatedAt.toISOString(),
          firstName: emp.firstName,
          lastName: emp.lastName,
          workEmail: emp.workEmail,
          departmentId: emp.department.id,
          designationId: emp.designation.id,
          defaultShiftId: emp.defaultShift.id,
          managerId: emp.manager?.id ?? null,
          baseSalary: sens.baseSalary,
          currency: sens.currency,
          userRole: emp.userRole,
          nid: sens.nid,
          personalPhone: sens.personalPhone,
          personalEmail: sens.personalEmail,
          homeAddress: sens.homeAddress,
          emergencyContactName: sens.emergencyContactName,
          emergencyContactPhone: sens.emergencyContactPhone,
        }}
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
        actorRole={user.role}
        isSelf={user.employeeId === emp.id}
      />
    </div>
  );
}
