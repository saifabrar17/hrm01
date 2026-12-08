# Employees, Departments & Designations Design: HRM Web Application

**Modules:** `src/modules/departments/`, `src/modules/employees/`  
**Database Backing:** `Department`, `Designation`, `Employee`, `EmploymentHistory`, `User`, `Session`, `Shift`, `AuditLog` (Prisma 7 + Neon PostgreSQL)  
**Authorization:** Enforced in server-side services & Server Actions via `requireUser()`, `requirePermission()`, and `src/modules/auth/scope.ts`.

---

## 1. Departments & Designations (`src/modules/departments/`)

### 1.1 Operations

- **List:** Returns departments (with `headEmployee` summary and active employee count) and designations (with optional `grade` and active employee count), filterable by `includeArchived`.
- **Create / Edit:**
  - Normalizes `name` → `nameNormalized` (`trim().toLowerCase()`) for `Department` and `title` → `titleNormalized` for `Designation` to guarantee case-insensitive uniqueness.
  - `Department.code` is normalized to uppercase trimmed string and checked for uniqueness.
  - Assigning or changing `Department.headEmployeeId` validates that the employee is `ACTIVE` and enforces the **Manager Role Invariant** (Section 4.3).
- **Archive / Unarchive (`isActive`):**
  - Archiving (`isActive: false`) is **blocked** if any `ACTIVE` employee is currently assigned to that department or designation.
- **Audit Logging:** Writes `DEPARTMENT_CREATED`, `DEPARTMENT_UPDATED`, `DEPARTMENT_ARCHIVED`, `DESIGNATION_CREATED`, `DESIGNATION_UPDATED`, `DESIGNATION_ARCHIVED` to `AuditLog`.

---

## 2. Employee Directory & List (`employees:read`)

- **Query Capabilities:**
  - `search`: case-insensitive `contains` across `firstName`, `lastName`, `employeeCode`, and `workEmail`.
  - `filters`: `departmentId`, `status` (`ACTIVE | INACTIVE`), `employmentType` (`PROBATION | PERMANENT`), `managerId`.
  - `sort`: `employeeCode`, `name`, `currentJoiningDate`, `status`, `department` (`asc` | `desc`), always appending **`id: "asc"` as a final tie-breaker sort** for deterministic pagination.
  - `pagination`: `page` (default `1`), `pageSize` (default `20`, max `100`), returning `{ items, total, page, pageSize, totalPages }`.
- **Scope-Aware Visibility & Projection (Server-Side):**
  - **`all` (`SUPER_ADMIN`, `HR_ADMIN`):** Sees all employees (including `INACTIVE` when filtered), full work fields, and sensitive fields when authorized.
  - **`team` (`MANAGER`):** Sees **only `ACTIVE` employees** (cannot filter to `INACTIVE`). Sees `DIRECTORY_EMPLOYEE_SELECT` for colleagues, plus work profile fields (`employmentType`, `currentJoiningDate`, `manager`, `defaultShift`) for direct reports and employees in `headedDepartmentIds`. **Never** receives sensitive PII or salary for other employees.
  - **`directory` (`EMPLOYEE`, or `MANAGER` outside team):** Sees **only `ACTIVE` employees** (cannot filter to `INACTIVE`). Strictly projected via `DIRECTORY_EMPLOYEE_SELECT` (`id`, `employeeCode`, `firstName`, `lastName`, `workEmail`, `status`, `department`, `designation`).

---

## 3. Employee Profile Page (`/employees/[id]`)

- **Work Profile:** Accessible to any authenticated user with `employees:read`.
  - For `all`, `team`, or `own`: shows full work details (code, department, designation, manager, default shift, joining date, confirmation date, employment type, status).
  - For `directory` (non-team colleague): shows only `DIRECTORY_EMPLOYEE_SELECT` fields (and `INACTIVE` profiles are hidden from non-admin roles).
