# Leave Module Design (Wave 1): HRM Web Application

**Module:** `src/modules/leave/`  
**Database Backing:** `LeavePolicyConfig`, `LeaveBalance`, `LeaveLedgerEntry`, `LeaveRequest`, `LeaveRequestDay` (proposed Wave 1.1 addition), `Employee`, `EmploymentHistory`, `Shift`, `PublicHoliday`, `AttendanceRecord`, `AuditLog` (Prisma 7 + Neon PostgreSQL)  
**Scope:** Wave 1 MVP only (`LeavePolicyConfig`, `LeaveBalance`, `LeaveLedgerEntry`, `LeaveRequest`). Excludes `CompOffRequest`, `AttendanceRegularization`, `ShiftRosterAssignment`, and automated late CL/LWP penalty deductions (Wave 2).  
**Authorization:** Enforced in server-side services & Server Actions via `requireUser()`, `requirePermission()`, and `src/modules/auth/scope.ts`.

---

## 1. Alignments & Disagreements With Existing Docs

Before writing code, note these explicit points where this design reconciles `prisma/schema.prisma`, `docs/DATABASE.md`, `docs/AUTH.md`, and the prompt:

1. **2-Stage Approval vs. `assignedApproverId` Fallback:**
   - `prisma/schema.prisma` and `docs/DATABASE.md` specify a 2-stage workflow (`PENDING_HR` → `PENDING_MANAGER` → `APPROVED`).
   - If an employee has no `managerId` and no `department.headEmployeeId`, `assignedApproverId` resolves to an active `HR_ADMIN` / `SUPER_ADMIN` employee (fallback).
   - **Alignment needed:** In `src/modules/auth/scope.ts`, `canApproveLeaveRequest(actor, "manager", request)` currently requires `actor.role === Role.MANAGER` (unless `SUPER_ADMIN`). To allow an `HR_ADMIN` who is explicitly `assignedApproverId` to complete Stage 2 (while still forbidding self-approval), we will update `canApproveLeaveRequest` so `request.assignedApproverId === actor.employeeId` is permitted for `MANAGER` or `HR_ADMIN` (and `HR_ADMIN` can approve Stage 2 if `assignedApproverId === null`).
2. **`LEAVE_RESERVE` / `LEAVE_RELEASE` Ledger Entries:**
   - `prisma/schema.prisma`'s `LedgerEntryType` enum does not yet include `LEAVE_RESERVE` or `LEAVE_RELEASE`. Adding them in a new migration ensures **every** `LeaveBalance` mutation (including `pending` reservation on submit and `pending` release on reject/cancel) is backed by an append-only `LeaveLedgerEntry` so `reconcileBalances` can recompute all columns (`entitled`, `carriedForward`, `accrued`, `used`, `pending`, `expired`) purely from the ledger.
3. **Additional Atomic Permissions:**
   - `src/modules/auth/permissions.ts` already defines `leave:apply`, `leave:read`, `leave:approve_hr`, `leave:approve_manager`, `leave:policy_write`. We will add `leave:cancel_any` and `leave:adjust_balance` (for `HR_ADMIN` and `SUPER_ADMIN`).

---

## 2. Proposed Schema Additions (New Migration Only)

We will **not** edit any existing migration. A single new Prisma migration will add:

1. **`LedgerEntryType` enum values:** `LEAVE_RESERVE`, `LEAVE_RELEASE`.
2. **`LeavePolicyConfig` optional policy fields:**
   - `maxBackdatedDays Int @default(30)` (employee self-service backdate limit; HR/Super Admin may bypass if needed or use `<= 90` days)
   - `minNoticeDays Int @default(0)` (default `0` days notice)
   - `sandwichRuleEnabled Boolean @default(false)` (controls single-request sandwich counting for `EARNED` leave)
3. **`LeaveRequestDay` table:**
   - Stores the exact counted calendar dates for each `LeaveRequest`, enabling O(1) `finalizeAttendanceDay` and `AttendanceRecord` `ON_LEAVE` conversion/reversal without scanning date ranges, and distinguishing counted working days from excluded weekends/holidays.
   - `onDelete: Restrict` on `employeeId`, `Cascade` or `Restrict` on `leaveRequestId` (`Restrict` everywhere per `docs/DATABASE.md` — requests are never hard-deleted).
