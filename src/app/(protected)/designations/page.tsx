import { PageHeader } from "@/components/ui/page-header";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { DesignationsManager } from "@/modules/departments/components/designations-manager";
import { listDesignations } from "@/modules/departments/service";

export const instant = false;

export default async function DesignationsPage() {
  const user = await requirePageUser("/designations");
  const canWrite = hasPermission(user.role, "departments:write");
  const designations = await listDesignations({ includeArchived: true });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Designations"
        description="Manage standardized job titles and grades."
      />

      <DesignationsManager designations={designations} canWrite={canWrite} />
    </div>
  );
}
