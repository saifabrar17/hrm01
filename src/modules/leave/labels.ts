import { LeaveDuration, LeaveRequestStatus, LeaveType } from "@prisma/client";

export const leaveTypeLabels = {
  [LeaveType.SICK]: "Sick Leave",
  [LeaveType.CASUAL]: "Casual Leave",
  [LeaveType.EARNED]: "Earned Leave",
  [LeaveType.COMPENSATORY]: "Compensatory Leave",
  [LeaveType.LWP]: "Unpaid Leave",
};

export const selfServiceLeaveTypes = [
  LeaveType.SICK,
  LeaveType.CASUAL,
  LeaveType.EARNED,
] as const;

export const leaveDurationLabels = {
  [LeaveDuration.FULL_DAY]: "Full day",
  [LeaveDuration.FIRST_HALF]: "First half",
  [LeaveDuration.SECOND_HALF]: "Second half",
};

export const leaveStatusLabels = {
  [LeaveRequestStatus.PENDING_HR]: "Pending HR review",
  [LeaveRequestStatus.PENDING_MANAGER]: "Pending manager review",
  [LeaveRequestStatus.APPROVED]: "Approved",
  [LeaveRequestStatus.REJECTED]: "Rejected",
  [LeaveRequestStatus.CANCELLED]: "Cancelled",
};

export function formatLeaveDays(days: string) {
  return `${days} ${days === "1" ? "day" : "days"}`;
}
