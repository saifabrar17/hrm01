import { notFound } from "next/navigation";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { LeaveApprovalQueue } from "@/modules/leave/components/leave-approval-queue";

export const instant = false;

export default async function ManagerLeaveApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ maintenancePage?: string | string[] }>;
}) {
  const actor = await requirePageUser("/leave/approvals");
  if (!hasPermission(actor.role, "leave:approve_manager")) notFound();
  return (
    <LeaveApprovalQueue
      actor={actor}
      stage="manager"
      maintenancePage={(await searchParams).maintenancePage}
    />
  );
}
