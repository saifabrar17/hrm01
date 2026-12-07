# Product Requirements Document (PRD): HRM Web Application

**Document Status:** v1.3 (MVP Baseline — Policy Finalized)  
**Target Organization:** Mid-sized company in Bangladesh (100–500 employees)  
**Locale & Calendar Defaults:** Asia/Dhaka (UTC+6), Weekend: Friday & Saturday, Currency: BDT  

---

## 1. Executive Summary & Goals

The HRM Web Application centralizes core human resource operations for a 100–500 employee organization in Bangladesh. The MVP replaces manual spreadsheets and ad-hoc approvals with a single, role-restricted system covering authentication, employee records (including rehire/tenure history), organizational structure, shift-based attendance with grace-time & late-arrival leave deduction, and policy-driven leave management.

### Success Metrics (MVP)
- 100% of active employees onboarded with accurate department, designation, reporting manager, employment status (Probation/Permanent, Active/Inactive), and shift assignment.
- Daily attendance (regular and 3-shift roster) tracked with automated late-arrival calculation using configurable grace time and automatic Casual Leave deduction on late arrival.
- End-to-end 2-stage digital leave approvals (HR Admin → Department Manager) and automated monthly/yearly balance accruals, resets, and carry-forward.
- Zero unauthorized access to sensitive personal or compensation data.

---

## 2. User Roles & Personas

| Role | Description | Typical Users |
| :--- | :--- | :--- |
| **Super Admin** | Full system governance, security configuration, role/permission management, and global policy setup. | IT Head, System Administrator, Managing Director |
| **HR Admin** | Day-to-day HR operations: employee lifecycle (activate/deactivate/rehire), org structure, shift/roster setup, holiday calendar, attendance overrides, first-stage leave approval, and leave policy/balance administration. | HR Manager, HR Executive |
| **Manager** | People & team lead: views direct/indirect reports, performs final approval/rejection on leave (after HR approval) and approves/rejects attendance regularization requests for their department/team. | Department Head, Team Lead, Shift Supervisor |
| **Employee** | Self-service user: views own profile, checks in/out (or views attendance logs), applies for leave/compensatory leave, and tracks leave balances. | All staff (office & rostered shift workers) |

---

## 3. MVP Scope

### 3.1 In-Scope Modules (MVP)
1. **Auth & Roles** — Authentication, session management, RBAC enforcement, password reset.
2. **Employees** — Employee directory, profiles, PII & compensation visibility restrictions, reporting hierarchy, `Active`/`Inactive` status lifecycle, and multiple joining/tenure history records on rehire (no hard/soft deletion of accounts).
3. **Departments & Designations** — Organizational units, job titles/grades, department heads.
4. **Attendance** — Regular shift (9:00 AM–5:00 PM, 8 hours), 3-shift roster, manual grace-time late calculation, automatic Casual Leave deduction on late arrival, check-in/check-out, attendance regularization, weekend/holiday awareness.
5. **Leave Management** — Sick, Casual, Earned, and Compensatory leave types; 2-stage approval flow (`HR Admin → Department Manager`); half-day leave; probation vs. permanent rules; pro-rata joining calculation; monthly accrual; year-end reset & carry-forward (max 40 EL); Comp-Off 15-day expiry; Bangladesh weekend, public holiday, and standard sandwich rules.

### 3.2 Explicit Out-of-Scope (Post-MVP / Phase 2+)
The following are **excluded** from the MVP to keep delivery focused:
- **Payroll & Tax Calculation:** Salary disbursement, payslip generation, AIT/TDS, provident fund, gratuity, leave encashment payouts, and bank file exports (salary fields on employee profiles are stored for HR reference only).
- **Recruitment & ATS:** Job postings, applicant tracking, interview scheduling, offer letters.
- **Performance Management:** OKRs, KPIs, appraisals, 360-degree reviews.
- **Biometric / Hardware Device Integration:** Direct real-time SDK/push integration with ZKTeco or physical turnstiles (MVP supports web check-in/out and optional CSV/manual import by HR Admin).
- **Expense & Travel Claims:** Reimbursements, per-diem, travel requests.
- **Asset & Document Management:** Laptop/ID card inventory, e-signatures, bulk document generation.
- **Native Mobile Apps:** iOS/Android native apps (MVP is a responsive web application).
- **Multi-Company / Multi-Tenant Support:** Single-company deployment only in MVP.

