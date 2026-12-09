# Attendance Module Design (Wave 1): HRM Web Application

**Module:** `src/modules/attendance/`  
**Database Backing:** `Shift`, `AttendanceRecord`, `PublicHoliday`, `Employee`, `EmploymentHistory`, `AuditLog` (Prisma 7 + Neon PostgreSQL)  
**Scope:** Wave 1 MVP only (`Shift`, `AttendanceRecord`, `PublicHoliday`). Excludes `ShiftRosterAssignment`, `AttendanceRegularization`, and `CompOffRequest` (Wave 2).  
**Authorization:** Enforced in server-side services & Server Actions via `requireUser()`, `requirePermission()`, and `src/modules/auth/scope.ts`.

---

## 1. Time Handling, Formatting & Injectable Clock

All time calculations and display formatters live in a pure, unit-tested helper module (`src/modules/attendance/time.ts`):

- **Server Time & Injectable Clock:**
  - Check-in, check-out, finalization, and override validation always use server time (`now: () => Date`, defaulting to `() => new Date()`). Client-submitted timestamps are never accepted for employee self-service punches.
  - All unit and integration tests pass fixed deterministic `now` instants.
- **UTC Storage, `Asia/Dhaka` (`UTC+6`) Business Calendar:**
  - Instant timestamps (`checkInAt`, `checkOutAt`, `overriddenAt`) are stored in PostgreSQL as `TIMESTAMPTZ` (UTC).
  - Calendar dates (`AttendanceRecord.attendanceDate`, `PublicHoliday.date`) are stored as PostgreSQL `DATE` (`@db.Date`) and represented in TypeScript/Prisma as UTC midnight (`YYYY-MM-DDT00:00:00.000Z`).
  - Bangladesh (`Asia/Dhaka`) is fixed at `UTC+6` with **no Daylight Saving Time (DST)**. All date/time math shifts epoch milliseconds by `+6 * 60 * 60 * 1000` and uses `.getUTC*()` getters so results are 100% independent of the host OS timezone.
- **Explicit `Asia/Dhaka` Display Formatting:**
  - All UI-rendered dates and times use explicit `Intl.DateTimeFormat(..., { timeZone: "Asia/Dhaka" })` helpers (`formatDhakaTime`, `formatDhakaDate`, `formatDhakaDateTime`) in `time.ts`, never relying on browser or server local timezone.
