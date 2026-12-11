import {
  AttendanceStatus,
  LeaveHalfDay,
  LeaveRequestStatus,
  type Prisma,
} from "@prisma/client";
import {
  getDhakaDayOfWeek,
  getShiftWindowUtc,
  MS_PER_MINUTE,
  toDhakaDateString,
  type ShiftTimingInput,
} from "@/modules/attendance/time";

type LeaveSlotReader = Pick<Prisma.TransactionClient, "leaveRequestSlot">;
export type LeaveCoverage = ReadonlySet<LeaveHalfDay>;

export async function getWorkingLeaveSlots(
  db: LeaveSlotReader,
  dates: Date[],
  employeeIds: string[],
) {
  return db.leaveRequestSlot.findMany({
    where: {
      date: { in: dates },
      employeeId: { in: employeeIds },
      isWorkingDay: true,
      releasedAt: null,
      request: { status: LeaveRequestStatus.APPROVED },
    },
    select: { employeeId: true, date: true, half: true },
  });
}

export function halvesBy<Key>(
  slots: { half: LeaveHalfDay; employeeId: string; date: Date }[],
  keyFor: (slot: { employeeId: string; date: Date }) => Key,
) {
  const result = new Map<Key, Set<LeaveHalfDay>>();
  for (const slot of slots) {
    const key = keyFor(slot);
    const existing = result.get(key);
    if (existing) existing.add(slot.half);
    else result.set(key, new Set([slot.half]));
  }
  return result;
}

export function classifyUnpunchedAttendance(
  holiday: boolean,
  offDays: readonly number[],
  weekday: number,
  coverage?: LeaveCoverage,
) {
  if (holiday) return AttendanceStatus.HOLIDAY;
  if (offDays.includes(weekday)) return AttendanceStatus.WEEKEND;
  return coverage?.size === 2
    ? AttendanceStatus.ON_LEAVE
    : AttendanceStatus.ABSENT;
}

export function getRemainingShiftWindow(
  date: string,
  shift: ShiftTimingInput,
  coverage?: LeaveCoverage,
) {
  const window = getShiftWindowUtc(date, shift);
  const midpoint = new Date(
    window.startUtc.getTime() +
      Math.floor(shift.durationMinutes / 2) * MS_PER_MINUTE,
  );
  if (coverage?.size !== 1)
    return { ...window, durationMinutes: shift.durationMinutes };
  if (coverage.has(LeaveHalfDay.FIRST_HALF)) {
    return {
      startUtc: midpoint,
      earliestCheckInUtc: midpoint,
      graceEndUtc: new Date(
        midpoint.getTime() + shift.graceMinutes * MS_PER_MINUTE,
      ),
      endUtc: window.endUtc,
      durationMinutes:
        shift.durationMinutes - Math.floor(shift.durationMinutes / 2),
    };
  }
  return {
    ...window,
    endUtc: midpoint,
    durationMinutes: Math.floor(shift.durationMinutes / 2),
  };
}

export const unpunchedSystemAttendance = {
  isOverridden: false,
  checkInAt: null,
  checkOutAt: null,
} satisfies Prisma.AttendanceRecordWhereInput;

export async function updateSystemAttendanceStatuses(
  tx: Prisma.TransactionClient,
  changes: Map<AttendanceStatus, string[]>,
) {
  let count = 0;
  for (const [status, ids] of changes) {
    const result = await tx.attendanceRecord.updateMany({
      where: { id: { in: ids }, ...unpunchedSystemAttendance },
      data: { status },
    });
    count += result.count;
  }
  return count;
}

export function addAttendanceStatusChange(
  changes: Map<AttendanceStatus, string[]>,
  status: AttendanceStatus,
  id: string,
) {
  const ids = changes.get(status);
  if (ids) ids.push(id);
  else changes.set(status, [id]);
}

/** Reconcile only the dates affected by an approval or cancellation in its transaction. */
export async function syncAttendanceForLeaveDates(
  tx: Prisma.TransactionClient,
  employeeId: string,
  slotDates: { date: Date }[],
  now: Date,
) {
  const dates = [
    ...new Map(slotDates.map(({ date }) => [date.getTime(), date])).values(),
  ];
  if (!dates.length) return;
  const [employee, tenures, rows, holidays, slots] = await Promise.all([
    tx.employee.findUniqueOrThrow({
      where: { id: employeeId },
      select: { defaultShift: { select: { id: true, defaultOffDays: true } } },
    }),
    tx.employmentHistory.findMany({
      where: { employeeId },
      select: { joiningDate: true, exitDate: true },
    }),
    tx.attendanceRecord.findMany({
      where: { employeeId, attendanceDate: { in: dates } },
      select: {
        id: true,
        attendanceDate: true,
        checkInAt: true,
        checkOutAt: true,
        isOverridden: true,
        status: true,
        shift: { select: { defaultOffDays: true } },
      },
    }),
    tx.publicHoliday.findMany({
      where: { date: { in: dates }, isActive: true },
      select: { date: true },
    }),
    getWorkingLeaveSlots(tx, dates, [employeeId]),
  ]);
  const existing = new Map(
    rows.map((row) => [row.attendanceDate.getTime(), row]),
  );
  const approved = halvesBy(slots, ({ date }) => date.getTime());
  const holidayDates = new Set(holidays.map(({ date }) => date.getTime()));
  const today = toDhakaDateString(now);
  const create: Prisma.AttendanceRecordCreateManyInput[] = [];
  const changes = new Map<AttendanceStatus, string[]>();
  const remove: string[] = [];

  for (const date of dates) {
    const row = existing.get(date.getTime());
    if (row && (row.isOverridden || row.checkInAt || row.checkOutAt)) continue;
    const dateStr = toDhakaDateString(date);
    const eligible = tenures.some(
      ({ joiningDate, exitDate }) =>
        joiningDate <= date && (!exitDate || exitDate >= date),
    );
    const status = classifyUnpunchedAttendance(
      holidayDates.has(date.getTime()),
      row?.shift.defaultOffDays ?? employee.defaultShift.defaultOffDays,
      getDhakaDayOfWeek(dateStr),
      eligible ? approved.get(date.getTime()) : undefined,
    );
    if (!row && status === AttendanceStatus.ON_LEAVE) {
      create.push({
        employeeId,
        shiftId: employee.defaultShift.id,
        attendanceDate: date,
        status,
      });
    } else if (row && status !== row.status) {
      if (
        row.status === AttendanceStatus.ON_LEAVE &&
        (!eligible || (status === AttendanceStatus.ABSENT && dateStr >= today))
      ) {
        remove.push(row.id);
      } else if (
        status === AttendanceStatus.ON_LEAVE ||
        row.status === AttendanceStatus.ON_LEAVE
      ) {
        addAttendanceStatusChange(changes, status, row.id);
      }
    }
  }

  if (create.length)
    await tx.attendanceRecord.createMany({
      data: create,
      skipDuplicates: true,
    });
  await updateSystemAttendanceStatuses(tx, changes);
  if (remove.length) {
    await tx.attendanceRecord.deleteMany({
      where: {
        id: { in: remove },
        status: AttendanceStatus.ON_LEAVE,
        ...unpunchedSystemAttendance,
      },
    });
  }
}
