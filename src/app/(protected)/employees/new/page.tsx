import { notFound } from "next/navigation";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import {
  listDepartments,
  listDesignations,
} from "@/modules/departments/service";
import { EmployeeCreateForm } from "@/modules/employees/components/employee-create-form";
import {
  listActiveShifts,
  listEligibleManagers,
} from "@/modules/employees/service";

export const instant = false;

export default async function NewEmployeePage() {
  const user = await requirePageUser("/employees/new");
  if (!hasPermission(user.role, "employees:write")) {
    notFound();
  }

  const [departments, designations, shifts, managers] = await Promise.all([
    listDepartments({ includeArchived: false }),
    listDesignations({ includeArchived: false }),
    listActiveShifts(),
    listEligibleManagers(),
  ]);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <EmployeeCreateForm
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
      />
    </div>
  );
}