---

## 4. Permission Matrix

**Legend:** `C` = Create, `R` = Read, `U` = Update, `D` = Deactivate / Archive, `A` = Approve / Reject, `-` = No Access

| Module / Resource | Super Admin | HR Admin | Manager | Employee |
| :--- | :---: | :---: | :---: | :---: |
| **System Settings & Global Policies** | C, R, U | R, U (HR policies) | - | - |
| **User Accounts & Role Assignment** | C, R, U, D | R | - | - |
| **Audit Logs** | R | R (HR/Leave/Attendance) | - | - |
| **Departments & Designations** | C, R, U, D | C, R, U, D | R | R |
| **Employee — Directory (Name, Dept, Designation, Work Email)** | R | C, R, U, D (Activate/Deactivate) | R (All or Team) | R (Public directory) |
| **Employee — Sensitive PII (NID, Address, Phone, Emergency Contact)** | R | C, R, U | - | R (Own only) |
| **Employee — Salary & Compensation Fields** | R | C, R, U | - | R (Own only) |
| **Employee — Joining / Tenure History** | R | C, R, U | - | R (Own only) |
| **Shifts & 3-Shift Roster Assignments** | C, R, U, D | C, R, U, D | R (Team), U (Team roster if enabled) | R (Own) |
| **Public Holiday Calendar** | C, R, U, D | C, R, U, D | R | R |
| **Attendance — Check-in / Check-out** | R | R | C, R (Own) | C, R (Own) |
| **Attendance — Logs & Reports** | R | R, U (Manual override) | R (Team) | R (Own) |
| **Attendance — Regularization Requests** | R, A | R, A | R, A (Team) | C, R (Own) |
| **Leave — Policy & Balance Adjustments** | C, R, U | C, R, U | - | - |
| **Leave — Requests (Sick, Casual, Earned, Comp-off)** | R, A (Override) | R, A (Stage 1: HR Approval/Reject) | R, A (Stage 2: Dept Manager Approval/Reject) | C, R, U* (Own, while Pending) |

*\*Employees may cancel/withdraw their own Pending leave requests before final approval; cancellation of Approved future leave requires Manager/HR approval.*

---

## 5. Module Requirements, User Stories & Acceptance Criteria

### 5.1 Module 1: Auth & Roles

#### User Stories
- **US-AUTH-01 (Super Admin):** As a Super Admin, I want to assign and update user roles (Super Admin, HR Admin, Manager, Employee) so that access to sensitive HR and salary data is strictly controlled.
- **US-AUTH-02 (All Users):** As a user, I want to log in securely with my work email and password and reset a forgotten password so I can access my account safely.
- **US-AUTH-03 (HR Admin):** As an HR Admin, I want deactivated/offboarded employees' login sessions to be immediately revoked (and restored if rehired) so former staff cannot access company data while inactive.

#### Acceptance Criteria
- **AC-AUTH-01:** Every Server Action and protected route verifies an authenticated session and checks role/ownership permissions before executing business logic.
- **AC-AUTH-02:** Passwords are hashed using a strong one-way algorithm (e.g., Argon2id or bcrypt); failed login attempts are rate-limited.
- **AC-AUTH-03:** Marking an employee as `Inactive` automatically disables login and invalidates active sessions; reactivating the employee restores login capability.
- **AC-AUTH-04:** Unauthorized access attempts return a consistent `403 Forbidden` / authorization error without leaking record existence.

---

### 5.2 Module 2: Employees

#### User Stories
- **US-EMP-01 (HR Admin):** As an HR Admin, I want to create, update, and activate/deactivate employee profiles (including employee ID, joining date, employment status `Probation`/`Permanent`, department, designation, reporting manager, shift assignment, NID, and salary) so that all workforce records stay accurate.
- **US-EMP-02 (HR Admin):** As an HR Admin, I want to reactivate an `Inactive` employee when they rejoin the company and record a new separate joining date (while preserving their previous joining/exit dates) so rehire history is accurately tracked.
- **US-EMP-03 (Employee):** As an Employee, I want to view my own profile, tenure history, reporting manager, and compensation summary, and browse the company directory (name, department, designation, work email) without seeing colleagues' private PII or salaries.
- **US-EMP-04 (Manager):** As a Manager, I want to view my direct reports' work profiles and leave/attendance status so I can manage team capacity.

