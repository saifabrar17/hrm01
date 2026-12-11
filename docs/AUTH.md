# Auth & RBAC Design: HRM Web Application

**Module:** `src/modules/auth/` (with `src/proxy.ts` for optimistic route redirects)  
**Database Backing:** `User`, `Session`, `AuditLog` (Prisma 7 + Neon PostgreSQL)  
**Auth Strategy:** Custom opaque session tokens (no third-party auth library needed — directly matches our `Session` table, immediate offboarding revocation, and `Active`/`Inactive` employee lifecycle).

---

## 1. Password Rules & Hashing

- **Algorithm:** `bcryptjs` with **cost factor `12`** (matches `prisma/seed.ts` and requires zero native C++ addons on Windows/Turbopack).
- **Password Policy (Zod):**
  - **Minimum:** `10` characters.
  - **Maximum:** `72` UTF-8 bytes (enforced via `Buffer.byteLength(password, "utf8") <= 72` to respect bcrypt's 72-byte input limit).
  - **No forced composition rules** (no mandatory uppercase, digit, or symbol requirements).
- **Helper (`src/modules/auth/password.ts`):**
  - `hashPassword(plain: string): Promise<string>`
  - `verifyPassword(plain: string, hash: string): Promise<boolean>`
  - `DUMMY_BCRYPT_HASH`: precomputed cost-12 bcrypt hash used during login when no user matches, so `verifyPassword` always executes and equalizes timing.
- **Security:** Passwords are never logged, never returned in DTOs, and never included in `AuditLog`.

---

## 2. Session Management & Cookie Design

- **Token Generation:** `crypto.randomBytes(32).toString("base64url")` (256-bit cryptographically random opaque token).
- **Database Storage:** Only `sha256(token)` (hex) is stored in `Session.tokenHash` — raw tokens are never stored in PostgreSQL or logged.
- **Cookie Attributes (`hrm_session`):**
  - Set **once at login** with a fixed **absolute `maxAge` of 30 days** (`60 * 60 * 24 * 30` seconds).
  - `httpOnly: true`
  - `secure: process.env.NODE_ENV === "production"`
  - `sameSite: "lax"`
  - `path: "/"`
  - **Never set or mutate cookies inside `getCurrentUser()` or `validateSession()`** (Next.js Server Components cannot set cookies).
- **Session Lifetime & Sliding Idle Timeout (DB-only):**
  - **Idle Timeout:** `7 days` (`Session.expiresAt` initialized to `now + 7 days`).
  - **Absolute Lifetime:** `30 days` (`Session.createdAt + 30 days` — a session can never be extended past 30 days from creation).
  - **Throttled Sliding Refresh:** When `validateSession()` sees a valid session where `now - Session.createdAt < 30 days` and remaining idle time (`expiresAt - now`) is `< 3.5 days`, it updates **only** `Session.expiresAt = min(now + 7 days, createdAt + 30 days)` in PostgreSQL (writing at most once per `~3.5 days`).
- **Session Operations (`src/modules/auth/session.ts`):**
  - `createSession(userId, meta?)` — inserts `Session` with `tokenHash`, `expiresAt` (`+7d`), `ipAddress`, `userAgent`, and sets the `hrm_session` cookie (`maxAge: 30d`).
  - `validateSession(rawToken)` — looks up `Session` by `sha256(rawToken)` where `revokedAt IS NULL`, `expiresAt > now()`, `createdAt + 30d > now()`, `user.isActive === true`, and (if linked to an `Employee`) `employee.status === ACTIVE`. Performs DB-only sliding refresh if eligible.
  - `revokeSession(rawToken)` — sets `revokedAt = now()` and clears the cookie (called from Server Actions only).
  - `revokeAllUserSessions(userId, exceptSessionId?)` — sets `revokedAt = now()` on all active sessions for `userId` (used on offboarding, password change, and password reset).

---

## 3. Auth Flows & UI

1. **Login (`/login` + `loginAction`):**
   - Validates `{ email, password }` with Zod; normalizes email (`trim().toLowerCase()`).
   - Looks up `User` by `emailNormalized`. If not found, runs `verifyPassword(password, DUMMY_BCRYPT_HASH)` to equalize timing.
   - Verifies `user.isActive === true`, linked `employee?.status !== "INACTIVE"`, and `verifyPassword` succeeds.
   - **Generic Error:** Always returns `"Invalid email or password"` on any failure (wrong email, wrong password, or inactive account) — never reveals whether an email exists.
   - **Open-Redirect Protection:** Validates optional `next` redirect parameter to allow **only** relative same-origin paths (must start with `/` and not `//`, no scheme/host); invalid `next` values fall back to `/dashboard`.
   - Records `AuditLog` (`AUTH_LOGIN_SUCCESS` or `AUTH_LOGIN_FAILED`), updates `User.lastLoginAt`, creates `Session`, and redirects.
2. **Logout (`logoutAction`):**
   - Revokes current `Session`, clears cookie, records `AuditLog` (`AUTH_LOGOUT`), redirects to `/login`.
3. **Change My Password (`changePasswordAction`):**
   - Calls `requireUser()`.
   - Verifies `currentPassword`, validates `newPassword` (10 chars min, 72 bytes max), updates `User.passwordHash`, revokes all **other** active sessions for the user (`revokeAllUserSessions(user.id, currentSessionId)`), and records `AuditLog` (`AUTH_PASSWORD_CHANGED`).
4. **Password Reset (`/forgot-password`, `/reset-password` + Actions):**
   - **Request Reset:** Accepts email; if an active user exists, generates a 32-byte random token, stores `sha256(token)` in `User.passwordResetTokenHash` and `now() + 30 minutes` in `User.passwordResetExpiresAt`, and dispatches via `EmailSender` interface. Always returns a generic confirmation message regardless of whether the email exists. Records `AUTH_PASSWORD_RESET_REQUESTED` when a user matches.
   - **Email Abstraction (`src/lib/email.ts`):**
     - `EmailSender` interface (`sendPasswordResetEmail({ to, resetUrl })`).
     - `ConsoleEmailSender` (dev/test): prints reset link to server console **only when `NODE_ENV !== "production"`**; in production without a configured provider, logs a warning without printing the token or URL.
   - **Complete Reset:** Validates token (`sha256(token)` matches `passwordResetTokenHash` and `passwordResetExpiresAt > now()`), updates `passwordHash`, clears reset token fields (preventing token reuse), revokes **all** sessions for the user, and records `AuditLog` (`AUTH_PASSWORD_RESET_COMPLETED`).

---

## 4. Data Access Layer (`src/modules/auth/dal.ts`)

All authorization is enforced on the server in the Data Access Layer (DAL) — never solely in `proxy.ts` or client components:

- **`AuthUser` DTO:**
  ```ts
  type AuthUser = {
    id: string;
    email: string;
    role: Role;
    employeeId: string | null;
    departmentId: string | null;
    managerId: string | null;
    headedDepartmentIds: string[];
  };
  ```
- `getCurrentUser()` — Wrapped in React `cache()` (memoized per request). Reads `hrm_session` cookie, validates via `validateSession`, and returns `AuthUser | null`. Never sets cookies and never returns `passwordHash` or token hashes.
- `requireUser()` — Calls `getCurrentUser()`; redirects to `/login` (in Server Components) or throws `UnauthorizedError` (in Server Actions / services) if `null`.
- `requirePermission(permission)` — Calls `requireUser()`, checks `hasPermission(user.role, permission)` from `permissions.ts`, and throws `ForbiddenError` (`403`) if denied.
- **Scope / Ownership Helpers (`src/modules/auth/scope.ts`):**
  - `getAccessScope(user, resource)` returns `"all" | "team" | "directory" | "own" | "none"`.
  - **Directory-Safe Field List (`"directory"` scope):**
    `id`, `employeeCode`, `firstName`, `lastName`, `workEmail`, `status`, `department` (`id`, `name`), `designation` (`id`, `title`, `grade`).
  - `canAccessEmployeeRecord(actor, targetEmployee)`:
    - `"all"` (`SUPER_ADMIN`, `HR_ADMIN`): full access (including sensitive PII & compensation).
    - `"team"` (`MANAGER`): read work profile / attendance / leave for direct reports (`targetEmployee.managerId === actor.employeeId`) or headed department (`targetEmployee.departmentId` in `actor.headedDepartmentIds`), **without** sensitive PII or salary.
    - `"own"` (`EMPLOYEE`, or any role viewing self): full read of own profile including own PII & salary.
  - `stripSensitiveEmployeeFields(actor, employee)` — strips `baseSalary`, `currency`, `nid`, `personalPhone`, `personalEmail`, `homeAddress`, `emergencyContactName`, `emergencyContactPhone` unless `actor.role` is `SUPER_ADMIN` or `HR_ADMIN` or `actor.employeeId === employee.id`.
  - **Employees Module Invariant:** Whenever an employee is assigned as a direct manager (`Employee.managerId`) or department head (`Department.headEmployeeId`), the Employees/Departments module must require (or promote) their `User.role` to at least `MANAGER`.

---

## 5. Central Permission Map (`src/modules/auth/permissions.ts`)

All role-to-permission mappings live in `src/modules/auth/permissions.ts` (no scattered `if (role === ...)` checks in pages or actions). `SUPER_ADMIN` holds **every** permission.

| Permission                  | Rule / Constraint                                                                                      | `SUPER_ADMIN` |  `HR_ADMIN`   |      `MANAGER`       |     `EMPLOYEE`      |
| :-------------------------- | :----------------------------------------------------------------------------------------------------- | :-----------: | :-----------: | :------------------: | :-----------------: |
| `users:read`                | View user accounts & roles                                                                             |      Yes      |      Yes      |          -           |          -          |
| `users:manage`              | Grant any role (incl. `HR_ADMIN`, `SUPER_ADMIN`)                                                       |      Yes      |       -       |          -           |          -          |
| `users:create_for_employee` | Create user for employee (target role `EMPLOYEE` / `MANAGER` only)                                     |      Yes      | Yes (limited) |          -           |          -          |
| `users:deactivate`          | Deactivate user (target role `EMPLOYEE` / `MANAGER` only)                                              |      Yes      | Yes (limited) |          -           |          -          |
| `users:reset_password`      | Admin password reset (target role `EMPLOYEE` / `MANAGER` only)                                         |      Yes      | Yes (limited) |          -           |          -          |
| `settings:manage_global`    | Global system & security settings                                                                      |      Yes      |       -       |          -           |          -          |
| `settings:manage_hr_policy` | Leave quotas, grace minutes, shifts                                                                    |      Yes      |      Yes      |          -           |          -          |
| `audit:read_all`            | Full system & security audit logs                                                                      |      Yes      |       -       |          -           |          -          |
| `audit:read_hr`             | HR, attendance & leave audit logs                                                                      |      Yes      |      Yes      |          -           |          -          |
| `departments:read`          | Dept & designation list                                                                                |      Yes      |      Yes      |         Yes          |         Yes         |
| `departments:write`         | Create/update/archive depts & designations                                                             |      Yes      |      Yes      |          -           |          -          |
| `employees:read`            | Scope: `all` / `team` / `directory`                                                                    |     `all`     |     `all`     | `team` + `directory` | `directory` + `own` |
| `employees:read_sensitive`  | PII & `baseSalary`                                                                                     |     `all`     |     `all`     |        `own`         |        `own`        |
| `employees:write`           | Create/update/activate/deactivate employees                                                            |      Yes      |      Yes      |          -           |          -          |
| `attendance:checkin`        | Web check-in / check-out                                                                               |     `own`     |     `own`     |        `own`         |        `own`        |
| `attendance:read`           | Attendance logs & reports                                                                              |     `all`     |     `all`     |        `team`        |        `own`        |
| `attendance:override`       | Manual HR attendance override                                                                          |      Yes      |      Yes      |          -           |          -          |
| `leave:apply`               | Submit/cancel own leave                                                                                |     `own`     |     `own`     |        `own`         |        `own`        |
| `leave:read`                | My Leave requests and balances. Approval queues use their own permissions.                             |     `own`     |     `own`     |        `own`         |        `own`        |
| `leave:approve_hr`          | Stage 1 approval (or `SUPER_ADMIN` override); **never own request**                                    |      Yes      |      Yes      |          -           |          -          |
| `leave:approve_manager`     | Stage 2 approval: **actor is `assignedApproverId`** (or `SUPER_ADMIN` override); **never own request** |      Yes      |       -       |      `assigned`      |          -          |
| `leave:policy_write`        | Year-end leave rollover and reconciliation                                                             |      Yes      |      Yes      |          -           |          -          |

---

## 6. Optimistic Route Protection (`src/proxy.ts`)

Per Next.js 16 (`node_modules/next/dist/docs/app/getting-started/proxy.md`), Next.js uses **`src/proxy.ts`** (exporting `proxy(request: NextRequest)`) instead of `middleware.ts`:

- **Purpose:** Optimistic UX redirect only — checks if the `hrm_session` cookie is present on protected routes (`/dashboard`, `/employees`, `/departments`, `/attendance`, `/leave`, `/settings`). If missing, redirects to `/login?next=...` (with safe relative `next` encoding).
- **Public routes:** `/login`, `/forgot-password`, `/reset-password`, static assets (`_next`, `favicon.ico`).
- **Security Boundary:** `proxy.ts` does **not** query the database or enforce role permissions; real session validation and RBAC always run in `getCurrentUser()`, `requireUser()`, and `requirePermission()`.

---

## 7. Audit Logging

Every security-relevant auth event writes to `AuditLog` using `AUTH_*` action names (non-secret metadata only — never passwords, raw tokens, or reset links):

- `AUTH_LOGIN_SUCCESS` (`entityId: user.id`)
- `AUTH_LOGIN_FAILED`:
  - If user exists: `entityId: user.id`, `afterJson: { reasonCode }`.
  - If no matching user: `entityId: "unknown"`, `afterJson: { emailTruncated, reasonCode }` (truncated email, max 64 chars, never password).
- `AUTH_LOGOUT` (`entityId: user.id`)
- `AUTH_PASSWORD_CHANGED` (`entityId: user.id`)
- `AUTH_PASSWORD_RESET_REQUESTED` (`entityId: user.id`)
- `AUTH_PASSWORD_RESET_COMPLETED` (`entityId: user.id`)

---

## 8. Testing Strategy

- **Database Isolation:** Integration tests run against a **separate Neon test branch** configured via `DATABASE_URL_TEST` in `.env.test` (gitignored via `.env*`), **never** the development database.
- **Vitest (Unit / Integration):**
  - `password.test.ts`: hashing & verification (`bcryptjs`, 10-char min, 72-byte max, no forced composition).
  - `session.test.ts`: valid session, expired idle timeout (`>7d`), expired absolute lifetime (`>30d`), revoked session, `isActive: false` user, `INACTIVE` employee, DB-only throttled sliding refresh (`<3.5d` remaining).
  - `permissions.test.ts`: role-to-permission matrix assertions for all 4 roles (including `SUPER_ADMIN` having every permission and `HR_ADMIN` role-target limits).
  - `scope.test.ts`: `own` / `team` / `directory` / `all` access checks, `stripSensitiveEmployeeFields`, and leave approval self-approval rejection / `assignedApproverId` check.
  - `service.test.ts` (integration against `DATABASE_URL_TEST`):
    - Open-redirect rejection on `next` (`//evil.com`, `https://evil.com`, `javascript:...`).
    - Reset token expiry and single-use enforcement (reuse rejected).
    - Password change revoking other sessions while keeping current session active.
    - `ForbiddenError` (`403`) on a forbidden action.
- **Playwright (E2E):**
  - Unauthenticated visit to protected route redirects to `/login`.
  - Valid login → lands on authenticated dashboard → logout → protected route blocked again.
  - Invalid login shows generic `"Invalid email or password"`.

---

## 9. Known Gaps (Deferred Post-Auth MVP)

1. **Multi-Factor Authentication (2FA / TOTP):** Deferred to post-MVP.
2. **Active Session Management UI:** Self-service device revocation is deferred. Password changes revoke other sessions.

## 10. Deployment Configuration

- Apply the Prisma migrations before deploying. Login and password-reset requests use PostgreSQL-backed 15-minute rate limits per normalized email. Set `TRUSTED_CLIENT_IP_HEADER` to a header that the deployment proxy overwrites with a single client IP to also enforce per-IP limits.
- Set `APP_ORIGIN` to the application's public HTTPS origin. Set `HRM_EMAIL_FROM` to a sender on a verified Resend domain and provide `RESEND_API_KEY` for transactional setup and reset emails. Development keeps the console email sender.
