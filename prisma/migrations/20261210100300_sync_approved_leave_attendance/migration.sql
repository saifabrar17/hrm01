-- Backfill derived attendance for approvals recorded before the integration.
WITH full_day_leave AS (
    SELECT slot."employeeId", slot."date"
    FROM "LeaveRequestSlot" slot
    JOIN "LeaveRequest" request ON request.id = slot."requestId"
    WHERE request.status = 'APPROVED'
      AND slot."isWorkingDay"
      AND slot."releasedAt" IS NULL
    GROUP BY slot."employeeId", slot."date"
    HAVING COUNT(DISTINCT slot."half") = 2
)
INSERT INTO "AttendanceRecord" ("id", "employeeId", "shiftId", "attendanceDate", "status", "updatedAt")
SELECT 'leave-attendance:' || covered."employeeId" || ':' || to_char(covered."date", 'YYYY-MM-DD'),
       covered."employeeId", shift.id, covered."date", 'ON_LEAVE', CURRENT_TIMESTAMP
FROM full_day_leave covered
JOIN "Employee" employee ON employee.id = covered."employeeId"
LEFT JOIN "AttendanceRecord" existing
  ON existing."employeeId" = covered."employeeId" AND existing."attendanceDate" = covered."date"
JOIN "Shift" shift ON shift.id = COALESCE(existing."shiftId", employee."defaultShiftId")
WHERE NOT (EXTRACT(DOW FROM covered."date")::integer = ANY(shift."defaultOffDays"))
  AND NOT EXISTS (
    SELECT 1 FROM "PublicHoliday" holiday WHERE holiday."date" = covered."date" AND holiday."isActive"
  )
  AND EXISTS (
    SELECT 1 FROM "EmploymentHistory" tenure
    WHERE tenure."employeeId" = covered."employeeId"
      AND tenure."joiningDate" <= covered."date"
      AND (tenure."exitDate" IS NULL OR tenure."exitDate" >= covered."date")
  )
ON CONFLICT ("employeeId", "attendanceDate") DO UPDATE
SET "status" = EXCLUDED."status", "updatedAt" = EXCLUDED."updatedAt"
WHERE "AttendanceRecord"."checkInAt" IS NULL
  AND "AttendanceRecord"."checkOutAt" IS NULL
  AND NOT "AttendanceRecord"."isOverridden"
  AND "AttendanceRecord"."status" <> 'ON_LEAVE';