#### Acceptance Criteria
- **AC-EMP-01:** Employee records are **never hard-deleted or soft-deleted** via `deletedAt`; instead, employees have an account/employment status of `Active` or `Inactive` (`inactiveAt` / `lastWorkingDate` recorded on offboarding).
- **AC-EMP-02:** Each employee has an `EmploymentHistory` (tenure) list storing separate records for each tenure (`joiningDate`, `exitDate`, `confirmationDate`, `employmentType`, `notes`). Reactivating an `Inactive` employee creates a new tenure record with the new `joiningDate` without overwriting prior tenure records.
- **AC-EMP-03:** Employee ID and work email are unique across all employee records.
- **AC-EMP-04:** Salary/compensation fields are stored as exact integers (e.g., paisa/BDT) or `Decimal`, never floating-point numbers.
- **AC-EMP-05:** API responses and Server Components strip `salary`, `nid`, `personalPhone`, and `homeAddress` whenever the requester is not `Super Admin`, `HR Admin`, or the employee themselves.
- **AC-EMP-06:** `Inactive` employees are excluded from default active directory lists, roster scheduling, and monthly leave accruals, while remaining visible in historical reports, audit views, and HR's Inactive/Alumni filter.

---

### 5.3 Module 3: Departments & Designations

#### User Stories
- **US-DEPT-01 (HR Admin):** As an HR Admin, I want to create, rename, and deactivate departments and assign a Department Head (Manager) so the company org chart and leave approval routing reflect actual reporting lines.
- **US-DEPT-02 (HR Admin):** As an HR Admin, I want to manage designations (job titles and optional levels/grades) so employee roles are standardized across the 100–500 person workforce.
- **US-DEPT-03 (Employee/Manager):** As a user, I want to filter the employee directory by department and designation to find colleagues quickly.

#### Acceptance Criteria
- **AC-DEPT-01:** A department or designation cannot be deactivated/archived if `Active` employees are currently assigned to it; the UI prompts HR to reassign employees first.
- **AC-DEPT-02:** Department names and designation titles are unique (case-insensitive).

---

### 5.4 Module 4: Attendance & Shift Management

#### Shift & Grace Time Configuration
1. **Regular Work Shift (Default):**
   - **Hours:** 8 hours/day, **9:00 AM to 5:00 PM** (Asia/Dhaka).
   - **Standard Workdays:** Sunday through Thursday (with Friday & Saturday as weekends).
2. **3-Shift Roster System:**
   - Supports **3 configurable rostered shifts** (e.g., Shift A / Morning, Shift B / Evening, Shift C / Night) for operational/support/production teams.
   - Example 3-shift schedule (configurable by HR Admin):
     - **Shift 1 (Morning):** 06:00 AM – 02:00 PM (8 hrs)
     - **Shift 2 (Evening):** 02:00 PM – 10:00 PM (8 hrs)
     - **Shift 3 (Night):** 10:00 PM – 06:00 AM next day (8 hrs, cross-midnight)
   - HR Admin (and optionally Managers for their team) can assign employees to either the Regular Shift or a Rostered Shift on a weekly/monthly schedule, including assigning different off-days if rostered staff work on Fridays/Saturdays.
3. **Manual Grace Time & Late Arrival Penalty:**
   - HR Admin can manually configure a **grace time in minutes** (e.g., `10`, `15`, or `30` minutes; configurable globally or per shift).
   - **Late Arrival Rule:**
     - `Grace Deadline = Shift Start Time + Grace Time (minutes)`
     - If `Check-in Time <= Grace Deadline` → Status: **Present (On Time)**.
     - If `Check-in Time > Grace Deadline` → Status: **Late**, and **1.0 Casual Leave** is automatically deducted (with an immutable leave ledger entry referencing the late attendance record). If the employee's Casual Leave balance is `0`, the late penalty is recorded as **Leave Without Pay (LWP)** without deducting Earned Leave.

#### User Stories
- **US-ATT-01 (Employee):** As an Employee, I want to check in and check out via the web app and see my daily status (Present, Late, Half-Day, Absent, On Leave, Weekend, Holiday) and any late-arrival Casual Leave deductions.
- **US-ATT-02 (Employee):** As an Employee, I want to submit an attendance regularization request (with reason) if I forgot to check in/out or had a valid reason for late arrival.
- **US-ATT-03 (Manager):** As a Manager, I want to view my team's daily attendance, late arrivals, and approve/reject regularization requests.
- **US-ATT-04 (HR Admin):** As an HR Admin, I want to configure the regular shift (9 AM–5 PM), the 3 roster shifts, manual grace time (in minutes), and manually override attendance records when needed.

