import { PageHeader } from "@/components/ui/page-header";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { DepartmentsManager } from "@/modules/departments/components/departments-manager";
import {
  listDepartments,
  listEligibleDepartmentHeads,
} from "@/modules/departments/service";

export const instant = false;

export default async function DepartmentsPage() {
  const user = await requirePageUser("/departments");
  const canWrite = hasPermission(user.role, "departments:write");

  const [departments, eligibleHeads] = await Promise.all([
    listDepartments({ includeArchived: true }),
    canWrite ? listEligibleDepartmentHeads() : Promise.resolve([]),
  ]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Departments"
        description="Manage organizational departments and department heads."
      />

      <DepartmentsManager
        departments={departments}
        eligibleHeads={eligibleHeads}
        canWrite={canWrite}
      />
    </div>
  );
}
