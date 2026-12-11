# Leave Module Design (Wave 1)

Wave 1 covers Sick, Casual, and Earned Leave for the single-company HRM application. Comp-Off, employee-requested unpaid leave, automatic late penalties, rotating rosters, attendance regularization, and payroll locking remain deferred. The backend uses the employee's default shift and the active public holiday calendar.

## 1. Calendar and policy

- Leave dates are Asia/Dhaka calendar dates. Each calendar date is charged to the balance for its own leave year. One request may span two adjacent calendar years.
- The annual Sick and Casual defaults are 10 and 7 days. In the joining year, the joining month counts as a full month through the 15th and as half a month after the 15th. Round the resulting entitlement to the nearest half-day. Full annual grants resume in later years for continuing tenures.
- Earned Leave accrues only for full calendar months of confirmed permanent employment. Count the confirmation month only when the effective confirmation date is the first and the tenure covers the full month. The default is one day per completed month. Lazy accrual uses an idempotency key per employee and month.
- Exclude non-working days using the default shift's off-days and active holidays. For Sick Leave, count off-days strictly inside a single request when working Sick Leave days bound them on both sides. Leading and trailing off-days are excluded, as are off-days across separate requests.
- Employees can request one half-day on a single working date, or a full-day range. Backdating defaults to 30 Dhaka calendar days and minimum notice to zero. A request must fall within the current employment tenure.
- HR confirms an offline proof review when counted Sick Leave exceeds the lowest configured threshold across its charged years (three days by default). This confirmation is recorded in the HR approval audit entry. The manager queue carries no submission reason or proof details.
- The target year's policy and funded balance are required. A January date can be requested in December if its own balance is already funded. Requests cannot borrow from December or from anticipated Earned Leave accrual.

## 2. Slots and cross-year accounting

- Each counted date is stored as one or two `LeaveRequestSlot` rows. Each row represents the first or second half of a Dhaka date and records whether it was a working day when counted. A full working day and a sandwiched Sick Leave off-day each occupy both halves.
- A partial unique index on employee, date, and half keeps pending and approved requests from occupying the same slot, even across leave types. Distinct halves and multiple non-overlapping pending requests are allowed. When a request is rejected or cancelled, record the release timestamp and retain its slot history. Use restrictive foreign keys, including a composite link that ties the slot's employee to its request.
- Submission creates the request, occupies its slots, reserves the balance for each affected year, writes a ledger entry per year, and audits the result in one serializable transaction. An unavailable slot or insufficient balance in either year rolls back the whole request. The first milestone provides this server-side submission service for funded balances.
- Remove the single-year database restriction in a new migration. The slot migration expects the legacy request table to be empty because the previous application had no Leave submission flow. If it contains manually imported requests, stop and reconcile their historical date and slot coverage before deployment.

## 3. Balances and ledger

Available balance is `entitled + carriedForward + accrued - used - pending - expired`. Each column and the result must remain non-negative. Use exact decimals for persistence and half-day counts for slot arithmetic.

| Event                              | Effect by leave year                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Opening balance                    | Snapshot all six balance columns and the resulting available total. Existing grants and usage retain their amounts. |
| Initial or pro-rata grant          | Increase entitlement.                                                                                               |
| Earned Leave accrual               | Increase accrued days for the eligible month.                                                                       |
| Submit                             | Increase pending days.                                                                                              |
| Reject or withdraw pending request | Release pending days and occupied slots.                                                                            |
| Final approval                     | Decrease pending days and increase used days.                                                                       |
| Cancel approved request            | Decrease used days and release occupied slots.                                                                      |
| Correct a request                  | Apply the net change to pending or used days in each affected year and retain the original postings.                |
| Exit forfeiture                    | Move unused days to expired and keep the tenure's grants and used days in the ledger.                               |
| Rollover                           | Close the prior year's unused balance and credit eligible Earned Leave to the next year, up to 40 days by default.  |

Request movements have an idempotency key per request, event, leave type, and year. Each entry stores both the number of days posted and the change in available days. Approval moves pending to used without changing available days. The opening entry is a reconciliation baseline for any earlier ledger history. The seed script writes the same kind of opening entry for newly seeded balances.