- **Sensitive Fields & Tenure History:**
  - `baseSalary`, `currency`, `nid`, `personalPhone`, `personalEmail`, `homeAddress`, `emergencyContactName`, `emergencyContactPhone`, and `EmploymentHistory` rows are returned **only** when `canViewSensitiveEmployeeFields(actor, target.id)` is `true` (`SUPER_ADMIN`, `HR_ADMIN`, or `actor.employeeId === target.id`).
  - Stripped on the server in `employees/service.ts` before returning to Server Components or Client Components — never sent over the wire to unauthorized roles.
  - **NID Masking in UI:** Displayed masked to the last 4 digits (e.g., `••••••1234`) with a reveal toggle control (only rendered when authorized).
  - **Sensitive View Audit:** When an admin (`HR_ADMIN` or `SUPER_ADMIN`) views another employee's sensitive profile section (`actor.employeeId !== target.id`), logs one `EMPLOYEE_SENSITIVE_VIEWED` entry per page view to `AuditLog`.
- **Resend Setup / Reset Link:** Action on the employee profile (requires `users:reset_password` and `canManageTargetRole` for `HR_ADMIN` → `EMPLOYEE`/`MANAGER`) that generates a fresh reset token, sends it via `EmailSender`, and logs `AUTH_PASSWORD_RESET_REQUESTED`.

---

## 4. Create, Edit, Confirm & Manager Rules

### 4.1 Create Employee (`employees:write`)

Executed inside a `prisma.$transaction` (with retry wrapper on `P2002` for auto-generated `employeeCode`):

1. **Auto-Generated `employeeCode`:**
   - Format: **`EMP-NNNN`** (4-digit zero-padded sequence, e.g., `EMP-0041`, continuing from `prisma/seed.ts`). Retries up to a few attempts inside the create action if a concurrent insert hits a `P2002` unique-constraint violation on `employeeCode`.
2. **Normalized `workEmail` & Unique Error Handling:**
   - Stored trimmed and **lowercased** (`Employee.workEmail` is the source of truth).
   - Catches `P2002` unique-constraint violations on `workEmail` / `User.emailNormalized` and returns a friendly field error (`"This work email is already in use."`).
3. **Create `Employee` + Initial `EmploymentHistory`:**
   - Creates `Employee` with `status: ACTIVE`, `baseSalary` as `Decimal(12, 2)`, and appends the initial `EmploymentHistory` row (`joiningDate`, `confirmationDate`, `employmentTypeAtStart`, `departmentSnapshot`, `designationSnapshot`).
4. **Optional `User` Login Creation (`createLogin: true`):**
   - Checks `canManageTargetRole(actor.role, targetRole)` (`HR_ADMIN` can only grant `EMPLOYEE` or `MANAGER`; only `SUPER_ADMIN` can grant `HR_ADMIN` or `SUPER_ADMIN`).
   - Creates `User` with a random 32-byte unguessable `passwordHash` (never displayed or logged), generates a 24-hour password-setup token (`passwordResetTokenHash` = SHA-256 hash), and sends a one-time **"Set your password"** link (`/reset-password?token=...`) via `EmailSender` (console in dev, never logged in prod).
5. **Audit:** Writes `EMPLOYEE_CREATED` (and `USER_CREATED` if login created) to `AuditLog`.

### 4.2 Edit Employee (`employees:write`)

- **Optimistic Concurrency:**
  - The edit form submits `updatedAt`. The update checks `where: { id, updatedAt }` (or compares inside a transaction) and rejects stale edits with a clear message (`"This record was updated by another user. Please reload and try again."`).
- **Conflict-of-Interest & Field-Level Rules:**
  - **Self-edit restriction:** Nobody can edit their own `baseSalary` or `role`.
  - **Admin tier restriction:** `HR_ADMIN` cannot edit `baseSalary` or `role` for employees whose `User.role` is `HR_ADMIN` or `SUPER_ADMIN`. Only `SUPER_ADMIN` can edit salary/role for `HR_ADMIN` or `SUPER_ADMIN` employees (and never for themselves).
  - Updating `Employee.workEmail` syncs `User.email` and `User.emailNormalized` in the same transaction, catching `P2002` with a friendly field error.