#### Acceptance Criteria
- **AC-ATT-01:** Duplicate check-ins on the same shift/date are prevented; check-out cannot precede check-in.
- **AC-ATT-02:** Night shift (Shift 3, e.g., 10:00 PM–06:00 AM) associates check-out on `Day D+1` with the attendance record of `Day D` (shift start date).
- **AC-ATT-03:** Grace time is strictly an integer `>= 0` (minutes). Updating grace time applies prospectively (or only when HR explicitly triggers recalculation) and does not silently alter historical locked records.
- **AC-ATT-04:** When an employee checks in after the grace deadline, the system marks the day `Late` and automatically deducts `1.0` day from their **Casual Leave** balance (or records **1.0 day Leave Without Pay (LWP)** if Casual Leave balance is `0`). If an approved attendance regularization later clears the late status, the `1.0` Casual Leave deduction or LWP record is automatically reversed.
- **AC-ATT-05:** Every manual attendance override by HR Admin logs `modifiedBy`, `modifiedAt`, previous value, new value, and reason.

---

### 5.5 Module 5: Leave Management

#### Core Leave Entitlements & Policies
| Leave Type | Eligibility | Annual Quota / Accrual | Year-End Behavior | Carry-Forward | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sick Leave (SL)** | Probation & Permanent | **10 days / year** (pro-rated on mid-year join) | **Resets to 0** at year-end (Dec 31) | **No** | Medical proof may be required for >3 consecutive days (configurable). |
| **Casual Leave (CL)** | Probation & Permanent | **7 days / year** (pro-rated on mid-year join) | **Resets to 0** at year-end (Dec 31) | **No** | Also deducted (`1.0` day) on late arrival after grace period. |
| **Earned Leave (EL)** | **Permanent only** (not during Probation) | **1 day earned per completed month** (12 days / year) | **Carried forward** to next year | **Yes — Max 40 days** | Excess over 40 days lapses at year-end. |
| **Compensatory Leave (Comp-Off)** | Probation & Permanent | **Earned by working on a Weekend or Public Holiday** (with approval) | Expires **15 days** after earning | **No** (15-day validity) | 1 full day worked on off-day = 1.0 Comp-Off (half-day = 0.5). |

#### Leave Approval Flow
```
Employee Applies (Pending HR)
   ├──▶ HR Admin Approves ──▶ (Pending Manager)
   │                              ├──▶ Department Manager Approves ──▶ Approved
   │                              └──▶ Department Manager Rejects (reason required) ──▶ Rejected
   └──▶ HR Admin Rejects (reason required) ──▶ Rejected
```
- **Sequential 2-Stage Approval:**
  1. Employee submits leave request → status is `Pending HR`.
  2. **HR Admin** reviews first (verifies balance/policy) and either **Approves** (moves to `Pending Manager`) or **Rejects** (mandatory rejection reason).
  3. **Department Manager** reviews second and either **Approves** (final `Approved`) or **Rejects** (mandatory rejection reason).
  4. Either HR Admin or Department Manager can reject at their stage by providing a written reason.

#### User Stories
- **US-LVE-01 (Employee):** As an Employee, I want to view my current leave balances (Sick, Casual, Earned, Compensatory), track the 2-stage approval status (`Pending HR` → `Pending Manager` → `Approved`/`Rejected` with reason), and apply for full-day or half-day leave.
- **US-LVE-02 (Employee):** As an Employee, I want to request Compensatory Leave credit when I work on a Friday/Saturday weekend or a Bangladesh public holiday, and redeem it within 15 days.
- **US-LVE-03 (HR Admin):** As an HR Admin, I want to perform Stage 1 leave approval/rejection (with reason), manage the Bangladesh public holiday calendar, run/verify monthly Earned Leave accruals (+1 day/month for Permanent staff only), run year-end reset & carry-forward (capped at 40 EL), and adjust leave balances manually with an audit reason.
- **US-LVE-04 (Manager):** As a Department Manager, I want to see HR-approved leave requests awaiting my Stage 2 approval alongside overlapping team leaves so I can approve or reject with a reason.