Hire and rehire initialize Sick, Casual, and Earned Leave for the Dhaka calendar year, or the joining year for a future start. Use the policy for that year and initialize missing policy rows from the schema defaults. An employee hired as permanent without a separate confirmation date is eligible from the joining date. Confirmation, balance reads, and valid applications refresh current-year accrual for completed months. Reads and applications initialize missing current-year entitlements for existing active employees. Existing opening balances keep their amounts. For an imported opening balance with positive accrual, treat completed months before its snapshot as already accounted for because the source month entries are unavailable.

Catch up completed months in the prior year when it has an Earned Leave balance and policy and has yet to roll over. This posts December to its own year. On exit, catch up eligible Earned Leave through the effective exit date, limited to completed months. Cancel pending requests, release their reservations and slots, and expire the old tenure's unused balances. Clear assigned reviews from the departing approver and flag approved leave beyond the exit date for HR correction. A same-year rehire receives new pro-rata grants and can accrue Earned Leave only for its new tenure. The balance columns and ledger preserve prior grants, use, and forfeiture.

HR Admin and Super Admin can open **Year-end leave rollover** from HR Leave Reviews. The read-only preview lists each employee's old-year reservation, projected Earned Leave accrual through December, unused balance to close, carry-forward, expiry, and new-year grant. Running is available from 1 January in Dhaka and requires a current preview. Settle old-year reservations and close earlier years with outstanding balances first. A pending request with January slots only does not block the December close.

Rollover closes every unused Sick and Casual day. It also closes the entire unused Earned Leave balance, including both the credit transferred to the next year and the excess that lapses. Continuing confirmed permanent tenures carry forward up to the closing year's configured cap, 40 days by default. Initialize missing next-year grants for eligible active employees at the boundary and preserve pre-funded next-year balances. An existing next-year carry-forward credit requiring reconciliation blocks the run. The close, grants, monthly accrual catch-up, carry-forward ledger, and audit record commit together. A closed year rejects new reservations and accrual. Use explicit HR corrections for changes to a closed year. Scheduled execution and manual balance adjustments are later work.

## 4. Approval and cancellation

1. Submit to HR and reserve the requested slots and days. HR can approve to advance or reject with a reason.
2. Resolve the second reviewer at submission from the direct manager, then the department head. The candidate needs an active employee profile and login and an eligible Manager or Super Admin role. Skip self-assignment. If neither qualifies, place the request in the reassignment queue. Designate an eligible Manager or Super Admin explicitly. Super Admin can exercise an audited override without bypassing self-approval or reviewer separation.
3. Require two different reviewer User IDs. Nobody can approve their own request. A stage-two reviewer can approve or reject with a reason as appropriate. Use a conditional status transition in the same transaction as the balance movement, slot change, and any attendance updates.
4. Employees can withdraw pending requests. For approved future leave, an authorized HR admin or the assigned reviewer records the cancellation and its reason. Once leave starts, HR handles changes through an audited correction.
5. Keep an assigned reviewer when a reporting line changes. Clear ineligible assignments into the reassignment queue and audit reassignment. Keep the holiday recalculation flag separate from reviewer assignment.

HR approval keeps the days reserved. Final approval moves them from pending to used and reconciles attendance in the same transaction. Rejection at either stage records a reason and releases the days and slots. Requests flagged for recalculation can be rejected while their calculation is unresolved. HR can assign an eligible second reviewer from the reassignment queue.

Employees can withdraw pending requests in My Leave. Assigned managers can cancel future approved requests from their queue. HR Admins and Super Admins can cancel those requests or correct approved leave and flagged pending leave from the HR queue. Future cancellation requires a reason and applies before the Dhaka start date. HR corrections require a reason and can recalculate using the active holiday calendar, shorten dates within the current request and original tenure, reduce full-day leave to one half, or void the request. Submit a separate request for dates outside the current request. If the calendar leaves no working days, HR can void the request. HR confirms offline proof again when a changed approved Sick Leave request still exceeds its proof threshold. A changed request waiting for its second review returns to HR review.

## 5. Attendance and calendar corrections