- **Audit Entries & Redaction:**
  - Writes `EMPLOYEE_UPDATED` with before/after JSON for non-sensitive work fields.
  - For sensitive PII (`nid`, `personalPhone`, `personalEmail`, `homeAddress`, `emergencyContactName`, `emergencyContactPhone`), `AuditLog` records **only `{ changed: true }`** — never raw PII values.
  - Exact before/after values are kept only for `baseSalary`/`currency` in `EMPLOYEE_SALARY_UPDATED`, and `EMPLOYEE_SALARY_UPDATED` entries are visible only to roles holding `employees:read_sensitive`.

### 4.3 Confirm Employee (`employees:write`)

- Dedicated **"Confirm employee"** action (for `PROBATION` → `PERMANENT`):
  - Sets `Employee.employmentType = PERMANENT` and `Employee.confirmationDate = date`.
  - Updates the open `EmploymentHistory` row's `confirmationDate`.
  - Writes `EMPLOYEE_CONFIRMED` to `AuditLog`.
  - Serves as the documented Leave module hook for Earned Leave accrual eligibility.

### 4.4 Manager & Department Head Rules

- **No Self-Management:** `managerId` cannot equal `employee.id`.
- **Cycle Prevention:** Before setting `employee.managerId = newManagerId`, walks up the ancestor chain (`managerId -> manager.managerId -> ...`) using a visited `Set<string>` and rejects if `employee.id` is encountered.
- **Role Invariant (`MANAGER` Required):**
  - Anyone assigned as `Employee.managerId` or `Department.headEmployeeId` must be `ACTIVE` and have a `User` login with role `MANAGER`, `HR_ADMIN`, or `SUPER_ADMIN` (never `EMPLOYEE`).
  - If the target employee has **no `User` login**, the error message explicitly tells HR: _"This employee does not have a user login. Please create a login account for them first."_
  - If the target employee has a `User` with role `EMPLOYEE` and the actor is authorized (`canManageTargetRole(actor.role, Role.MANAGER)`), the transaction promotes `User.role` to `MANAGER` and logs `USER_ROLE_UPDATED`. (Managers are not auto-demoted when subordinates are reassigned.)
- **Circular Relation Handling:** `Department.headEmployeeId` is nullable and updated separately or within a transaction after `Employee` exists, using `"DepartmentHead"` / `"DepartmentEmployees"` named relations.

---

## 5. Deactivate & Reactivate (Rehire)

### 5.1 Deactivate (`employees:write`)

- **Pre-checks (Blocked Until Reassigned):**
  - Blocked if `employee` is currently `Department.headEmployeeId` for any `isActive: true` department.
  - Blocked if `employee` has any `ACTIVE` subordinates (`managerId === employee.id`).
- **Transaction:**
  1. Sets `Employee.status = INACTIVE` and `Employee.inactiveAt = now`.
  2. Closes the open `EmploymentHistory` row (`exitDate`, `exitReason`).
  3. If linked to `User`: sets `User.isActive = false`, clears `passwordResetTokenHash = null` and `passwordResetExpiresAt = null`, and revokes all active `Session` rows (`revokedAt = now`).
  4. Writes `AuditLog` (`EMPLOYEE_DEACTIVATED`).

### 5.2 Reactivate / Rehire (`employees:write`)

- **Pre-check:** Requires `Employee.status === INACTIVE`.
- **Transaction:**
  1. Sets `Employee.status = ACTIVE`, `inactiveAt = null`, and updates `currentJoiningDate`, `employmentType`, `departmentId`, `designationId`, `managerId`, `defaultShiftId`, `confirmationDate`.
  2. Appends a **new** `EmploymentHistory` row (preserving all prior tenures).
  3. If linked to `User`: sets `User.isActive = true`, replaces `User.passwordHash` with a fresh random unguessable hash, revokes all sessions (`revokedAt = now`), generates a fresh password-setup token (`passwordResetTokenHash` + `passwordResetExpiresAt`), and sends a new **"Set your password"** link via `EmailSender` (syncing `email` / `emailNormalized`).
  4. Writes `AuditLog` (`EMPLOYEE_REACTIVATED`).
  - Prior leave balances are **never restored**.

---

## 6. Hooks for Leave Module (Comments Only — No Leave Logic Yet)

`src/modules/employees/service.ts` will document exact `// TODO(leave): ...` hook points for:

- **On Hire / Reactivation:** Initialize current-year `LeaveBalance` rows and `PRO_RATA_GRANT` `LeaveLedgerEntry` rows (Sick `10`, Casual `7` pro-rated by joining date).
- **On Confirmation (`confirmEmployee`):** Mark eligibility for lazy monthly Earned Leave accrual (`+1.0`/month).
- **On Deactivation:** Cancel the employee's pending `LeaveRequest` rows (releasing `pending` balance) and flag pending `LeaveRequest` rows assigned to them (`assignedApproverId`) for HR reassignment.
- **On Manager Change:** Existing `LeaveRequest` rows keep their current `assignedApproverId`; HR can manually reassign them if needed.

---

## 7. Implementation Chunks (Approvable Sequentially)

- **Chunk A — Protected Navigation Shell + Departments & Designations:**
  - Protected layout (`src/app/(protected)/layout.tsx`) with sidebar navigation shell (Dashboard, Employees, Departments, Designations, plus future links)
  - `src/modules/departments/{schemas,service,actions}.ts` + `components/`
  - `/departments` and `/designations` admin pages (`shadcn/ui`)
  - Vitest unit & integration tests (normalized uniqueness, archive blocked when `ACTIVE` employees exist, `headEmployeeId` `MANAGER` role invariant & missing-login error, audit logs)
- **Chunk B — Employees Read, List & Profile:**
  - `src/modules/employees/{schemas,service}.ts` (read/list/profile queries with search, filters, sorting + `id` tie-breaker, pagination, server-side scope stripping, `ACTIVE`-only enforcement for `team`/`directory`, masked NID + `EMPLOYEE_SENSITIVE_VIEWED` audit)
  - `/employees` and `/employees/[id]` pages (`shadcn/ui`)
  - Vitest tests for scope stripping, `ACTIVE`-only non-admin filtering, pagination tie-breaker, and `EMPLOYEE_SENSITIVE_VIEWED`
- **Chunk C — Employees Create, Edit, Confirm, Manager Rules & Deactivate/Reactivate:**
  - `src/modules/employees/{service,actions}.ts` (create with `EMP-NNNN` `P2002` retry + `EmploymentHistory` + one-time password-setup link; edit with optimistic concurrency `updatedAt`, conflict-of-interest checks, `{ changed: true }` PII redaction, `EMPLOYEE_SALARY_UPDATED`; confirm employee action; resend setup/reset link action; cycle prevention & missing-login error; deactivate clearing reset tokens + sessions; reactivate replacing `passwordHash` + revoking sessions + new setup link; Leave module hook comments)
  - Vitest integration tests against `DATABASE_URL_TEST`
- **Chunk D — Create/Edit/Confirm/Deactivate UI Polish & Playwright E2E:**
  - `/employees/new`, `/employees/[id]/edit`, confirm/deactivate/reactivate/resend-link UI controls
  - Playwright E2E: create employee as HR → view sensitive fields (with masked NID reveal) as HR vs. directory-only fields as Employee

---

## 8. Known Gaps (Deferred)

1. **Self-Service PII Edits:** Employees cannot yet edit their own phone/address/emergency contact from their profile; all edits go through `HR_ADMIN` / `SUPER_ADMIN`.
2. **Field-Level Encryption at Rest for NID:** `nid` is stored as plain text in PostgreSQL for MVP and protected via RBAC/server-side stripping.
3. **Shift Management Page:** Shifts are managed via seed/DB until the Attendance module UI is built.
4. **Reassign Reports During Deactivation Convenience:** HR must currently reassign direct reports/department heads before deactivation rather than in a single combined modal.
5. **No Automatic Manager Demotion:** Removing all subordinates does not auto-demote a `MANAGER` back to `EMPLOYEE`.
6. **Career / Promotion History:** Beyond employment tenures (`EmploymentHistory`), designation/department/salary changes are tracked only in `AuditLog`.
7. **Bulk CSV Import / Export & Visual Org Chart:** Deferred post-MVP.
8. **Leave Module Hooks:** Hook points are documented; actual `LeaveBalance` / `LeaveRequest` mutations will be wired in the Leave module.
