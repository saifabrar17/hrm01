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
| Correct a request                  | Apply the net change to pending or used days in each affected year and retain the original postings.               |
| Exit forfeiture                    | Move unused days to expired and keep the tenure's grants and used days in the ledger.                               |
| Rollover                           | Close the prior year's unused balance and credit eligible Earned Leave to the next year, up to 40 days by default.  |
| HR adjustment                      | Apply an auditable adjustment that preserves all balance invariants.                                                |

Request movements have an idempotency key per request, event, leave type, and year. Each entry stores both the number of days posted and the change in available days. Approval moves pending to used without changing available days. The opening entry is a reconciliation baseline for any earlier ledger history. The seed script writes the same kind of opening entry for newly seeded balances.

Hire and rehire initialize Sick, Casual, and Earned Leave for the Dhaka calendar year, or the joining year for a future start. Use the policy for that year and initialize missing policy rows from the schema defaults. An employee hired as permanent without a separate confirmation date is eligible from the joining date. Confirmation, balance reads, and valid applications refresh current-year accrual for completed months. Reads and applications initialize missing current-year entitlements for existing active employees. Existing opening balances keep their amounts. For an imported opening balance with positive accrual, treat completed months before its snapshot as already accounted for because the source month entries are unavailable.

Catch up completed months in the prior year when it has an Earned Leave balance and policy and has yet to roll over. This posts December to its own year. On exit, catch up eligible Earned Leave through the effective exit date, limited to completed months. Cancel pending requests, release their reservations and slots, and expire the old tenure's unused balances. Clear assigned reviews from the departing approver and flag approved leave beyond the exit date for HR correction. A same-year rehire receives new pro-rata grants and can accrue Earned Leave only for its new tenure. The balance columns and ledger preserve prior grants, use, and forfeiture.

Run the year-end carry-forward process after settling old-year reservations. Settle the full old-year Earned Leave amount, including both the amount carried forward and the excess that lapses. Use explicit HR corrections for changes to a closed year. Carry-forward automation and manual adjustments are later work.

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

- Every active linked employee with `leave:apply` can submit their own request. Own reads apply to all roles. Managers see assigned approval work and team calendar data within existing scope. HR Admin and Super Admin have company reporting and policy access under their relevant permissions.
- Keep reasons and proof in authorized request records. Audit records capture the actor, state and balance changes, and reason metadata. Notifications exclude reasons and proof.
- My Leave at `/leave` displays the signed-in employee's current Dhaka-year balances and paginated requests, newest first, including rejection and cancellation reasons. HR reviews and assigns reviewers at `/leave/approvals/hr`. Managers review assigned requests at `/leave/approvals`, which also serves as the Super Admin override queue. The attendance backfill migration reconciles eligible full-day leave approved before the integration.