- Evaluate a leave slot on the same Dhaka shift-start date used by attendance, including overnight shifts. Block check-in when both working halves are approved. One approved half leaves the other half available for punching. Use the remaining half's start and grace window for lateness and apply the standard short-shift threshold to its duration. Preserve the actual work minutes in the attendance record and use only the overlap with the remaining half to classify attendance. If no punches are recorded for a shift with one approved half, finalization marks the unworked shift `ABSENT`.
- Create or update eligible system attendance for full-day leave. Preserve punched rows and HR overrides. A sandwiched off-day still reports as a weekend or holiday in attendance.
- Recompute attendance when approval or cancellation changes coverage, taking any other approved half on the same date into account. Recalculate only system-generated rows that remain eligible for changes.
- When a public holiday changes, flag affected pending and approved requests on the old and new dates, including requests where an off-day was originally excluded. Holiday changes recompute system attendance immediately. An audited HR correction saves revised slots, the per-year balance and ledger movements, and attendance together. Released slots are retained as history. Reductions for settled years or ended tenures return days to expired balance. Corrections cannot add charges to those balances.

## 6. Access, audit, and delivery

- Every active linked employee with `leave:apply` can submit their own request. My Leave is self-scoped for every role. Managers see assigned approval and cancellation work. HR sees company approval and correction queues, excluding their own requests.
- Keep reasons and proof in authorized request records. Audit records capture the actor, state and balance changes, and reason metadata. Notifications exclude reasons and proof.
- My Leave at `/leave` displays the signed-in employee's current Dhaka-year balances and paginated requests, newest first, including rejection and cancellation reasons. HR reviews and assigns reviewers at `/leave/approvals/hr`. Managers review assigned requests at `/leave/approvals`, which also serves as the Super Admin override queue. The attendance backfill migration reconciles eligible full-day leave approved before the integration.

## Decisions that differ from earlier docs

| Earlier design                                                            | Current decision and reason                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A single year per request and one pending request at a time               | A request can span two adjacent years. The old single-year `CHECK` was dropped. Non-overlapping requests can coexist, and each year's own balance covers its dates so December funds cannot pay for January.                                        |
| Overlap checks in the service                                             | Persist one row per occupied half-day. The database enforces active slot uniqueness across leave types. Keep released rows for history and permit a later correction to reopen a half.                                                              |
| Department approval treated as the same as direct supervisor approval     | HR goes first. `assignedApproverId` points to an eligible employee for stage two, with department-head fallback and HR reassignment. Reviewers are recorded as two distinct `User` IDs. Reuse the existing five request statuses for compatibility. |
| Conditional update and `LEAVE_RESTORE` for every release                  | Serializable transactions guard reservations and ledger writes. Use `LEAVE_RELEASE` for pending days, `LEAVE_RESTORE` for approved usage, and `LEAVE_CORRECTION` for revised charges. Opening snapshots preserve earlier balance amounts.           |
| Employee hooks were placeholders                                          | Hire, confirmation, exit, and rehire now post or refresh entitlements. Exit forfeits unused balance and removes pending requests and ineligible reviewer assignments. This prevents old tenure balances from being restored on rehire.              |
| Lunar holiday changes were the main recalculation case                    | Calendar changes flag affected pending and approved requests on both affected dates, including dates excluded originally. HR can correct charges and coverage in one transaction to preserve the ledger trail.                                      |
| Leave attendance hooks were deferred                                      | Final approval and cancellation synchronize eligible system rows, and a data migration reconciles older approvals. Punches and overrides are retained. Attendance and leave use the same Dhaka shift-start date.                                    |
| Year-end background job and general manual adjustments                    | HR previews and runs rollover after the year closes. A unique audit key prevents duplicate close and carry postings. General balance editing and scheduling remain deferred.                                                                        |
| Team leave calendar, roster-based counting, Comp-Off, and late deductions | Wave 1 uses the default shift, active holidays, and an assigned reviewer queue. Calendar views, rotating rosters, Comp-Off and late-deduction automation await their own workflows.                                                                 |

## Request state machine

