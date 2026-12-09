import { EmployeeStatus } from "@prisma/client";
import {
  getDhakaDayOfWeek,
  getShiftWindowUtc,
  toDhakaTimeString,
  type ShiftTimingInput,
} from "@/modules/attendance/time";

export type PunchCardUiState =
  | { kind: "NO_EMPLOYEE" }
  | { kind: "CAN_CHECK_IN" }
  | { kind: "CHECK_IN_OPENS_AT"; opensAtLabel: string }
  | { kind: "CAN_CHECK_OUT" }
  | { kind: "COMPLETED" }
  | { kind: "WEEKEND" }
  | { kind: "HOLIDAY" };

export interface DerivePunchCardStateInput {
  hasEmployeeProfile: boolean;
  employeeStatus?: EmployeeStatus | null;
  shift?: (ShiftTimingInput & { defaultOffDays: number[] }) | null;
  todayDateStr: string;
  todayRecord: { checkInAt: Date | null; checkOutAt: Date | null } | null;
  openRecord: { id: string } | null;
  isHoliday: boolean;
  nowUtc: Date;
}

/**
 * Pure mapping from server-derived employee/shift/record state to the My Attendance UI state.
 */
export function derivePunchCardState(
  input: DerivePunchCardStateInput,
): PunchCardUiState {
  if (
    !input.hasEmployeeProfile ||
    !input.shift ||
    input.employeeStatus !== EmployeeStatus.ACTIVE
  ) {
    return { kind: "NO_EMPLOYEE" };
  }

  if (input.openRecord) {
    return { kind: "CAN_CHECK_OUT" };
  }

  if (input.todayRecord && input.todayRecord.checkInAt) {
    return { kind: "COMPLETED" };
  }

  if (input.isHoliday) {
    return { kind: "HOLIDAY" };
  }

  const isWeekend = input.shift.defaultOffDays.includes(
    getDhakaDayOfWeek(input.todayDateStr),
  );
  if (isWeekend) {
    return { kind: "WEEKEND" };
  }

  const shiftWindow = getShiftWindowUtc(input.todayDateStr, input.shift);
  if (input.nowUtc.getTime() < shiftWindow.earliestCheckInUtc.getTime()) {
    return {
      kind: "CHECK_IN_OPENS_AT",
      opensAtLabel: toDhakaTimeString(shiftWindow.earliestCheckInUtc),
    };
  }

  return { kind: "CAN_CHECK_IN" };
}