4. **Raw-SQL `CHECK` Constraints on `LeaveBalance`:**
   - `entitled >= 0`, `carriedForward >= 0`, `accrued >= 0`, `used >= 0`, `pending >= 0`, `expired >= 0`, and `(entitled + carriedForward + accrued - used - pending - expired) >= 0`.

### Mermaid ERD Fragment (Additions & Core Relations)

```mermaid
erDiagram
    Employee ||--o{ LeaveBalance : "holds"
    Employee ||--o{ LeaveLedgerEntry : "records"
    Employee ||--o{ LeaveRequest : "applies"
    Employee ||--o{ LeaveRequestDay : "has leave days"
    LeaveRequest ||--o{ LeaveRequestDay : "expands into"
```

---

## 3. Policy & Configuration (`LeavePolicyConfig`)

- All quotas, accrual rates, caps, and thresholds are read from `LeavePolicyConfig` for the target `leaveYear` (never hardcoded).
- **Default Policy Seed Values (`LeavePolicyConfig`):**
  - `sickAnnualQuota`: `10.0` days/year (pro-rated on hire/reactivation, not carried forward, resets to `0` at year-end).
  - `casualAnnualQuota`: `7.0` days/year (pro-rated on hire/reactivation, not carried forward, resets to `0` at year-end).
  - `earnedMonthlyAccrual`: `1.0` day/completed calendar month **after confirmation** (`employmentType === PERMANENT` and `confirmationDate` reached).
  - `earnedMaxCarryForward`: `40.0` days cap at year-end rollover.
  - `sickProofThresholdDays`: `3` days (consecutive/request days > `3` flags medical note/proof requirement — see Known Gaps for file upload).
  - `maxBackdatedDays`: `30` days.
  - `minNoticeDays`: `0` days.
  - `sandwichRuleEnabled`: `false` (configurable per Open Question #2).
- **LWP (`LeaveType.LWP`):** Unpaid leave has no annual quota cap; requests are tracked in `LeaveRequest` and recorded in `LeaveLedgerEntry` (`LWP_RECORDED`) on final approval.
- **HR Policy Editing (`leave:policy_write`):** HR Admin / Super Admin can update `LeavePolicyConfig` for a leave year; writes `LEAVE_POLICY_UPDATED` with before/after JSON to `AuditLog`.

---

## 4. Balances, Append-Only Ledger & Lazy Accrual

### 4.1 Ledger Entry Types & Balance Effects

Every `LeaveBalance` mutation executes inside `prisma.$transaction` alongside a `LeaveLedgerEntry`. Idempotency is enforced by `@@unique([referenceType, referenceId, entryType, leaveType, leaveYear])`.

| `LedgerEntryType` | Effect on `LeaveBalance` | `referenceType` / `referenceId` |
| :--- | :--- | :--- |
| `INITIAL_GRANT` | `+entitled` | `"POLICY_YEAR"` / `<employeeId>:<year>` |
| `PRO_RATA_GRANT` | `+entitled` (on hire/rehire) | `"TENURE_HIRE"` / `<employmentHistoryId>` |
| `MONTHLY_ACCRUAL` | `+accrued` (EL `+1.0`/month) | `"MONTHLY_ACCRUAL"` / `<employeeId>:<YYYY-MM>` |
| `LEAVE_RESERVE` | `+pending` (on submit) | `"LEAVE_REQUEST"` / `<leaveRequestId>` |
| `LEAVE_RELEASE` | `-pending` (on reject / cancel pending) | `"LEAVE_REQUEST"` / `<leaveRequestId>` |
| `LEAVE_DEDUCTION` | `-pending`, `+used` (on final approval) | `"LEAVE_REQUEST"` / `<leaveRequestId>` |
| `LEAVE_RESTORE` | `-used` (on cancel after approval) | `"LEAVE_REQUEST"` / `<leaveRequestId>` |
| `YEAR_END_CARRY_FORWARD` | `+carriedForward` (new year EL, capped at `40`) | `"YEAR_END_JOB"` / `<employeeId>:<newYear>` |
| `YEAR_END_RESET` | `+expired` (clears unused `SL`/`CL` and excess `EL > 40`) | `"YEAR_END_JOB"` / `<employeeId>:<oldYear>` |
| `MANUAL_ADJUSTMENT` | `+entitled` (signed delta, HR reason ≥ 10 chars) | `"MANUAL_ADJUSTMENT"` / `<cuid>` |
| `LWP_RECORDED` | No `LeaveBalance` quota change (tracks unpaid days) | `"LEAVE_REQUEST"` / `<leaveRequestId>` |

**Available Balance Formula:**  
`available = entitled + carriedForward + accrued - used - pending - expired`

### 4.2 Reconciliation (`reconcileLeaveBalances`)
- Recomputes expected `entitled`, `carriedForward`, `accrued`, `used`, `pending`, `expired` by aggregating `LeaveLedgerEntry` rows per `(employeeId, leaveYear, leaveType)` and reports any drift against `LeaveBalance`.

### 4.3 Lazy, Idempotent Earned Leave Accrual (No Cron)
- Triggered automatically whenever `getLeaveBalances` or `applyLeave` runs for an employee in `leaveYear`:
  - Checks `employee.status === ACTIVE`, `employee.employmentType === PERMANENT`, and `employee.confirmationDate !== null`.
  - Iterates over **completed** calendar months in `leaveYear` (months `< currentDhakaMonth`) where the employee had an active `EmploymentHistory` tenure covering the full/eligible month and `month >= confirmationMonth`.
  - Inserts `MONTHLY_ACCRUAL` (`+earnedMonthlyAccrual`) with idempotency key `("MONTHLY_ACCRUAL", "${employeeId}:${YYYY-MM}", MONTHLY_ACCRUAL, EARNED, leaveYear)`, catching up any missed months cleanly without duplicates.
  - On **Confirmation** (`employees/service.ts` hook): marks eligibility; lazy accrual credits completed eligible months on next read/apply.

### 4.4 On-Demand Year-End Carry-Forward & Expiry
- `runYearEndRollover(actor, { fromYear, toYear })` (idempotent via `"YEAR_END_JOB"` reference keys):
  - `SICK` and `CASUAL`: remaining unused balance expires (`YEAR_END_RESET`).
  - `EARNED`: remaining unused balance carries forward up to `LeavePolicyConfig.earnedMaxCarryForward` (`40.0`) into `toYear` (`YEAR_END_CARRY_FORWARD`); any excess above the cap expires (`YEAR_END_RESET`).

### 4.5 Hire & Rehire Hooks (`src/modules/employees/service.ts`)
- **On Hire / Reactivation:** Initializes current-year `LeaveBalance` rows (`SICK`, `CASUAL`, `EARNED`) and writes `PRO_RATA_GRANT` `LeaveLedgerEntry` rows for `SICK` and `CASUAL` (rounded to nearest `0.5` day based on remaining months in the year from `joiningDate`). Prior balances on rehire are **never restored**.

### 4.6 HR Manual Balance Adjustment (`leave:adjust_balance`)
- Requires `reason` ≥ 10 characters; **nobody can adjust their own balance** (`targetEmployeeId === actor.employeeId` → `ForbiddenError`).
- Rejects negative resulting `available` balance. Writes `MANUAL_ADJUSTMENT` ledger entry and `LEAVE_BALANCE_ADJUSTED` audit entry.

---

## 5. Applying for Leave (`leave:apply`)

- **Day Counting (`countLeaveDays`):**
  - Iterates calendar dates `[startDate, endDate]` in `Asia/Dhaka`.
  - Excludes `Shift.defaultOffDays` (`0–6`, Sunday = `0`) and active `PublicHoliday` dates (`isActive: true`).
  - **Half-Day (`FIRST_HALF` / `SECOND_HALF`):** Allowed only when `startDate === endDate` and that date is a working day (`totalDays = 0.5`).
  - **Sandwich Rule (Single Request Only):** If `LeavePolicyConfig.sandwichRuleEnabled` is `true` for the leave type, weekends/holidays falling strictly *between* the first and last working day within that single request are counted; leading/trailing off-days are always excluded. Never spans across separate requests.
  - Rejects if `totalDays <= 0`.
- **Validations:**
  - `employee.status === ACTIVE` and `startDate >= activeTenure.joiningDate` (`EmploymentHistory`).
  - **Single Leave Year Only:** `startDate.year === endDate.year` (rejects cross-year requests with `"Leave requests cannot span two calendar years. Please submit separate requests."`).
  - **No Overlap:** Rejects if any `PENDING_HR`, `PENDING_MANAGER`, or `APPROVED` `LeaveRequest` overlaps `[startDate, endDate]`.
  - **Backdated & Notice Rules:** Rejects `startDate < todayDhaka - maxBackdatedDays` (and enforces `minNoticeDays` if > 0).
  - **Sufficient Balance (except `LWP`):** Verifies `available >= totalDays` (after running lazy EL accrual).
  - **Sick Leave > `sickProofThresholdDays`:** Requires `medicalNoteConfirmed` / `attachmentUrl` note (file upload deferred; see Known Gaps).
- **Concurrency-Safe Reservation:**
  - Inside `prisma.$transaction`: runs conditional `updateMany` on `LeaveBalance` checking `(entitled + carriedForward + accrued - used - pending - expired) >= totalDays` (raw SQL / atomic conditional update) so two simultaneous requests cannot both overspend `available`. Creates `LeaveRequest`, `LeaveRequestDay` rows, `LEAVE_RESERVE` ledger entry, and `LEAVE_REQUEST_SUBMITTED` audit entry.

---

## 6. Approval Workflow & State Machine

### 6.1 State Machine Diagram

```mermaid
stateDiagram-v2
    [*] --> PENDING_HR : "Submit (Employee: reserve pending)"
    PENDING_HR --> PENDING_MANAGER : "HR Approve Stage 1"
    PENDING_HR --> REJECTED : "HR Reject (reason required, release pending)"
    PENDING_HR --> CANCELLED : "Employee / HR Cancel (release pending)"
    PENDING_MANAGER --> APPROVED : "Assigned Approver / Admin Approve (deduct + ON_LEAVE)"
    PENDING_MANAGER --> REJECTED : "Assigned Approver / Admin Reject (reason required, release pending)"
    PENDING_MANAGER --> CANCELLED : "Employee / HR Cancel (release pending)"
    APPROVED --> CANCELLED : "Employee (before startDate) / HR Cancel (restore + revert ON_LEAVE)"
```

### 6.2 Approver Resolution (`assignedApproverId`)
- Resolved at submission:
  1. `employee.managerId` (if active)
  2. Else `employee.department.headEmployeeId` (if active and not the requester)
  3. Else first active `HR_ADMIN` / `SUPER_ADMIN` employee (excluding the requester)
- **Self-Approval Forbidden:** Nobody can approve their own request (`actor.employeeId === request.employeeId` → `ForbiddenError`).
- **HR Reassign:** `HR_ADMIN` / `SUPER_ADMIN` can reassign `assignedApproverId` on pending requests (must be an active `MANAGER`/`HR_ADMIN`/`SUPER_ADMIN` and not the requester).
- **Employee / Approver Deactivation Hooks (`employees/service.ts`):**
  - Deactivating an employee cancels their `PENDING_HR` / `PENDING_MANAGER` requests (releasing `pending` balance) and clears `recalculationRequired` / flags pending requests where they are `assignedApproverId` for HR reassignment.
  - Changing an employee's `managerId` leaves existing `LeaveRequest.assignedApproverId` untouched; HR can reassign manually.

### 6.3 Concurrency & Notifications
- **Concurrency:** Stage transitions use conditional `updateMany({ where: { id, status: expectedStatus } })` + idempotent `LeaveLedgerEntry` keys so double-clicks or racing approvers never double-deduct.
- **Email Notifications (`EmailSender`):** Sends non-sensitive notifications (no leave `reason` or medical notes in email body) on submit (to HR), Stage 1 approval (to `assignedApproverId`), final approval/rejection (to employee), and cancellation (to approver/HR).

---

## 7. Attendance Integration (`src/modules/attendance/service.ts`)

1. **On Final Approval (`APPROVED`):**
   - Atomically inside the approval transaction, for each `LeaveRequestDay`:
     - **Full-day (`1.0`):** Converts any existing un-punched, non-overridden `AttendanceRecord` (`checkInAt === null && isOverridden === false`) to `ON_LEAVE`, or creates an `ON_LEAVE` row if none exists. Punched (`checkInAt !== null`) and overridden (`isOverridden === true`) rows are **never touched**.
     - **Half-day (`0.5`):** Marks `ON_LEAVE` only if no punch exists; if the employee works the other half of the day, check-in/check-out records their worked minutes and `recompute` preserves punched rows.
2. **On Cancellation After Approval (`APPROVED` → `CANCELLED`):**
   - Atomically reverses un-punched, non-overridden `ON_LEAVE` rows for those dates back to `HOLIDAY` / `WEEKEND` / `ABSENT` (for past finalized dates; removes future un-punched placeholder rows if `date >= todayDhaka` or recomputes past dates).
3. **`attendance/service.ts` Hook Replacements:**
   - `checkIn`: checks approved `LeaveRequestDay` -> sets `ON_LEAVE` (or blocks full-day leave punch? — see Open Question #4).
   - `finalizeAttendanceDay`: checks approved `LeaveRequestDay` -> generates `ON_LEAVE` instead of `ABSENT`.
   - `recomputeSystemRowsForDate`: preserves `ON_LEAVE` when an approved `LeaveRequestDay` exists.

---

## 8. Views, Scope & Security Rules

- **Server-Side Scope (`src/modules/auth/scope.ts`):**
  - `own` (`EMPLOYEE`): `/leave` (My Leave: balances, apply form, own request history, cancel).
  - `team` (`MANAGER`): `/leave/approvals` (assigned pending queue), `/leave/team` (team calendar/list — dates & leave type/status only, **never** other employees' `reason` or medical details).
  - `all` (`HR_ADMIN`, `SUPER_ADMIN`): `/leave/company` (date range ≤ 92 days, department, type, status filters, mandatory pagination `startDate desc, id asc`), `/leave/policy` (policy config, balance adjustment, year-end rollover, reconciliation report, reassign approver).
- **Audit Redaction:** All state transitions and balance adjustments write `AuditLog` (`LEAVE_REQUEST_*`, `LEAVE_BALANCE_*`, `LEAVE_POLICY_UPDATED`), logging `{ reasonChanged: true, reasonLength }` instead of raw leave `reason` text.

---

## 9. Existing Files & Functions to Modify

1. `prisma/schema.prisma` + new migration: add `LEAVE_RESERVE` / `LEAVE_RELEASE`, `LeavePolicyConfig` fields, `LeaveRequestDay`, and raw-SQL `CHECK` constraints on `LeaveBalance`.
2. `src/modules/auth/permissions.ts` & `permissions.test.ts`: add `leave:cancel_any`, `leave:adjust_balance`.
3. `src/modules/auth/scope.ts` & `scope.test.ts`: update `canApproveLeaveRequest` for `HR_ADMIN` fallback `assignedApproverId`; add `stripLeaveReasonForViewer` helper.
4. `src/lib/email.ts`: add `sendLeaveNotificationEmail` to `EmailSender` & `ConsoleEmailSender`.
5. `src/modules/employees/service.ts`: wire the 4 `// TODO(leave)` hooks in `createEmployee`, `confirmEmployee`, `deactivateEmployee`, `reactivateEmployee`.
6. `src/modules/attendance/service.ts`: wire the 3 `// TODO(leave)` hooks in `checkIn`, `finalizeSingleDayTx`, `recomputeSystemRowsForDate`.
7. `src/app/(protected)/layout.tsx`: add Leave sidebar links (`Leave`, `Leave Approvals`, `Team Leave`, `Company Leave`, `Leave Policy`).

---

## 10. Chunked Implementation Plan (Approvable Sequentially)

- **Chunk A1 — Migration, Permissions, Scope & Pure Logic + Unit Tests:**
  - New Prisma migration (`LeaveRequestDay`, `LEAVE_RESERVE`/`LEAVE_RELEASE`, `CHECK` constraints), `permissions.ts`, `scope.ts`, `src/modules/leave/{time,counting,accrual,state-machine,schemas}.ts`, and unit tests (`counting.test.ts`, `accrual.test.ts`, `state-machine.test.ts`, `schemas.test.ts`).
- **Chunk A2 — Policy, Balances, Ledger, Reconciliation & Lazy Accrual Services + Integration Tests:**
  - `LeavePolicyConfig` CRUD, `LeaveBalance` + `LeaveLedgerEntry` transactional helpers, `reconcileLeaveBalances`, lazy EL accrual, year-end rollover, HR manual adjustment, and Neon integration tests.
- **Chunk A3 — Apply & Reserve Flow + Employee Lifecycle Hooks + Integration Tests:**
  - `applyLeave` (validation, day counting, conditional balance reservation, `LeaveRequestDay`, email notification), plus wiring `employees/service.ts` hire/confirm/deactivate/rehire hooks and Neon integration tests (including concurrency & forced-failure rollback).
- **Chunk A4 — Approval, Reject, Cancel, Reassign & Attendance Integration + Integration Tests:**
  - Stage 1 HR approve/reject, Stage 2 Manager/Approver approve/reject, cancel (before/after approval), HR reassign, wiring `attendance/service.ts` `ON_LEAVE` hooks, and Neon integration tests.
- **Chunk A5 — Scoped Reads, Reports & Server Actions RBAC + Integration Tests:**
  - `getMyLeave`, `getApprovalQueue`, `getTeamLeave`, `getCompanyLeave` (92-day cap, pagination), `actions.ts` (`requirePermission` + Zod), and integration/unit tests (scope isolation, reason stripping, 403 for all unauthorized roles).
- **Chunk B1 — Employee Screens (`/leave`) + Playwright E2E:**
  - My Leave page (balances, apply form, request list, cancel) + E2E (apply, cancel, self-approval blocked).
- **Chunk B2 — Approver, Team & HR Screens (`/leave/approvals`, `/leave/team`, `/leave/company`, `/leave/policy`) + Playwright E2E:**
  - Approver queue, team calendar, company overview, HR policy/adjustment/reconciliation UI + E2E (2-stage approve → balance & `ON_LEAVE` attendance update, reject path, non-assigned manager blocked).

---

## 11. Open Questions (With Recommended Defaults)

1. **Stage 2 Approval Fallback (`assignedApproverId`):** When an employee has neither a direct `managerId` nor a `department.headEmployeeId`, should `assignedApproverId` resolve to an `HR_ADMIN` (allowing that `HR_ADMIN` to also perform Stage 2, or auto-completing at Stage 1)?
   - **Recommended default:** Resolve `assignedApproverId` to an active `HR_ADMIN`/`SUPER_ADMIN` (excluding the requester) and allow that assigned admin (or `SUPER_ADMIN`) to approve Stage 2.
2. **Sandwich Rule Scope:** Should `sandwichRuleEnabled` default to `false` (exclude all weekends/holidays inside a request) or `true` for `EARNED` leave only?
   - **Recommended default:** `false` by default in `LeavePolicyConfig` (configurable to `true` by HR for `EARNED` leave).
3. **Employee Cancel After Approval:** May an employee cancel an `APPROVED` request only strictly before `startDate` (`todayDhaka < startDate`), while `HR_ADMIN`/`SUPER_ADMIN` (`leave:cancel_any`) can cancel on or after `startDate`?
   - **Recommended default:** Yes — employees can self-cancel `APPROVED` requests only when `todayDhaka < startDate`; HR can cancel any non-cancelled request.
4. **Check-In on an `APPROVED` Full-Day `ON_LEAVE` Date:** If an employee has an approved full-day leave for today, should `checkIn` be blocked (`"You have approved leave for today"`) or allowed?
   - **Recommended default:** Block `checkIn` on an approved full-day leave date (and allow HR to cancel the leave if the employee worked instead).
5. **Backdated Leave Limit:** Is `maxBackdatedDays = 30` for employees (with HR override/bypass via `leave:policy_write` or `apply`?) acceptable?
   - **Recommended default:** `30` days default in `LeavePolicyConfig`.

---

## 12. Known Gaps (Deferred Post-Wave 1)

1. **Compensatory Leave (`CompOffRequest`) & Late CL/LWP Penalties:** Deferred to Wave 2.
2. **Attachment File Upload for Medical Proof:** Wave 1 captures a text/URL note when sick leave exceeds `sickProofThresholdDays`; binary file storage (S3/R2) is deferred.
3. **Approver Out-of-Office Delegation:** Temporary delegation rules while a manager is on leave are deferred; HR uses manual reassign in Wave 1.
4. **In-App Notification Inbox:** Notifications use `EmailSender` (`ConsoleEmailSender` in dev) rather than a persistent bell/inbox UI.
5. **Automated Stale-Request Escalation:** HR can view pending requests in `/leave/approvals` and `/leave/company`, but automated SLA escalation emails/reminders are deferred.
6. **Payroll Export / Lock Integration:** Leave balances and LWP ledger entries are recorded, while payroll period locking remains a `TODO(payroll)` hook.