```mermaid
stateDiagram-v2
    [*] --> PENDING_HR: Employee submits / reserve by year and occupy slots
    PENDING_HR --> PENDING_MANAGER: HR or Super Admin approves / keep reservation and slots
    PENDING_HR --> REJECTED: HR or Super Admin rejects / release reservation and slots
    PENDING_MANAGER --> REJECTED: Assigned reviewer or Super Admin rejects / release reservation and slots
    PENDING_MANAGER --> APPROVED: Assigned reviewer or Super Admin approves / move pending to used and sync attendance
    PENDING_HR --> CANCELLED: Employee withdraws, exit hook, or HR voids flagged request / release reservation and slots
    PENDING_MANAGER --> CANCELLED: Employee withdraws, exit hook, or HR voids flagged request / release reservation and slots
    APPROVED --> CANCELLED: Assigned reviewer or HR cancels future leave, or HR voids / restore used days, release slots and sync attendance
    PENDING_HR --> PENDING_HR: HR corrects flagged request / revise reservation and slots
    PENDING_MANAGER --> PENDING_HR: HR corrects changed flagged request / revise reservation, release or occupy slots, reset review
    PENDING_MANAGER --> PENDING_MANAGER: HR resolves an unchanged calculation or reassigns reviewer / keep reservation and attendance
    APPROVED --> APPROVED: HR corrects / revise used days, slots and attendance
```

Pending transitions leave attendance untouched. A holiday change can flag any pending or approved request without changing its status. Reassignment can change the assigned reviewer while either review is pending. The requester cannot review their own request, and the second reviewer must differ from the HR reviewer. On a closed year or ended tenure, an approved reduction restores used days into expired balance.

## Permissions and who approves

