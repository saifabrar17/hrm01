# Database Design (MVP): HRM Web Application

**Database Engine:** PostgreSQL (Hosted Neon, pooled `DATABASE_URL` at runtime, direct `DIRECT_URL` for CLI migrations)  
**ORM:** Prisma 7 (`@prisma/client` + `@prisma/adapter-pg`)  
**Timezone Standard:** `Asia/Dhaka` (`UTC+6`) — calendar dates stored as PostgreSQL `DATE` (`@db.Date`), timestamps as `TIMESTAMPTZ`.

---

## 1. Entity Inventory & Purpose

| #   | Entity                     | Module        |  Wave  | Purpose                                                                                                    |
| :-- | :------------------------- | :------------ | :----: | :--------------------------------------------------------------------------------------------------------- |
| 1   | `User`                     | Auth          | Wave 1 | Authentication credentials, RBAC role, account lock/active state, password reset tokens.                   |
| 2   | `Session`                  | Auth          | Wave 1 | Server-side session tracking so deactivating an employee immediately revokes access.                       |
| 3   | `Department`               | Departments   | Wave 1 | Organizational units, department code, and assigned Department Head (fallback Stage 2 approver).           |
| 4   | `Designation`              | Departments   | Wave 1 | Standardized job titles and optional grades/levels.                                                        |
| 5   | `Employee`                 | Employees     | Wave 1 | Core employee profile, reporting line, shift default, PII, compensation, and `Active`/`Inactive` status.   |
| 6   | `EmploymentHistory`        | Employees     | Wave 1 | Tracks each employment tenure (`joiningDate`, `exitDate`, `confirmationDate`) across rehires.              |
| 7   | `Shift`                    | Attendance    | Wave 1 | Shift definitions (`REGULAR` 9 AM–5 PM seeded in Wave 1; 3-shift roster templates in Wave 2).              |
| 8   | `AttendanceRecord`         | Attendance    | Wave 1 | Daily check-in/out log, late minutes, daily status, and HR manual override metadata.                       |
| 9   | `PublicHoliday`            | Leave         | Wave 1 | Annual Bangladesh public holiday calendar (including lunar/moon-sighting flag).                            |
| 10  | `LeavePolicyConfig`        | Leave         | Wave 1 | Yearly/global configurable leave & grace-time parameters (quotas, EL cap `40`, Comp-Off `15` days).        |
| 11  | `LeaveBalance`             | Leave         | Wave 1 | Materialized balance summary per employee, leave year, and leave type for fast reads.                      |
| 12  | `LeaveLedgerEntry`         | Leave         | Wave 1 | Immutable append-only audit ledger for every accrual, deduction, LWP, expiry, and rollover.                |
| 13  | `LeaveRequest`             | Leave         | Wave 1 | Leave applications with 2-stage approval (`HR Admin` → `Direct Supervisor`) and rejection reasons.         |
| 14  | `AuditLog`                 | Cross-cutting | Wave 1 | Immutable security & compliance log for role changes, salary updates, overrides, and status transitions.   |
| 15  | `ShiftRosterAssignment`    | Attendance    | Wave 2 | Date-ranged roster assignments and custom weekly off-days for rostered employees.                          |
| 16  | `AttendanceRegularization` | Attendance    | Wave 2 | Employee requests to correct missed punches or waive late status (reversing CL/LWP penalty).               |
| 17  | `CompOffRequest`           | Leave         | Wave 2 | Requests to earn Compensatory Leave (`1.0` or `0.5`) for working on a weekend/holiday, with 15-day expiry. |

> **Migration Waves:**
>
> - **Wave 1 (Initial MVP Migration):** `User`, `Session`, `Department`, `Designation`, `Employee`, `EmploymentHistory`, `Shift` (seed `REGULAR` shift only), `AttendanceRecord`, `PublicHoliday`, `LeavePolicyConfig`, `LeaveBalance`, `LeaveLedgerEntry`, `LeaveRequest`, `AuditLog`.
> - **Wave 2 (Subsequent Migration):** `ShiftRosterAssignment`, `AttendanceRegularization`, `CompOffRequest` (plus seeding 3 roster `Shift` rows).

---

