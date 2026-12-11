import { notFound } from "next/navigation";
import { requirePageUser } from "@/modules/auth/dal";
import { hasPermission } from "@/modules/auth/permissions";
import { LeaveApprovalQueue } from "@/modules/leave/components/leave-approval-queue";

export const instant = false;

export default async function HrLeaveApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ maintenancePage?: string | string[] }>;
}) {
  const actor = await requirePageUser("/leave/approvals/hr");
  if (!hasPermission(actor.role, "leave:approve_hr")) notFound();
  return (
    <LeaveApprovalQueue
      actor={actor}
      stage="hr"
      maintenancePage={(await searchParams).maintenancePage}
    />
  );
}