| Role          | Leave permissions from `permissions.ts`                                                                                                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMPLOYEE`    | `leave:read`, `leave:apply`. Own reads, submission and pending withdrawal.                                                                                                                                      |
| `MANAGER`     | Employee permissions plus `leave:approve_manager`. Assigned stage-two decisions and future cancellations.                                                                                                       |
| `HR_ADMIN`    | Employee permissions plus `leave:approve_hr` and `leave:policy_write`. HR review, reassignment, corrections, future cancellations and rollover. `holidays:manage` separately authorizes public holiday changes. |
| `SUPER_ADMIN` | All permissions, including both review stages and `holidays:manage`. Self-review and two-reviewer separation still apply.                                                                                       |

An unauthorized service write throws `ForbiddenError` before it commits any changes. The Server Action returns `{ ok: false, error }`, the same failure result used by Departments, Employees and Attendance.

| Requester or reporting setup     | Approval path                                                                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The only `HR_ADMIN` applies      | Another eligible stage-one reviewer must act. An active Super Admin can do it. With no other stage-one reviewer, it stays in `PENDING_HR`. The requester can withdraw it. A Manager cannot perform the HR stage. |
| A `SUPER_ADMIN` applies          | Another HR Admin or Super Admin must do stage one. Stage two needs a different eligible assigned reviewer or another Super Admin acting within reviewer separation.                                              |
| A department head has no manager | The employee cannot be their own fallback. After HR review, HR sees **Needs a second reviewer** and can assign an eligible person. An eligible Super Admin can also override stage two.                          |
| The direct manager has no login  | Try the eligible department head. If none can act, leave the assignment unset and surface it after HR review.                                                                                                    |

## Notifications

These are proposed recipients if Leave notifications are added. The current app updates the queues and My Leave. It does not dispatch Leave notifications.

| Event                                                | Intended recipient | Exclude from notification                                      |
| ---------------------------------------------------- | ------------------ | -------------------------------------------------------------- |
| Submitted or returned to HR review                   | HR reviewers       | Submission reason, proof and attachments                       |
| Sent to stage two or reassigned                      | Assigned reviewer  | Submission reason, HR comments, proof and attachments          |
| Approved, rejected, cancelled or corrected           | Requester          | Internal reviewer comments, reason and proof text, attachments |
| Calendar recalculation flagged or assignment missing | HR reviewers       | Request reasons, proof and attachments                         |

## Known gaps

- There is no delegation or escalation for a request with no eligible first reviewer. It remains pending and can be withdrawn. The reassignment queue covers missing or ineligible **second** reviewers after HR review.
- HR can adjust a balance through a specific leave request correction, including reductions in a closed year. There is no general balance-editing action. For an unresolved discrepancy outside a request, record the evidence and escalate to the database owner for an audited reconciliation. An existing carry-forward credit can block rollover until reconciled.
- HR-stage Super Admin actions are audited with the actor and HR decision. The `override` boolean identifies stage-two override only.
- Team calendar, company leave reporting, notifications, scheduled rollover, Comp-Off, unpaid leave, automatic late penalties and rotating rosters are deferred.

## Open questions

| Open question                                                         | Recommended default                                                                                      |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| How should a site with a lone HR reviewer handle that person's leave? | Keep reviewer separation and designate another authorized first reviewer before it is needed.            |
| How should HR resolve a discrepancy outside a request?                | Use a read-only reconciliation report first. Keep general adjustments as a separate audited operation.   |
| Should rollover run automatically?                                    | Keep the HR preview and explicit run until balance reconciliation and an operational owner are in place. |
| What should a future notification contain?                            | Use status and a link to the access-controlled screen.                                                   |

For a closed-year correction, go to **HR Leave Reviews → Cancellations and corrections**, open **Correct request**, and shorten or void the approved request. Enter a reason. A reduction decreases used days and increases expired days for that closed year. It does not create a credit in the next year.

## Leave data model

```mermaid
erDiagram
    EMPLOYEE ||--o{ LEAVE_REQUEST : requests
    EMPLOYEE o|--o{ LEAVE_REQUEST : assigned_reviewer
    USER o|--o{ LEAVE_REQUEST : hr_review
    USER o|--o{ LEAVE_REQUEST : manager_review
    LEAVE_REQUEST ||--o{ LEAVE_REQUEST_SLOT : owns
    EMPLOYEE ||--o{ LEAVE_BALANCE : holds
    EMPLOYEE ||--o{ LEAVE_LEDGER_ENTRY : posts
    USER o|--o{ LEAVE_LEDGER_ENTRY : actor
    USER o|--o{ LEAVE_POLICY_CONFIG : editor
    LEAVE_REQUEST {
        string id PK
        string employeeId FK
        string assignedApproverId FK
        string hrReviewerId FK
        string managerReviewerId FK
        enum status
        enum leaveType
        enum durationType
        date startDate
        date endDate
        decimal totalDays
        string reason
        string attachmentUrl
        datetime hrReviewedAt
        string hrComment
        datetime managerReviewedAt
        string managerComment
        datetime cancelledAt
        string cancellationReason
        boolean recalculationRequired
        datetime createdAt
        datetime updatedAt
    }
    LEAVE_REQUEST_SLOT {
        string id PK
        string requestId FK
        string employeeId FK
        date date
        enum half
        boolean isWorkingDay
        datetime releasedAt
    }
    LEAVE_BALANCE {
        string id PK
        string employeeId FK
        int leaveYear
        enum leaveType
        decimal entitled
        decimal carriedForward
        decimal accrued
        decimal used
        decimal pending
        decimal expired
        datetime updatedAt
    }
    LEAVE_LEDGER_ENTRY {
        string id PK
        string employeeId FK
        string actorId FK
        int leaveYear
        enum leaveType
        enum entryType
        decimal delta
        decimal balanceAfter
        decimal requestDays
        string referenceType
        string referenceId
        date expiresAt
        string reason
        json openingBalance
        datetime createdAt
    }
    LEAVE_POLICY_CONFIG {
        string id PK
        int leaveYear UK
        string updatedById FK
        decimal sickAnnualQuota
        decimal casualAnnualQuota
        decimal earnedMonthlyAccrual
        decimal earnedMaxCarryForward
        int compOffValidityDays
        int sickProofThresholdDays
        int maxBackdatedDays
        int minNoticeDays
        int defaultGraceMinutes
        datetime updatedAt
    }
    PUBLIC_HOLIDAY {
        string id PK
        string name
        date date UK
        int year
        boolean isLunar
        boolean isActive
        string notes
        datetime createdAt
        datetime updatedAt
    }
```

The slot foreign key pairs `(requestId, employeeId)`. Balances are unique per employee, year and type. Ledger references identify events by type, ID, entry type, leave type and year. Holiday, policy-year, attendance and ledger reference matches use application keys without direct foreign keys between these tables. The rollover closure marker lives in `AuditLog`.

`reconcileLeaveBalances` gives HR Admin and Super Admin a read-only service report of materialized available balances against opening entries and following ledger deltas. It reports mismatches and ledger groups with no balance row. It does not compare offsetting column changes or expose a new screen. See the [rule-to-test matrix and database audit](LEAVE-AUDIT.md).