#### Acceptance Criteria
- **AC-LVE-01:** Leave day calculation applies the **Standard Sandwich Rule for Sick Leave only** (see Section 6.2 & 6.3); Casual, Earned, and Compensatory leaves exclude weekends and public holidays.
- **AC-LVE-02:** Employees cannot submit a leave request if the requested working days exceed their available balance for that leave type (unless HR enables negative balance/LWP in future policy).
- **AC-LVE-03:** Probationary employees see `0` Earned Leave accrual and cannot apply for Earned Leave until confirmed as `Permanent`.
- **AC-LVE-04:** Overlapping leave requests (`Pending HR`, `Pending Manager`, or `Approved`) for the same employee and date/half-day slot are blocked.
- **AC-LVE-05:** Rejection at either stage requires a non-empty reason and immediately restores any reserved balance. Final approval by the Department Manager moves reserved balance to `used` (or deducts immediately).
- **AC-LVE-06:** Year-end job resets **Sick Leave** and **Casual Leave** unused balances to `0`, and carries forward **Earned Leave** unused balance capped at **40 days** into the new leave year, writing an immutable ledger entry for each employee.
- **AC-LVE-07:** Compensatory Leave credits automatically expire **15 calendar days after the date worked** (the weekend/holiday worked) if unused.

---

## 6. Business Rules & Edge Cases

### 6.1 Half-Day Leave
- **Slots:** Employees can select **First Half** (e.g., 9:00 AM–1:00 PM for regular shift) or **Second Half** (1:00 PM–5:00 PM for regular shift), or corresponding 4-hour halves for rostered shifts.
- **Deduction:** Deducts **0.5 days** from the selected leave type (`Sick`, `Casual`, `Earned`, or `Compensatory`).
- **Eligibility:** Half-day leave applies to a **single date** only (multi-day half-day ranges must be split or submitted separately).
- **Attendance Interaction:**
  - If an employee has an approved **First Half** leave, their expected check-in shifts to the **Second Half start time** (e.g., 1:00 PM + grace time) before being marked Late (and triggering the late CL deduction).
  - If an employee has an approved **Second Half** leave, checking out at the **First Half end time** (e.g., 1:00 PM) counts as full compliance for the day (not Early Out / Absent).

### 6.2 Weekends (Friday & Saturday — Bangladesh Standard) & Sandwich Rule
- **Default Workweek:** Sunday to Thursday are working days; **Friday and Saturday** are weekends.
- **Rostered Staff Exception:** Employees assigned to a 3-shift roster may have custom weekly off-days (e.g., Tuesday & Wednesday) instead of Friday & Saturday; leave calculation uses the employee's assigned off-days for that week.
- **Standard Sandwich Rule (Sick Leave Only):**
  - **Applies to Sick Leave only:** If an employee takes **Sick Leave** on working days **immediately before and after** a weekend (or public holiday) — e.g., Sick Leave from **Thursday to Sunday** — the intervening Friday and Saturday are **counted as Sick Leave days** (`4` days deducted).
  - **Adjacent (Non-Sandwiched) Weekends/Holidays Excluded:** If Sick Leave ends on Thursday or starts on Sunday, the Friday–Saturday weekend is **not** counted.
  - **Casual, Earned & Comp-Off:** Weekends (and rostered off-days) are **always excluded** for Casual, Earned, and Compensatory leave.

### 6.3 Public Holidays (Bangladesh Context)
- HR Admin maintains the annual **Public Holiday Calendar** (e.g., Eid-ul-Fitr, Eid-ul-Adha, Pohela Boishakh, Independence Day, Victory Day, International Mother Language Day, etc., including moon-sighting date adjustments).
- **Sandwich Rule Interaction:** For **Sick Leave**, public holidays **sandwiched** between two Sick Leave days are counted as leave days; standalone/adjacent holidays are excluded. For **Casual, Earned, and Compensatory leave**, public holidays are always excluded.
- **Moon-Sighting / Date Changes:** If HR Admin updates a lunar holiday date before or after a leave request is submitted, affected pending/approved leaves are flagged for recalculation/adjustment.

