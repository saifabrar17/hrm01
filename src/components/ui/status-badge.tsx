import type {
  AttendanceStatus,
  EmployeeStatus,
  LeaveRequestStatus,
} from "@prisma/client";
import { CircleAlert, CircleCheck, CircleX, Info } from "lucide-react";
import type { ReactNode } from "react";

const variants = {
  success: { icon: CircleCheck, className: "bg-success-surface text-success" },
  warning: { icon: CircleAlert, className: "bg-warning-surface text-warning" },
  danger: { icon: CircleX, className: "bg-danger-surface text-danger" },
  info: { icon: Info, className: "bg-info-surface text-info" },
} as const;

type StatusTone = keyof typeof variants;

export const employeeStatusTone = {
  ACTIVE: "success",
  INACTIVE: "info",
} as const satisfies Record<EmployeeStatus, StatusTone>;

export const attendanceStatusTone = {
  PRESENT: "success",
  LATE: "warning",
  HALF_DAY: "warning",
  ABSENT: "danger",
  ON_LEAVE: "info",
  WEEKEND: "info",
  HOLIDAY: "info",
} as const satisfies Record<AttendanceStatus, StatusTone>;

export const leaveStatusTone = {
  PENDING_HR: "warning",
  PENDING_MANAGER: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  CANCELLED: "info",
} as const satisfies Record<LeaveRequestStatus, StatusTone>;

export function StatusBadge({
  tone,
  children,
}: {
  tone: StatusTone;
  children: ReactNode;
}) {
  const { icon: Icon, className } = variants[tone];
  return (
    <span
      className={`inline-flex w-fit items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold whitespace-nowrap ${className}`}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}