## 2. Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    User ||--o{ Session : "has"
    User ||--o| Employee : "links to"

    Department ||--o{ Employee : "contains"
    Department }o--o| Employee : "headed by"
    Designation ||--o{ Employee : "assigned to"
    Employee ||--o{ Employee : "manages"

    Employee ||--o{ EmploymentHistory : "has tenures"
    Shift ||--o{ Employee : "default shift"
    Employee ||--o{ ShiftRosterAssignment : "assigned roster"
    Shift ||--o{ ShiftRosterAssignment : "uses shift"

    Employee ||--o{ AttendanceRecord : "logs"
    Shift ||--o{ AttendanceRecord : "evaluated against"
    AttendanceRecord ||--o{ AttendanceRegularization : "regularized by"

    Employee ||--o{ LeaveBalance : "holds"
    Employee ||--o{ LeaveLedgerEntry : "records"
    Employee ||--o{ LeaveRequest : "applies"
    Employee ||--o{ CompOffRequest : "earns"
    AttendanceRecord ||--o| CompOffRequest : "verifies"

    User ||--o{ AuditLog : "performs"
```

---

## 3. Entity Specifications

### 3.1 `User` (Auth)

- **Key Fields:**
  - `id` (`String` UUID/CUID, PK)
  - `email` (`String`, synced from `Employee.workEmail` for employees; standalone for non-employee Super Admin)
  - `emailNormalized` (`String`, lowercase trimmed email)
  - `passwordHash` (`String`)
  - `role` (`Role` enum: `SUPER_ADMIN | HR_ADMIN | MANAGER | EMPLOYEE`)
  - `isActive` (`Boolean`, default `true`)
  - `lastLoginAt` (`DateTime?`)
  - `passwordResetTokenHash` (`String?`), `passwordResetExpiresAt` (`DateTime?`)
  - `createdAt`, `updatedAt`
- **Relations:** Has many `Session`; 1:1 optional `Employee` (`Employee.userId`).
- **Unique Constraints:** `emailNormalized` (case-insensitive login uniqueness), `passwordResetTokenHash`.
- **Indexes:** `(role, isActive)` for admin user filtering.
- **Why:** Separates authentication credentials from HR profile data so Super Admin can exist without an employee record if needed, and role checks are fast.

### 3.2 `Session` (Auth)

- **Key Fields:**
  - `id` (`String`, PK)
  - `userId` (`String`, FK → `User.id`)
  - `tokenHash` (`String`)
  - `expiresAt` (`DateTime`)
  - `revokedAt` (`DateTime?`)
  - `ipAddress` (`String?`), `userAgent` (`String?`)
  - `createdAt`
- **Relations:** Belongs to `User` (`onDelete: Cascade`).
- **Unique Constraints:** `tokenHash`.
- **Indexes:** `(userId, revokedAt, expiresAt)` to quickly validate active sessions and revoke all sessions when an employee becomes `INACTIVE`.
- **Why:** Stateless JWTs alone cannot be revoked immediately upon offboarding; server-backed sessions guarantee instant access revocation.

### 3.3 `Department` (Departments)

- **Key Fields:**
  - `id` (`String`, PK)
  - `name` (`String`), `nameNormalized` (`String`)
  - `code` (`String`)
  - `headEmployeeId` (`String?`, FK → `Employee.id`)
  - `isActive` (`Boolean`, default `true`)
  - `createdAt`, `updatedAt`
- **Relations:** Has many `Employee` (`"DepartmentEmployees"`, `onDelete: Restrict`); optional `headEmployee` (`Employee`, `"DepartmentHead"`, `onDelete: Restrict`).
- **Unique Constraints:** `nameNormalized`, `code`.
- **Indexes:** `(isActive)` for active dropdowns.
- **Why:** `nameNormalized` enforces case-insensitive uniqueness per PRD; `headEmployeeId` is nullable so departments can be seeded/created before assigning a head, breaking the circular dependency with `Employee.departmentId`.

### 3.4 `Designation` (Departments)

- **Key Fields:**
  - `id` (`String`, PK)
  - `title` (`String`), `titleNormalized` (`String`)
  - `grade` (`String?`)
  - `isActive` (`Boolean`, default `true`)
  - `createdAt`, `updatedAt`
- **Relations:** Has many `Employee`.
- **Unique Constraints:** `titleNormalized`.
- **Indexes:** `(isActive)`.
- **Why:** Enforces standardized job titles across 100–500 employees with case-insensitive uniqueness.

### 3.5 `Employee` (Employees)

- **Key Fields:**
  - `id` (`String`, PK)
  - `userId` (`String?`, FK → `User.id`)
  - `employeeCode` (`String`, e.g., `EMP-0042`)
  - `firstName` (`String`), `lastName` (`String`)
  - `workEmail` (`String` — stored **trimmed and lowercased**; **source of truth** for employee work email, synced to `User.email` / `User.emailNormalized`)
  - `status` (`EmployeeStatus` enum: `ACTIVE | INACTIVE`)
  - `employmentType` (`EmploymentType` enum: `PROBATION | PERMANENT`)
  - `departmentId` (`String`, FK → `Department.id`)
  - `designationId` (`String`, FK → `Designation.id`)
  - `managerId` (`String?`, self-FK → `Employee.id`)
  - `defaultShiftId` (`String`, FK → `Shift.id`)
  - `currentJoiningDate` (`DateTime`, `@db.Date`)
  - `confirmationDate` (`DateTime?`, `@db.Date`)
  - `inactiveAt` (`DateTime?`)
  - **Sensitive PII:** `nid` (`String?`), `personalPhone` (`String?`), `personalEmail` (`String?`), `homeAddress` (`String?`), `emergencyContactName` (`String?`), `emergencyContactPhone` (`String?`)
  - **Sensitive Compensation:** `baseSalary` (`Decimal(12, 2)`), `currency` (`String`, default `"BDT"`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `User` (`onDelete: Restrict`), `Department` (`"DepartmentEmployees"`, `onDelete: Restrict`), `Designation` (`onDelete: Restrict`), `Shift` (`onDelete: Restrict`), optional `manager` (`Employee`, `"EmployeeManager"`, `onDelete: Restrict`); has many `subordinates`, `headedDepartments` (`"DepartmentHead"`), `EmploymentHistory`, `ShiftRosterAssignment`, `AttendanceRecord`, `LeaveBalance`, `LeaveLedgerEntry`, `LeaveRequest`, `CompOffRequest`.
- **Unique Constraints:** `userId`, `employeeCode`, `workEmail`.
- **Indexes:** `(status, departmentId)`, `(managerId, status)`, `(employmentType, status)`.
- **Why:** Composite indexes speed up active directory filtering, manager team views, and monthly Earned Leave accrual jobs (filtering `ACTIVE` + `PERMANENT`). `Decimal(12, 2)` avoids floating-point errors.

### 3.6 `EmploymentHistory` (Employees)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `joiningDate` (`DateTime`, `@db.Date`)
  - `confirmationDate` (`DateTime?`, `@db.Date`)
  - `exitDate` (`DateTime?`, `@db.Date`)
  - `employmentTypeAtStart` (`EmploymentType`)
  - `departmentSnapshot` (`String`), `designationSnapshot` (`String`)
  - `exitReason` (`String?`), `notes` (`String?`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `Employee`.
- **Unique Constraints:** None (one employee can have multiple tenures).
- **Indexes:** `(employeeId, joiningDate)`.
- **Why:** Satisfies the rehire requirement: reactivating an `INACTIVE` employee keeps their original account and appends a new tenure record without losing prior joining/exit dates.

### 3.7 `Shift` (Attendance)

- **Key Fields:**
  - `id` (`String`, PK)
  - `name` (`String`, e.g., `Regular (9-5)`, `Shift 1 (Morning)`)
  - `code` (`String`, e.g., `REG`, `ROT_1`, `ROT_2`, `ROT_3`)
  - `type` (`ShiftType` enum: `REGULAR | ROSTER`)
  - `startTime` (`String`, `HH:mm` in 24h, e.g., `"09:00"`, `"22:00"`)
  - `endTime` (`String`, `HH:mm` in 24h, e.g., `"17:00"`, `"06:00"`)
  - `isCrossMidnight` (`Boolean`, default `false`)
  - `durationMinutes` (`Int`, default `480`)
  - `graceMinutes` (`Int`, default `15`)
  - `defaultOffDays` (`Int[]`, JavaScript `Date.prototype.getDay()` `0–6` where Sunday = `0`, ..., Friday = `5`, Saturday = `6`; default `[5, 6]`)
  - `isActive` (`Boolean`, default `true`)
  - `createdAt`, `updatedAt`
- **Relations:** Has many `Employee` (`defaultShift`), `ShiftRosterAssignment`, `AttendanceRecord`.
- **Unique Constraints:** `code`, `name`.
- **Indexes:** `(type, isActive)`.
- **Why:** Supports both the 9 AM–5 PM Regular shift and the 3 Roster shifts (including cross-midnight Shift 3) with per-shift configurable grace minutes.

### 3.8 `ShiftRosterAssignment` (Attendance)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `shiftId` (`String`, FK → `Shift.id`)
  - `effectiveFrom` (`DateTime`, `@db.Date`)
  - `effectiveTo` (`DateTime?`, `@db.Date`)
  - `customOffDays` (`Int[]`, overrides shift default off-days if non-empty)
  - `assignedById` (`String`, FK → `User.id`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `Employee`, `Shift`, `assignedBy` (`User`).
- **Unique Constraints:** None (overlap validation enforced in `attendance/service.ts`).
- **Indexes:** `(employeeId, effectiveFrom, effectiveTo)` for fast lookup of an employee's active shift and off-days on any given date.
- **Why:** Rostered staff rotate between 3 shifts and may have custom weekly off-days (e.g., Tue/Wed instead of Fri/Sat).

### 3.9 `AttendanceRecord` (Attendance)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `shiftId` (`String`, FK → `Shift.id`)
  - `attendanceDate` (`DateTime`, `@db.Date` — shift start date in `Asia/Dhaka`)
  - `checkInAt` (`DateTime?`)
  - `checkOutAt` (`DateTime?`)
  - `status` (`AttendanceStatus` enum: `PRESENT | LATE | HALF_DAY | ABSENT | ON_LEAVE | WEEKEND | HOLIDAY`)
  - `lateMinutes` (`Int`, default `0`)
  - `workedMinutes` (`Int`, default `0`)
  - `isOverridden` (`Boolean`, default `false`)
  - `overrideReason` (`String?`), `overriddenById` (`String?`), `overriddenAt` (`DateTime?`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `Employee`, `Shift`; has many `AttendanceRegularization`; optional 1:1 `CompOffRequest`.
- **Unique Constraints:** `(employeeId, attendanceDate)` — prevents duplicate check-ins for the same shift date (and automatically provides the `(employeeId, attendanceDate)` index).
- **Indexes:** `(attendanceDate, status)` for HR daily attendance dashboards.
- **Why:** Anchoring on `attendanceDate` (shift start date) cleanly solves Shift 3 cross-midnight check-outs (`Day D+1` check-out updates `Day D`'s record).

### 3.10 `AttendanceRegularization` (Attendance)

- **Key Fields:**
  - `id` (`String`, PK)
  - `attendanceRecordId` (`String`, FK → `AttendanceRecord.id`)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `requestedCheckInAt` (`DateTime?`)
  - `requestedCheckOutAt` (`DateTime?`)
  - `reason` (`String`)
  - `status` (`ApprovalStatus` enum: `PENDING | APPROVED | REJECTED`)
  - `reviewedById` (`String?`, FK → `User.id`)
  - `reviewedAt` (`DateTime?`), `reviewComment` (`String?`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `AttendanceRecord`, `Employee`, optional `reviewedBy` (`User`).
- **Unique Constraints:** None (an employee may re-apply if a previous request was rejected).
- **Indexes:** `(status, employeeId)` for Manager/HR pending queues.
- **Why:** Provides an auditable workflow to fix missed punches and automatically reverse `1.0` CL / `LWP` late penalties on approval.

### 3.11 `PublicHoliday` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `name` (`String`)
  - `date` (`DateTime`, `@db.Date`)
  - `year` (`Int`)
  - `isLunar` (`Boolean`, default `false`)
  - `isActive` (`Boolean`, default `true`)
  - `notes` (`String?`)
  - `createdAt`, `updatedAt`
- **Relations:** Standalone calendar table queried by `attendance` and `leave` services.
- **Unique Constraints:** `(date)` (or `(date, name)` if two holidays ever coincide, though `(date)` is cleaner for leave day exclusion).
- **Indexes:** `(year, isActive)`.
- **Why:** Enables fast date-range holiday lookups and flags lunar (moon-sighting) holidays when HR adjusts dates.

### 3.12 `LeavePolicyConfig` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `leaveYear` (`Int`)
  - `sickAnnualQuota` (`Decimal(4, 1)`, default `10.0`)
  - `casualAnnualQuota` (`Decimal(4, 1)`, default `7.0`)
  - `earnedMonthlyAccrual` (`Decimal(4, 1)`, default `1.0`)
  - `earnedMaxCarryForward` (`Decimal(5, 1)`, default `40.0`)
  - `compOffValidityDays` (`Int`, default `15`)
  - `sickProofThresholdDays` (`Int`, default `3`)
  - `defaultGraceMinutes` (`Int`, default `15`)
  - `updatedById` (`String?`)
  - `updatedAt`
- **Unique Constraints:** `(leaveYear)`.
- **Why:** Keeps annual policy rules data-driven rather than hardcoded, while preserving historical policy settings per year.

### 3.13 `LeaveBalance` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `leaveYear` (`Int`)
  - `leaveType` (`LeaveType` enum: `SICK | CASUAL | EARNED | COMPENSATORY`)
  - `entitled` (`Decimal(5, 2)`, default `0`)
  - `carriedForward` (`Decimal(5, 2)`, default `0`)
  - `accrued` (`Decimal(5, 2)`, default `0`)
  - `used` (`Decimal(5, 2)`, default `0`)
  - `pending` (`Decimal(5, 2)`, default `0`)
  - `expired` (`Decimal(5, 2)`, default `0`)
  - `updatedAt`
- **Relations:** Belongs to `Employee`.
- **Unique Constraints:** `(employeeId, leaveYear, leaveType)`.
- **Indexes:** `(leaveYear, leaveType)` for year-end rollover jobs.
- **Why:** Allows O(1) balance reads on dashboards while `Decimal(5, 2)` accurately represents `0.5` half-day and pro-rata values.

### 3.14 `LeaveLedgerEntry` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `leaveYear` (`Int`)
  - `leaveType` (`LeaveType` enum: `SICK | CASUAL | EARNED | COMPENSATORY | LWP`)
  - `entryType` (`LedgerEntryType` enum)
  - `delta` (`Decimal(5, 2)`)
  - `balanceAfter` (`Decimal(5, 2)`)
  - `referenceType` (`String?`, **system-generated entries must always set a non-null `referenceType`**, e.g., `"LEAVE_REQUEST"`, `"ATTENDANCE_RECORD"`, `"MONTHLY_ACCRUAL"`, `"COMP_OFF"`, `"YEAR_END_JOB"`)
  - `referenceId` (`String?`, **system-generated entries must always set a non-null `referenceId`**, e.g., `<employeeId>:<YYYY-MM>` for monthly accrual)
  - `expiresAt` (`DateTime?`, `@db.Date` — set to `workedDate + 15 days` for Comp-Off credits)
  - `reason` (`String?`)
  - `actorId` (`String?`)
  - `createdAt`
- **Relations:** Belongs to `Employee` (`onDelete: Restrict`).
- **Unique Constraints:** Idempotency key `(referenceType, referenceId, entryType, leaveType, leaveYear)`. Because PostgreSQL treats `NULL`s as distinct in unique indexes, all system-generated entries **must** populate non-null `referenceType` and `referenceId` so duplicate accruals, penalties, or rollovers are impossible.
- **Indexes:** `(employeeId, leaveYear, leaveType, createdAt)`, `(leaveType, expiresAt)` for expiring Comp-Off credits after 15 days.
- **Why:** Every balance mutation (monthly EL accrual, late CL penalty, LWP fallback, Comp-Off expiry, year-end reset) is traceable and reversible.

### 3.15 `LeaveRequest` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `leaveType` (`LeaveType` enum: `SICK | CASUAL | EARNED | COMPENSATORY | LWP`)
  - `startDate` (`DateTime`, `@db.Date`)
  - `endDate` (`DateTime`, `@db.Date`)
  - `durationType` (`LeaveDuration` enum: `FULL_DAY | FIRST_HALF | SECOND_HALF`)
  - `totalDays` (`Decimal(5, 2)`)
  - `reason` (`String`)
  - `attachmentUrl` (`String?`, medical proof for >3 consecutive Sick Leave days)
  - `status` (`LeaveRequestStatus` enum: `PENDING_HR | PENDING_MANAGER | APPROVED | REJECTED | CANCELLED`)
  - `hrReviewerId` (`String?`, FK → `User.id`), `hrReviewedAt` (`DateTime?`), `hrComment` (`String?`)
  - `managerReviewerId` (`String?`, FK → `User.id`), `managerReviewedAt` (`DateTime?`), `managerComment` (`String?`)
  - `cancelledAt` (`DateTime?`)
  - `recalculationRequired` (`Boolean`, default `false`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `Employee`, optional `hrReviewer` (`User`), optional `managerReviewer` (`User`).
- **Unique Constraints:** None (overlap checks handled transactionally in `leave/service.ts`).
- **Indexes:** `(employeeId, status, startDate, endDate)` for overlap checks; `(status, createdAt)` for HR & Manager approval queues.
- **Why:** Models the exact 2-stage workflow (`PENDING_HR` → `PENDING_MANAGER` → `APPROVED`/`REJECTED`) with separate reviewer timestamps and mandatory rejection comments. Enforces one active pending request (`PENDING_HR` or `PENDING_MANAGER`) per employee at a time, and supports dual-year `LeaveBalance` / `LeaveLedgerEntry` deductions when a request spans Dec 31 → Jan 1.

### 3.16 `CompOffRequest` (Leave)

- **Key Fields:**
  - `id` (`String`, PK)
  - `employeeId` (`String`, FK → `Employee.id`)
  - `workedDate` (`DateTime`, `@db.Date`)
  - `attendanceRecordId` (`String?`, FK → `AttendanceRecord.id`)
  - `creditDays` (`Decimal(3, 1)` — `1.0` or `0.5`)
  - `expiresAt` (`DateTime`, `@db.Date` — `workedDate + 15 days`)
  - `reason` (`String`)
  - `status` (`LeaveRequestStatus` enum: `PENDING_HR | PENDING_MANAGER | APPROVED | REJECTED | CANCELLED`)
  - `hrReviewerId` (`String?`, FK → `User.id`), `hrReviewedAt` (`DateTime?`), `hrComment` (`String?`)
  - `managerReviewerId` (`String?`, FK → `User.id`), `managerReviewedAt` (`DateTime?`), `managerComment` (`String?`)
  - `createdAt`, `updatedAt`
- **Relations:** Belongs to `Employee`, optional `AttendanceRecord`, optional `hrReviewer` (`User`), optional `managerReviewer` (`User`).
- **Unique Constraints:** `(employeeId, workedDate)` (prevents duplicate Comp-Off claims for the same off-day) and `attendanceRecordId`.
- **Indexes:** `(status, expiresAt)`.
- **Why:** Tracks the exact `workedDate` so the 15-day expiry window is enforced from the date worked, and uses the same 2-stage approval (`HR Admin → Direct Supervisor`) as `LeaveRequest`.

### 3.17 `AuditLog` (Cross-cutting)

- **Key Fields:**
  - `id` (`String`, PK)
  - `actorId` (`String?`, FK → `User.id`)
  - `action` (`String`, e.g., `EMPLOYEE_REACTIVATED`, `ROLE_CHANGED`, `SALARY_UPDATED`)
  - `entityType` (`String`), `entityId` (`String`)
  - `beforeJson` (`Json?`), `afterJson` (`Json?`)
  - `ipAddress` (`String?`)
  - `createdAt`
- **Relations:** Optional `actor` (`User`).
- **Indexes:** `(entityType, entityId, createdAt)`, `(actorId, createdAt)`.
- **Why:** Provides tamper-evident history for security-sensitive actions without polluting domain tables.

---

## 4. Key Design Decisions

### 4.1 Referential Integrity (`onDelete`), Circular Relations & Seeding Order

- **`onDelete` Policy:** Every foreign key uses **`Restrict`** by default to prevent accidental cascading deletion of employees, departments, attendance logs, or leave ledgers. The **only** exception is `Session -> User` (`onDelete: Cascade`), so deleting a user record in tests/setup cleans up sessions cleanly (in production, offboarding sets `User.isActive = false` and `Session.revokedAt = now()`).
- **Circular Relation (`Department.headEmployeeId` ↔ `Employee.departmentId`):**
  - Modeled in Prisma with explicit named relations: `"DepartmentEmployees"` (`Employee.departmentId -> Department.id`, required, `onDelete: Restrict`) and `"DepartmentHead"` (`Department.headEmployeeId -> Employee.id`, nullable, `onDelete: Restrict`).
  - **Seeding Order:**
    1. Seed `Shift` (`REGULAR` 9:00–17:00 in Wave 1) and `Designation` records.
    2. Seed `Department` records with `headEmployeeId = null`.
    3. Seed `User` and `Employee` records (linking `Employee.departmentId` to the seeded `Department`, with `Employee.workEmail` as the source of truth synced to `User.email`/`emailNormalized`).
    4. Update `Department.headEmployeeId` to link each department's head `Employee`.

### 4.2 Soft Deletes vs. `Active` / `Inactive` + `EmploymentHistory`

- Per PRD v1.3, **employees are never hard-deleted or soft-deleted with `deletedAt`**.
- Instead, `Employee.status` transitions between `ACTIVE` and `INACTIVE` (`inactiveAt` recorded), which preserves all historical attendance, leave, and audit records.
- Setting an employee to `INACTIVE` sets `User.isActive = false` and revokes all `Session` rows (`revokedAt = now()`).
- If an `INACTIVE` employee rejoins, HR reactivates the same `Employee` and `User` record and inserts a new `EmploymentHistory` row with the new `joiningDate`. Prior leave balances are **never restored**.
- Departments, Designations, Shifts, and Public Holidays use `isActive` (`Boolean`) for archival so historical foreign keys remain valid.

### 4.3 Audit Fields

- Mutable operational tables (`User`, `Department`, `Designation`, `Employee`, `Shift`, `AttendanceRecord`, `LeaveRequest`) include `createdAt` and `updatedAt`.
- Overrides and approvals record explicit actor + timestamp + reason columns (`overriddenById`, `hrReviewerId`, `managerReviewerId`).
- High-sensitivity mutations (role changes, salary edits, account activation/deactivation, manual balance adjustments) also write before/after snapshots to `AuditLog`.

### 4.4 Enums

- `Role`: `SUPER_ADMIN`, `HR_ADMIN`, `MANAGER`, `EMPLOYEE`
- `EmployeeStatus`: `ACTIVE`, `INACTIVE`
- `EmploymentType`: `PROBATION`, `PERMANENT`
- `ShiftType`: `REGULAR`, `ROSTER`
- `AttendanceStatus`: `PRESENT`, `LATE`, `HALF_DAY`, `ABSENT`, `ON_LEAVE`, `WEEKEND`, `HOLIDAY`
- `ApprovalStatus`: `PENDING`, `APPROVED`, `REJECTED`
- `LeaveType`: `SICK`, `CASUAL`, `EARNED`, `COMPENSATORY`, `LWP`
- `LeaveDuration`: `FULL_DAY`, `FIRST_HALF`, `SECOND_HALF`
- `LeaveRequestStatus`: `PENDING_HR`, `PENDING_MANAGER`, `APPROVED`, `REJECTED`, `CANCELLED`
- `LedgerEntryType`: `INITIAL_GRANT`, `PRO_RATA_GRANT`, `MONTHLY_ACCRUAL`, `LEAVE_DEDUCTION`, `LEAVE_RESTORE`, `LATE_PENALTY`, `LATE_PENALTY_REVERSAL`, `COMP_OFF_EARNED`, `COMP_OFF_EXPIRED`, `YEAR_END_CARRY_FORWARD`, `YEAR_END_RESET`, `MANUAL_ADJUSTMENT`, `LWP_RECORDED`

### 4.5 How Leave Balances Are Calculated

1. **Available Balance Formula & Atomic Reservation:**
   $$\text{Available} = \text{entitled} + \text{carriedForward} + \text{accrued} - \text{used} - \text{pending} - \text{expired}$$
   - On submission (`PENDING_HR`): increments `LeaveBalance.pending` inside a Prisma `$transaction` using a conditional update (`available >= requestedDays`) so concurrent submissions cannot overspend the balance. Also enforces that an employee cannot submit a new `LeaveRequest` while they already have a `PENDING_HR` or `PENDING_MANAGER` request.
   - On rejection or cancellation: decrements `pending` (`LEAVE_RESTORE`).
   - On Stage 2 approval (`Direct Supervisor`, falling back to `Department.headEmployeeId` if `managerId` is unset): moves `pending` to `used` (`LEAVE_DEDUCTION`).
   - Requests spanning Dec 31 → Jan 1 split deductions across both `leaveYear` `LeaveBalance` rows and write separate `LeaveLedgerEntry` records per year.
2. **Pro-Rata on Joining (Probation & Permanent):**
   - Joining on/before the 15th counts `1.0` month; joining after the 15th counts `0.5` month.
   - `entitled = roundToHalf((remainingMonths / 12) * annualQuota)` (`10` for Sick, `7` for Casual).
3. **Earned Leave Accrual (Permanent Only — Lazy & Idempotent):**
   - Rather than a background cron job for now, Earned Leave (`+1.0` day per completed month for `ACTIVE` + `PERMANENT` employees) is accrued **lazily and idempotently** on leave balance reads/applications.
   - The service checks completed months since `confirmationDate` (or tenure start) in the current `leaveYear` and inserts `LeaveLedgerEntry` rows with `referenceType = "MONTHLY_ACCRUAL"`, `referenceId = "<employeeId>:<YYYY-MM>"`, `entryType = MONTHLY_ACCRUAL`, `leaveType = EARNED`, `leaveYear = YYYY`. The `(referenceType, referenceId, entryType, leaveType, leaveYear)` unique constraint guarantees each month is credited at most once.
4. **Late Arrival Penalty:**
   - Check-in after `shiftStart + graceMinutes` checks `Casual Leave` available balance:
     - If `available >= 1.0`: deducts `1.0` from `CASUAL` (`LATE_PENALTY` ledger entry).
     - If `available < 1.0` (i.e. `0`): records `1.0` day under `LWP` (`LWP_RECORDED` ledger entry) without touching `EARNED`.
   - Approved `AttendanceRegularization` reverses the exact `LATE_PENALTY` or `LWP_RECORDED` entry.
5. **Compensatory Leave (15-Day Expiry):**
   - Credited with `expiresAt = workedDate + 15 days`. A scheduled/on-demand check expires unused credits past `expiresAt` (`COMP_OFF_EXPIRED`).
6. **Year-End Rollover (Dec 31 → Jan 1):**
   - `SICK` and `CASUAL` unused balances reset to `0` (`YEAR_END_RESET`); new year gets `10.0` and `7.0`.
   - `EARNED` carries forward `min(unusedEL, 40.0)` (`YEAR_END_CARRY_FORWARD`); excess lapses.

### 4.6 Weekends (Friday/Saturday) & Public Holidays Handling

- **Weekend Determination:** For any date `D`, the service resolves the employee's active `ShiftRosterAssignment` (if any) or `Employee.defaultShift`:
  - Uses `customOffDays` if set, otherwise `Shift.defaultOffDays` (default `[5, 6]` = Friday & Saturday).
- **Public Holidays:** Checked against `PublicHoliday` where `date = D` and `isActive = true`.
- **Leave Day Calculation:**
  - **Casual, Earned, Compensatory:** Skip any date `D` that is a weekend/off-day or an active `PublicHoliday`.
  - **Sick Leave (Standard Sandwich Rule):** Working days are counted first; if a weekend or public holiday block is **strictly bounded on both sides** by Sick Leave days within a single `LeaveRequest` (`startDate..endDate`), those intervening off-days/holidays are included in `totalDays`. _(Known limitation: sandwiching across two separate consecutive requests is not auto-detected and is handled manually by HR if needed.)_
  - **Lunar Holiday Adjustments:** Updating a `PublicHoliday.date` flags overlapping `LeaveRequest` rows with `recalculationRequired = true` for HR review.

---

## 5. Sensitive Fields & Access Restriction

| Entity     | Sensitive Fields                                                                                        | Allowed Roles                                                                 | Enforcement Strategy                                                                                                     |
| :--------- | :------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------- |
| `User`     | `passwordHash`, `passwordResetTokenHash`                                                                | **Never returned** (internal auth only)                                       | Explicit Prisma `select` / DTO mapping in `auth/service.ts`.                                                             |
| `Session`  | `tokenHash`, `ipAddress`, `userAgent`                                                                   | **Never returned** (internal auth only)                                       | Session lookup only in server auth middleware.                                                                           |
| `Employee` | `baseSalary`, `currency`                                                                                | `SUPER_ADMIN`, `HR_ADMIN`, or **Self** (`employee.userId === session.userId`) | Service-layer projection (`select` / field stripper); `MANAGER` and other `EMPLOYEE`s never receive compensation fields. |
| `Employee` | `nid`, `personalPhone`, `personalEmail`, `homeAddress`, `emergencyContactName`, `emergencyContactPhone` | `SUPER_ADMIN`, `HR_ADMIN`, or **Self**                                        | Stripped in `employees/service.ts` for directory and manager team views.                                                 |
| `AuditLog` | `beforeJson`, `afterJson`                                                                               | `SUPER_ADMIN` (all), `HR_ADMIN` (HR/Leave/Attendance only)                    | Role-filtered queries in audit/service; `MANAGER` and `EMPLOYEE` receive `403`.                                          |

---

## 6. Design Decisions Confirmed (Ready for Schema & Migration)

1. **`CompOffRequest` Approval:** Uses **2-stage approval** (`HR Admin → Direct Supervisor`), matching `LeaveRequest`.
2. **Stage 2 Approver:** Routes to the employee's **Direct Supervisor** (`Employee.managerId`), with `Department.headEmployeeId` as fallback if unset.
3. **Year-End Spanning Requests:** Allowed in a single `LeaveRequest`; deductions split across the old and new `leaveYear` `LeaveBalance` and `LeaveLedgerEntry` rows.
4. **Concurrency-Safe Balance Reservation:** `LeaveBalance.pending` is reserved on submit via a transactional conditional update (`available >= requestedDays`), released on reject/cancel, and moved to `used` on final approval.
5. **Single Pending Request & Sandwich Scope:** Employees cannot submit a new `LeaveRequest` while another request is `PENDING_HR` or `PENDING_MANAGER`. Sick Leave sandwiching applies within a single request (cross-request sandwiching is a documented limitation for manual HR adjustment).