- **Shift Start Date Rule (`resolveCheckInAttendanceDate`):**
  - Every `AttendanceRecord` is keyed by `(employeeId, attendanceDate)` where `attendanceDate` is the **shift start date in `Asia/Dhaka`**.
  - **Regular shifts (`isCrossMidnight === false`):** `attendanceDate` is the `Asia/Dhaka` calendar date of `nowUtc`.
  - **Cross-midnight shifts (`isCrossMidnight === true`, e.g., `22:00` → `06:00`):**
    - A shift starting on Day `D` at `22:00` ends on Day `D + 1` at `06:00`.
    - For check-in, if `Asia/Dhaka` time-of-day is before `shiftEndTime` (post-midnight portion of Day `D - 1`'s shift), `resolveCheckInAttendanceDate` anchors to **`D - 1`**; otherwise it anchors to `D`.
  - **Check-out Lookup (No Cross-Midnight Special Case Needed):**
    - Check-out always finds the employee's **most recent open `AttendanceRecord`** (`checkOutAt IS NULL` and `checkInAt >= now - 16 hours`, ordered by `checkInAt DESC`), regardless of shift type. This naturally handles same-day shifts, cross-midnight shifts, and late check-outs after midnight.
- **Shift Window Helpers:**
  - `toDhakaDateString(utcDate)` → `"YYYY-MM-DD"`
  - `parseDateOnlyToUtcMidnight(dateStr)` → `Date` (`YYYY-MM-DDT00:00:00.000Z`)
  - `getDhakaDayOfWeek(dateStr)` → `0–6` (`0` = Sunday, ..., `5` = Friday, `6` = Saturday)
  - `getShiftWindowUtc(attendanceDateStr, shift)` → `{ earliestCheckInUtc, startUtc, graceEndUtc, endUtc }`

---

## 2. Web Check-In & Check-Out (`attendance:checkin`)

- **Preconditions:**
  - Actor must be authenticated (`requirePermission("attendance:checkin")`), have a linked `employeeId`, and `employee.status === ACTIVE`.
  - Users without a linked `Employee` (e.g., standalone `SUPER_ADMIN`) see no check-in button in the UI and receive a clear explanation (`"Your account is not linked to an employee profile, so web check-in is unavailable."`).
  - `attendanceDate >= employee.currentJoiningDate` (employees cannot check in before their joining date).
- **Earliest Check-In Window:**
  - Check-in opens **3 hours before shift start** (`now >= shiftStartUtc - 3 * 60 * 60 * 1000`).
  - Earlier check-in attempts are rejected with `"Check-in opens at HH:mm"` (formatted in `Asia/Dhaka`).
- **One Record Per Employee Per Day & Concurrency Safety:**
  - Enforced by `@@unique([employeeId, attendanceDate])` on `AttendanceRecord`.
  - **Double Check-In:** Inserts the new `AttendanceRecord` (or conditionally updates an un-punched `checkInAt IS NULL` pre-existing system row `WHERE checkInAt IS NULL`). On a unique-constraint violation (`P2002`) or `count === 0`, returns `"You have already checked in for this shift date."`.
  - **Check-Out Lookup & Guards:**
    - Finds the employee's most recent open record (`checkOutAt IS NULL`, `checkInAt >= now - 16 hours`).
    - Rejects if no open check-in exists (`"You must check in before checking out."`).
    - Rejects if `now - checkInAt < 5 minutes` (`"You can check out at least 5 minutes after checking in."`).
    - Executes a conditional update (`updateMany` with `WHERE id = record.id AND checkOutAt IS NULL`) and verifies `count === 1` to reject concurrent double check-outs.
- **Late & Worked Minutes Calculation:**
  - **Lateness Check (Exact Timestamp Comparison):** `isLate = checkInAt.getTime() > graceEndUtc.getTime()` (status never depends on floored minutes).
  - **Late Minutes (Counted From Shift Start):** When `isLate` is `true` on a working day, `lateMinutes = Math.max(0, Math.floor((checkInAt.getTime() - shiftStartUtc.getTime()) / 60_000))`; otherwise `0`. On `WEEKEND` or `HOLIDAY`, `isLate = false` and `lateMinutes = 0`.
  - **Worked Minutes (On Check-Out):** `workedMinutes = Math.max(0, Math.floor((checkOutAt.getTime() - checkInAt.getTime()) / 60_000))`.

---

## 3. Day Status Calculation & Rules

`AttendanceStatus`: `PRESENT | LATE | HALF_DAY | ABSENT | ON_LEAVE | WEEKEND | HOLIDAY`.

1. **Off-Day & Holiday Precedence:**
   - **Holiday:** Active `PublicHoliday` (`isActive: true`) matching `attendanceDate` → `HOLIDAY`.
   - **Weekend:** `getDhakaDayOfWeek(attendanceDate)` is in `shift.defaultOffDays` (default `[5, 6]` = Friday & Saturday) → `WEEKEND`.
2. **Leave Hook (`ON_LEAVE`):**
   - Wave 1 adds a `// TODO(leave): check approved LeaveRequest for (employeeId, attendanceDate) -> ON_LEAVE` hook point.
   - Leave approval/cancellation will convert un-punched system rows (`isOverridden === false && checkInAt === null`) between `ABSENT` and `ON_LEAVE`.
3. **Working-Day Status:**
   - **On Check-In:** `isLate ? LATE : PRESENT`.
   - **On Check-Out:**
     - If status is `WEEKEND` or `HOLIDAY`, it remains `WEEKEND` or `HOLIDAY` (worked minutes still recorded).
     - Otherwise, if `workedMinutes < Math.floor(shift.durationMinutes / 2)` (e.g., `< 240` minutes for an 8-hour shift), status becomes **`HALF_DAY`**.
     - Otherwise, preserves `LATE` (if `isLate`) or `PRESENT`.
   - **Absent:** Assigned by `finalizeAttendanceDay` when an eligible employed person has no `AttendanceRecord` on a completed working day.

---

## 4. Missing Check-Out Handling

- **Rule (No Fabricated Timestamps):** The system **never** auto-fills or fabricates `checkOutAt`.
- **Incomplete Flag:** Any record where `checkInAt !== null && checkOutAt === null` is flagged in UI/queries as **Incomplete (Missing Check-out)** once the shift window has elapsed (`workedMinutes = 0`).
- **HR Resolution:** HR uses **Manual Override** (`attendance:override`) to supply the verified `checkOutAt` (and/or adjust `status`), which recalculates `workedMinutes` and records full override & audit metadata.

---

## 5. Absent-Day Generation (`finalizeAttendanceDay`) & Self-Healing

- **Idempotent Service Function:** `finalizeAttendanceDay(targetDateStr?, actorId?, now?)` in `src/modules/attendance/service.ts`:
  - Defaults `targetDateStr` to **yesterday in `Asia/Dhaka`**.
  - Rejects future dates or `todayDhaka` (cannot finalize an incomplete day).
  - `// TODO(payroll): reject if targetDateStr falls in a payroll-locked period.`
  - **Eligibility From `EmploymentHistory`:** Queries `EmploymentHistory` rows where `joiningDate <= targetDate AND (exitDate IS NULL OR exitDate >= targetDate)` (with `employee.defaultShift`), rather than relying on `Employee.status` or `Employee.currentJoiningDate`. This accurately handles mid-month joins, historical exits, and rehires with gaps between tenures.
  - Excludes employees who already have an `AttendanceRecord` for `targetDate`.
  - For each missing employee-date:
    - Active `PublicHoliday` → `HOLIDAY`
    - Else `dayOfWeek in employee.defaultShift.defaultOffDays` → `WEEKEND`
    - Else (`// TODO(leave): approved LeaveRequest -> ON_LEAVE`) → `ABSENT`
  - Inserts via `createMany({ data, skipDuplicates: true })` and writes `ATTENDANCE_DAY_FINALIZED` to `AuditLog` with generated counts. Re-running for the same date creates `0` rows (**strictly idempotent**).
- **On-Demand & Self-Healing Missed Runs:**
  - Exposed to `HR_ADMIN` / `SUPER_ADMIN` via a **"Finalize Missing Days"** Server Action (`attendance:override`) and callable from a future cron endpoint.
  - `finalizeAttendanceRange(fromDateStr, toDateStr, actorId?, now?)` (capped at 31 days per catch-up run up to yesterday) iterates day-by-day and fills any skipped days without modifying existing rows.

---

## 6. HR Manual Override (`attendance:override`)

- **Authorization:** Requires `requirePermission("attendance:override")` (`HR_ADMIN` or `SUPER_ADMIN` only; `MANAGER` and `EMPLOYEE` receive `403 ForbiddenError`).
- **Conflict & Validation Rules:**
  - **No Self-Override:** `targetEmployeeId === actor.employeeId` is rejected (`403 ForbiddenError`).
  - `// TODO(payroll): reject if attendanceDate falls in a payroll-locked period.`
  - `overrideReason` is **required** (trimmed string, **minimum 10 characters**).
  - Target employee must exist and `attendanceDate` must fall within an `EmploymentHistory` tenure (`joiningDate <= attendanceDate AND (exitDate IS NULL OR exitDate >= attendanceDate)`).
  - **Timestamp Guards:**
    - Reject future timestamps (`checkInAt > now` or `checkOutAt > now`).
    - If both provided, `checkOutAt >= checkInAt` and `checkOutAt - checkInAt <= 24 hours`.
    - Both timestamps must fall within `[attendanceDate 00:00 Dhaka - 12h, attendanceDate 00:00 Dhaka + 36h]`.
- **Behavior:**
  - Updates an existing `AttendanceRecord` or creates a new one for `(employeeId, attendanceDate)`.
  - Recomputes `lateMinutes` (timestamp comparison against `graceEndUtc`, counted from `shiftStartUtc`) and `workedMinutes` from the supplied timestamps (or `0` when cleared/absent/holiday/weekend).
  - Sets `isOverridden = true`, `overrideReason`, `overriddenById = actor.id`, `overriddenAt = now`.
  - Writes `ATTENDANCE_OVERRIDDEN` to `AuditLog` with `beforeJson` and `afterJson`.

---

## 7. Public Holidays (`holidays:manage`)

- **Permission:** Dedicated `"holidays:manage"` permission added to `src/modules/auth/permissions.ts`, granted to `HR_ADMIN` and `SUPER_ADMIN` only.
- **CRUD & Recomputation:**
  - List by `year` (with `includeArchived`), create, edit (`name`, `date`, `isLunar`, `notes`), and archive/unarchive (`isActive`).
  - Enforces unique `date` (`P2002` → friendly error).
  - **Automatic System-Row Recomputation:** On creating, editing (both old and new dates if `date` changed), archiving, or unarchiving a `PublicHoliday`, transactionally recomputes all un-punched, non-overridden system rows (`isOverridden === false && checkInAt === null`) for the affected date(s) to `HOLIDAY` / `WEEKEND` / `ABSENT` (preserving `ON_LEAVE` once leave hooks are wired), leaving punched (`checkInAt !== null`) and overridden (`isOverridden === true`) rows untouched.
  - Writes `PUBLIC_HOLIDAY_CREATED`, `PUBLIC_HOLIDAY_UPDATED`, `PUBLIC_HOLIDAY_ARCHIVED`, or `PUBLIC_HOLIDAY_UNARCHIVED` to `AuditLog` including `recomputedCount`.

---

## 8. Audit Logging Policy

- **Routine Self-Service Punches:** Check-in and check-out do **not** write `AuditLog` entries.
- **Audited Events Only:**
  - `ATTENDANCE_OVERRIDDEN`
  - `ATTENDANCE_DAY_FINALIZED`
  - `PUBLIC_HOLIDAY_CREATED`, `PUBLIC_HOLIDAY_UPDATED`, `PUBLIC_HOLIDAY_ARCHIVED`, `PUBLIC_HOLIDAY_UNARCHIVED`
  - `ATTENDANCE_ACTION_DENIED` (when an authorized/authenticated actor hits a security/rule denial such as self-override or unauthorized action where logged)

---

## 9. Views & Monthly Summary (`attendance:read`)

All views enforce server-side scope via `getAccessScope(actor, "attendance")` and `isInManagersTeam(actor, target)` from `src/modules/auth/scope.ts`, format all times/dates in `Asia/Dhaka`, and **never** expose sensitive PII or salary fields.

1. **My Attendance (`/attendance`):**
   - If `actor.employeeId === null`, renders an informational banner explaining web check-in is unavailable without a linked employee profile (no check-in button).
   - Otherwise renders today's shift card with **Check In** / **Check Out** action (`attendance:checkin`), `checkInAt`, `checkOutAt`, `lateMinutes`, `workedMinutes`, and status badge.
   - Month selector (`YYYY-MM`) displaying daily records (with `"Missing Check-out"` and `"Overridden"` badges).
   - **Monthly Summary Card:** Counts of `PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `WEEKEND`, `HOLIDAY`, `ON_LEAVE`, `incompleteCount`, and `totalWorkedHours`.
2. **Team Attendance (`/attendance/team`):**
   - Visible to `MANAGER` (plus `HR_ADMIN`/`SUPER_ADMIN`).
   - Strictly scoped to `isInManagersTeam(actor, employee)`.
   - Month/date filter + per-employee monthly summary and daily records.
3. **Company Attendance (`/attendance/company`):**
   - Visible to `HR_ADMIN` / `SUPER_ADMIN` (`all` scope).
   - Filters: date range (`from`, `to`, **capped at 92 days**), `departmentId`, `status`, and employee search; **mandatory pagination** (`attendanceDate: "desc", id: "asc"`).
   - Includes **"Finalize Day / Catch-up"** control and **Manual Override** dialog (`attendance:override`).
4. **Public Holidays (`/attendance/holidays`):**
   - HR Admin page (`holidays:manage`) to manage `PublicHoliday` rows by year with `isLunar` flag and `isActive` archive toggle.

---

## 10. Chunked Implementation Plan (Approvable Sequentially)

- **Chunk A1 — `time.ts` + `schemas.ts` + Unit Tests:**
  - Pure `Asia/Dhaka` time/shift/late/worked-minutes helpers, explicit `Asia/Dhaka` display formatters, Zod schemas (including 92-day company range cap, 10-char override reason, public holiday schemas), and Vitest unit tests (`time.test.ts`, `schemas.test.ts`).
- **Chunk A2 — Punch Services & Actions (`checkIn`, `checkOut`) + Integration Tests:**
  - `checkIn` / `checkOut` services with injectable `now`, 3h earliest check-in (`"Check-in opens at HH:mm"`), `P2002` double check-in handling, 16h most-recent-open-record check-out lookup, 5-min min check-out, conditional `updateMany`, `INACTIVE` & pre-join guards, Server Actions (`attendance:checkin`), `actions.test.ts`, and Neon integration tests (`punch.integration.test.ts`).
- **Chunk A3 — `holidays:manage`, Finalize, Override, Holiday CRUD, Reads & Summaries + Tests:**
  - Add `"holidays:manage"` to `src/modules/auth/permissions.ts` (`HR_ADMIN`, `SUPER_ADMIN`).
  - `finalizeAttendanceDay` / `finalizeAttendanceRange` (via `EmploymentHistory`), `overrideAttendance` (no self-override, future/24h/window/10-char rules), `PublicHoliday` CRUD + un-punched row recomputation, scoped reads & monthly summaries, Server Actions (`actions.test.ts` 403 checks), and Neon integration tests (`admin.integration.test.ts`).
- **Chunk B1 — Protected Navigation + My Attendance UI + Playwright E2E:**
  - Update `src/app/(protected)/layout.tsx` sidebar with Attendance links.
  - Build `/attendance` (no-employee explanation, check-in/out card, monthly list & summary) and Playwright E2E (check-in → check-out).
- **Chunk B2 — Team, Company & Public Holidays UI + Playwright E2E:**
  - Build `/attendance/team`, `/attendance/company` (92-day cap, pagination, finalize, override dialog), and `/attendance/holidays` using `shadcn/ui`, plus Playwright E2E (HR override & holiday management).

---

## 11. Known Gaps (Deferred Post-Wave 1)

1. **Shift Roster Assignments (`ShiftRosterAssignment`):** Wave 1 evaluates every employee against `Employee.defaultShiftId` and `Shift.defaultOffDays`; date-ranged rotating rosters and custom off-days arrive in Wave 2.
2. **Attendance Regularization (`AttendanceRegularization`):** Employees cannot yet submit self-service missed-punch or late-waiver requests; HR handles corrections via `attendance:override` in Wave 1.
3. **Compensatory Leave (`CompOffRequest`) & Late CL/LWP Penalties:** Automatic `1.0` CL / `LWP` deductions and weekend/holiday Comp-Off earning are deferred to Leave / Wave 2 integration.
4. **Payroll Period Locking & Leave Reconciliation Hooks:** The payroll lock and leave reconciliation hooks (`ON_LEAVE` transitions on leave approval/cancellation and payroll-lock blocks on finalization/overrides) are documented `TODO` comments only in Wave 1.
5. **Geolocation / IP / Biometric Restrictions:** Web check-in does not restrict by office IP, GPS geofence, or biometric hardware.
6. **Overtime Calculation:** Extra minutes beyond `shift.durationMinutes` are reflected in `workedMinutes` but not separately classified as overtime.
7. **Scheduled Cron Runner:** `finalizeAttendanceDay` is idempotent and ready to invoke from a cron endpoint, but automated cron wiring is deferred until deployment setup.
8. **16-Hour Open-Record Window Edge Case:** Because check-out looks back 16 hours for the most recent open record, a forgotten check-out from yesterday could attach a late punch to yesterday's record if the employee has not checked in today; a possible future refinement is bounding the window to `shift end + 6 hours`.