### 6.4 Pro-Rata Entitlement, Monthly Accrual, Year-End Reset & Carry-Forward
- **Leave Year:** Calendar year (**January 1 – December 31**).
- **Pro-Rata on Joining (Sick & Casual Leave):**
  - Both **Probation** and **Permanent** employees receive pro-rated Sick Leave and Casual Leave upon joining based on remaining months in the calendar year.
  - **Mid-Month Cutoff & Rounding:** Joining **on or before the 15th** of the month counts that full month (`1.0` month); joining **after the 15th** counts **`0.5` month** for the joining month. Calculated pro-rata days are rounded to the **nearest `0.5` day**.
  - **Example (Mid-Year Join):** Joining at the midpoint of the year (July 1, `6.0` months remaining) grants **5.0 Sick Leave** (`10 × 6/12`) and **3.5 Casual Leave** (`7 × 6/12`).
  - **Rehire Rule:** When an `Inactive` employee rejoins, **prior leave balances are never restored** (previous Earned Leave is forfeited on exit). Their new tenure starts with `0` Earned Leave and receives current-year pro-rata Sick/Casual entitlement.
- **Earned Leave (+1 day/month — Permanent Only):**
  - Only **Permanent** (confirmed) employees earn **+1.0 day** of Earned Leave per completed calendar month.
  - Employees on **Probation** do **not** accrue Earned Leave until they transition to `Permanent` status.
- **Year-End Rollover (Dec 31 → Jan 1):**
  - **Sick Leave:** Unused balance resets to `0` on Dec 31; new annual quota (`10` days) is credited on Jan 1.
  - **Casual Leave:** Unused balance resets to `0` on Dec 31; new annual quota (`7` days) is credited on Jan 1.
  - **Earned Leave:** Unused balance is **carried forward** to Jan 1 up to a **maximum cap of 40 days** (`Carried EL = min(Unused EL, 40)`). Any Earned Leave above 40 days lapses at year-end.
- **Pending Requests Across Year-End (Edge Case):** A leave request spanning Dec 30 – Jan 2 must split deductions across the two leave years (Dec 30–31 from current year, Jan 1–2 from next year) and cannot use expiring Sick/Casual leave from the old year for January dates.

### 6.5 Compensatory Leave (Comp-Off)
- **Earning Comp-Off:** An employee who works on their scheduled **Weekend** (Friday/Saturday or rostered off-day) or a **Public Holiday** can submit a Comp-Off credit request (or HR/Manager grants it), verified against attendance check-in/out logs.
- **Credit Amount:** Full-day work (e.g., >= 6–8 hours) = **1.0 day**; Half-day work (e.g., >= 4 hours) = **0.5 day**.
- **Usage & 15-Day Expiry:** Comp-Off is added to the employee's `Compensatory Leave` balance upon approval and **must be availed within 15 calendar days from the date worked** (after 15 days from the worked date, unused Comp-Off expires automatically).

---

## 7. Non-Functional Requirements (Architecture & Security Alignment)

- **Auditability:** All role changes, salary updates, account status transitions (`Active`/`Inactive`), rehire tenure entries, attendance overrides, leave approvals/rejections (with reasons), and manual/automatic balance adjustments must record actor, timestamp, and before/after values.
- **Data Privacy:** Salary and personal contact/NID data must be strictly role-restricted at the service and Server Action layers.
- **No Hard Deletes / Rehire Preservation:** Employee records are never hard-deleted; `Active`/`Inactive` status and `EmploymentHistory` records preserve full referential integrity across multiple tenures.
- **Monetary Precision:** Any salary/allowance fields are stored as integers or `Decimal`, never floats.
- **Timezone Consistency:** All attendance timestamps and leave dates are normalized and evaluated in `Asia/Dhaka` (`UTC+6`).

---

## 8. Policy Decisions Summary (Finalized)

All open policy questions for the MVP have been resolved:
1. **Late Arrival with `0` Casual Leave:** Marked as **Leave Without Pay (LWP)** without deducting Earned Leave or allowing negative Casual Leave.
2. **Pro-Rata Cutoff & Rounding:** Joining on/before the 15th counts `1.0` month; joining after the 15th counts `0.5` month; pro-rata totals round to the nearest `0.5` day.
3. **Sandwich Rule Scope:** Applies **only to Sick Leave**; Casual, Earned, and Compensatory leaves exclude weekends and public holidays.
4. **Comp-Off 15-Day Validity:** Counted from the **date worked** (the weekend or public holiday worked).
5. **Rehire Balance:** Leave balances are **never restored** upon reactivation/rehire.
