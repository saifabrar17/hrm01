# Leave audit

This matrix maps implemented rules and expected protections to one named test per row. A named test may be listed against multiple rules when its assertions cover each. **Not covered** means there is no dedicated verification of the stated rule.

Verification output is available for [lint, formatting, type checking and timezone tests](LEAVE-AUDIT-STATIC-OUTPUT.txt), the [full-suite runs](LEAVE-AUDIT-TEST-OUTPUT.txt), the [repeat runs](LEAVE-AUDIT-REPEAT-OUTPUT.txt), the [complete run with final fixtures](LEAVE-AUDIT-FINAL-OUTPUT.txt), [Playwright](LEAVE-AUDIT-E2E-OUTPUT.txt), and [database safety](LEAVE-AUDIT-DATABASE-OUTPUT.txt).

The two clean full-suite runs passed 224 and 226 tests. The final run includes separate weekend and holiday cancellation fixtures. Playwright passed all 17 browser tests, and the New York timezone run passed all 39 Attendance unit tests. Earlier output retains the fixture failures and the transaction-start timeout. Test reset tokens are redacted in the saved logs.

| Rule                                                                                | Test file                              | Named test or finding                                                                                        |
| ----------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Dhaka date changes at 18:00 UTC                                                     | `attendance/time.test.ts`              | converts UTC instants across the Asia/Dhaka midnight boundary (18:00 UTC)                                    |
| Dhaka day, month and year arithmetic is independent of host DST                     | `attendance/time.test.ts`              | maintains fixed UTC+6 offset on US/EU DST transition dates (DST-free Asia/Dhaka)                             |
| Casual Leave excludes weekends and holidays                                         | `leave/counting.test.ts`               | skips holidays and weekends for CASUAL                                                                       |
| Earned Leave excludes weekends and holidays                                         | `leave/counting.test.ts`               | skips holidays and weekends for EARNED                                                                       |
| Sick Leave counts interior off-days                                                 | `leave/counting.test.ts`               | counts both halves of off-days inside one Sick Leave request                                                 |
| Sick Leave excludes leading and trailing off-days                                   | `leave/counting.test.ts`               | excludes leading and trailing off-days from Sick Leave                                                       |
| Separate requests cannot sandwich an off-day                                        | `leave/counting.test.ts`               | does not sandwich off-days across separate Sick Leave requests                                               |
| First half occupies one working slot                                                | `leave/counting.test.ts`               | creates only the requested FIRST_HALF slot                                                                   |
| Second half occupies one working slot                                               | `leave/counting.test.ts`               | creates only the requested SECOND_HALF slot                                                                  |
| Half-day on a holiday is invalid                                                    | `leave/counting.test.ts`               | rejects a half-day on a holiday                                                                              |
| Half-day range must be a single date                                                | `leave/counting.test.ts`               | rejects a multi-date half-day request                                                                        |
| A request must span at most two adjacent years                                      | `leave/counting.test.ts`               | rejects leave spanning more than two adjacent years                                                          |
| Joining month cutoff and half-day rounding                                          | `leave/entitlements.test.ts`           | pro-rates the joining month using the 15th cutoff and rounds to half-days                                    |
| Confirmation on the first counts a fully completed month                            | `leave/entitlements.test.ts`           | accrues only full confirmed months within the tenure at the Dhaka month boundary                             |
| Mid-month confirmation excludes that month                                          | `leave/entitlements.test.ts`           | accrues only full confirmed months within the tenure at the Dhaka month boundary                             |
| A tenure ending before month-end does not earn that month                           | `leave/entitlements.test.ts`           | accrues only full confirmed months within the tenure at the Dhaka month boundary                             |
| Unconfirmed probation earns nothing                                                 | `leave/entitlements.test.ts`           | accrues only full confirmed months within the tenure at the Dhaka month boundary                             |
| Missing current-year balance is initialized                                         | `leave/foundation.integration.test.ts` | initializes a missing balance and credits each eligible month once across concurrent reads                   |
| Earned Leave catches up missed months with one posting per employee and month       | `leave/foundation.integration.test.ts` | initializes a missing balance and credits each eligible month once across concurrent reads                   |
| Opening baseline is used when reconciling available leave                           | `leave/foundation.integration.test.ts` | reports injected available balance drift from the opening baseline without repairing it                      |
| An imported positive accrued opening snapshot suppresses already accounted months   | `leave/entitlements.test.ts`           | does not re-credit completed months covered by a positive imported opening accrual                           |
| Hire and rehire post new tenure grants                                              | `employees/write.integration.test.ts`  | grants pro-rata leave, settles requests and balances at exit, and starts the rehire with fresh entitlement   |
| Rehire preserves prior history without restoring unused days                        | `employees/write.integration.test.ts`  | grants pro-rata leave, settles requests and balances at exit, and starts the rehire with fresh entitlement   |
| No accrual across an inactive gap between tenures                                   | `leave/entitlements.test.ts`           | does not accrue through an inactive gap between permanent tenures                                            |
| Submit reserves pending in each charged year                                        | `leave/foundation.integration.test.ts` | posts reservations, deductions and restoration to each date's own year                                       |
| Distinct-date races cannot overspend                                                | `leave/foundation.integration.test.ts` | prevents concurrent submissions for different dates from overspending                                        |
| Same half cannot be occupied across leave types                                     | `leave/foundation.integration.test.ts` | accepts opposite halves, rejects a racing same-slot request across leave types, and frees rejected slots     |
| Opposite halves can coexist                                                         | `leave/foundation.integration.test.ts` | accepts opposite halves, rejects a racing same-slot request across leave types, and frees rejected slots     |
| Unfunded January rolls back a December–January request                              | `leave/foundation.integration.test.ts` | rolls back the whole request when January is unfunded                                                        |
| Unfunded December rolls back the request when January is funded                     | `leave/foundation.integration.test.ts` | rolls back the whole request when December is unfunded                                                       |
| No charges outside backdating window                                                | `leave/foundation.integration.test.ts` | rejects a date outside the configured backdating window                                                      |
| No request outside the current tenure                                               | `leave/foundation.integration.test.ts` | rejects submission outside the current employment tenure                                                     |
| Configurable minimum notice                                                         | `leave/foundation.integration.test.ts` | enforces the current policy's minimum notice days                                                            |
| Submit retries bounded serialization conflicts                                      | `leave/serialization.test.ts`          | retries submit three times on P2034 and returns a clear conflict                                             |
| HR review precedes stage two                                                        | `leave/foundation.integration.test.ts` | advances through HR and the assigned manager, with only one deduction under a race                           |
| Final approval moves pending to used once                                           | `leave/foundation.integration.test.ts` | advances through HR and the assigned manager, with only one deduction under a race                           |
| Assigned manager scope and rejection of an unrelated manager                        | `leave/foundation.integration.test.ts` | advances through HR and the assigned manager, with only one deduction under a race                           |
| The two reviewer IDs must differ                                                    | `leave/foundation.integration.test.ts` | requires a different reviewer and lets HR reassign a request when stage two is unstaffed                     |
| HR cannot approve their own submission                                              | `leave/foundation.integration.test.ts` | blocks an HR Admin from approving their own leave                                                            |
| Another HR Admin can do stage one                                                   | `leave/foundation.integration.test.ts` | allows other HR admin to perform HR review on an HR Admin's request                                          |
| Super Admin's HR decision records the actor                                         | `leave/foundation.integration.test.ts` | allows Super Admin to perform HR review on an HR Admin's request                                             |
| Explicit stage-one Super Admin override flag                                        | —                                      | Not implemented. The audit row records the actor and HR decision, with `override` reserved for stage two.    |
| Super Admin can override stage two subject to reviewer separation                   | `leave/foundation.integration.test.ts` | requires a different reviewer and lets HR reassign a request when stage two is unstaffed                     |
| HR can assign an eligible second reviewer                                           | `leave/foundation.integration.test.ts` | requires a different reviewer and lets HR reassign a request when stage two is unstaffed                     |
| Missing first reviewer remains pending and requester can withdraw                   | `leave/foundation.integration.test.ts` | keeps an unstaffed HR request pending and allows the requester to withdraw it                                |
| Manager with no usable login falls back to the eligible head                        | `leave/foundation.integration.test.ts` | falls back to the department head when the direct manager has no login                                       |
| Reporting changes preserve eligible assignment                                      | `leave/foundation.integration.test.ts` | preserves an eligible reviewer when an employee changes reporting line                                       |
| Above-threshold Sick Leave requires HR proof confirmation                           | `leave/foundation.integration.test.ts` | requires offline proof for long Sick Leave and releases slots on rejection at either stage                   |
| Rejection releases slots and reservation                                            | `leave/foundation.integration.test.ts` | requires offline proof for long Sick Leave and releases slots on rejection at either stage                   |
| Withdrawal only by requester and releases once                                      | `leave/foundation.integration.test.ts` | limits withdrawal to the requester and releases pending slots once                                           |
| Future cancellation releases approved slots and restores used leave                 | `leave/foundation.integration.test.ts` | combines separately approved halves and reopens the working half after cancellation                          |
| Started leave requires HR correction                                                | `leave/foundation.integration.test.ts` | corrects and then voids started leave without reopening expired tenure balances                              |
| Corrected pending approval returns to HR when its coverage changes                  | `leave/foundation.integration.test.ts` | reopens holiday slots, repeats HR review and posts the revised reservation on approval                       |
| Released slot history survives correction and reoccupation                          | `leave/foundation.integration.test.ts` | reopens holiday slots, repeats HR review and posts the revised reservation on approval                       |
| Corrections after exit return used days to expired                                  | `leave/foundation.integration.test.ts` | corrects and then voids started leave without reopening expired tenure balances                              |
| Shorten, reduce to one half, or void; never extend outside the original date bounds | —                                      | Shortening and voiding are covered above. No dedicated assertions for every allowed and refused date change. |
| A negative balance column is rejected                                               | `leave/foundation.integration.test.ts` | rejects a negative balance column and keeps the row unchanged                                                |
| Ledger request movement is idempotent per request and year                          | `leave/foundation.integration.test.ts` | posts reservations, deductions and restoration to each date's own year                                       |
| Materialized available balance can be reconciled read-only                          | `leave/foundation.integration.test.ts` | reports injected available balance drift from the opening baseline without repairing it                      |
| Drift with equal net availability in two columns                                    | —                                      | Not covered by the available-balance report, which compares net balances only                                |
| Exit cancels pending requests and expires unused days                               | `employees/write.integration.test.ts`  | grants pro-rata leave, settles requests and balances at exit, and starts the rehire with fresh entitlement   |
| Exit clears a pending reviewer assignment                                           | `leave/foundation.integration.test.ts` | clears an assigned pending review when its former manager exits                                              |
| Exit flags approved leave beyond exit                                               | `employees/write.integration.test.ts`  | grants pro-rata leave, settles requests and balances at exit, and starts the rehire with fresh entitlement   |
| Rollover preview projects December accrual without writes                           | `leave/foundation.integration.test.ts` | requires a current rollover preview and transfers capped Earned Leave only once                              |
| Rollover needs a fresh preview                                                      | `leave/foundation.integration.test.ts` | requires a current rollover preview and transfers capped Earned Leave only once                              |
| Rollover is idempotent and applies the cap                                          | `leave/foundation.integration.test.ts` | requires a current rollover preview and transfers capped Earned Leave only once                              |
| Rollover waits for earlier unsettled years                                          | `leave/foundation.integration.test.ts` | blocks rollover while an earlier year has unsettled balances                                                 |
| Rollover transaction rolls back after an injected write failure                     | `leave/foundation.integration.test.ts` | rolls back the entire rollover if its ledger write fails                                                     |
| Holiday changes affect both old and new dates, including originally excluded ones   | `leave/foundation.integration.test.ts` | recomputes unpunched attendance and flags approved and excluded dates when a holiday moves                   |
| Approved full-day leave creates or updates eligible system attendance               | `leave/foundation.integration.test.ts` | recomputes unpunched attendance and flags approved and excluded dates when a holiday moves                   |
| Historical backfill preserves punched and overridden rows                           | `leave/foundation.integration.test.ts` | advances through HR and the assigned manager, with only one deduction under a race                           |
| Both approved working halves block check-in                                         | `leave/foundation.integration.test.ts` | combines separately approved halves and reopens the working half after cancellation                          |
| Remaining first half is available after cancellation of the other half              | `leave/foundation.integration.test.ts` | combines separately approved halves and reopens the working half after cancellation                          |
| Remaining half uses the overnight shift-start date and grace                        | `leave/foundation.integration.test.ts` | uses the overnight shift-start date and its remaining-half grace and duration                                |
| Past correction reclassifies eligible system rows as absent                         | `leave/foundation.integration.test.ts` | corrects and then voids started leave without reopening expired tenure balances                              |
| Cancellation restores weekend precedence                                            | `leave/foundation.integration.test.ts` | reverts cancelled system leave to WEEKEND when the calendar changes                                          |
| Cancellation restores public holiday precedence                                     | `leave/foundation.integration.test.ts` | reverts cancelled system leave to HOLIDAY when the calendar changes                                          |
| Finalization assigns On Leave to an otherwise missing fully approved day            | `leave/foundation.integration.test.ts` | finalizes a missing attendance row as On Leave from approved full coverage                                   |
| Manager payload excludes submission reason and proof details                        | `leave/foundation.integration.test.ts` | advances through HR and the assigned manager, with only one deduction under a race                           |
| Reviewer queues are scoped and return only the safe employee summary                | `leave/foundation.integration.test.ts` | scopes approval reads and returns no sensitive employee fields                                               |
| Leave audit JSON does not contain a raw reason                                      | `leave/foundation.integration.test.ts` | keeps raw leave reasons out of audit JSON                                                                    |
| Notification privacy                                                                | —                                      | No Leave notification dispatcher exists                                                                      |
| Last active Super Admin cannot be deactivated                                       | `employees/admin-guard.test.ts`        | blocks deactivation of the last active Super Admin before writing                                            |
| Last active Super Admin cannot be demoted                                           | `employees/admin-guard.test.ts`        | blocks changing the role of the last active Super Admin before writing                                       |
| Employees see only their own request summaries and safe balance fields              | `leave/foundation.integration.test.ts` | limits My Leave to the requester and returns only request summary fields                                     |

| Rollover preview exposes only the declared result keys | `leave/foundation.integration.test.ts` | requires a current rollover preview and transfers capped Earned Leave only once |
| Reconciliation exposes only the declared report keys | `leave/foundation.integration.test.ts` | reports injected available balance drift from the opening baseline without repairing it |

## Write access coverage

| Check                                                  | Test file                              | Named test                                                                    |
| ------------------------------------------------------ | -------------------------------------- | ----------------------------------------------------------------------------- |
| Submit service denies unauthorized write               | `leave/foundation.integration.test.ts` | denies an unauthorized submit without changing stored leave rows              |
| Submit action returns the forbidden result             | `leave/actions.test.ts`                | returns the forbidden failure for submission before invoking a write          |
| HR review service denies unauthorized write            | `leave/foundation.integration.test.ts` | denies an unauthorized HR review without changing stored leave rows           |
| HR review action returns the forbidden result          | `leave/actions.test.ts`                | returns the forbidden failure for HR review before invoking a write           |
| Manager review service denies unauthorized write       | `leave/foundation.integration.test.ts` | denies an unauthorized manager review without changing stored leave rows      |
| Manager review action returns the forbidden result     | `leave/actions.test.ts`                | returns the forbidden failure for manager review before invoking a write      |
| Assign reviewer service denies unauthorized write      | `leave/foundation.integration.test.ts` | denies an unauthorized assignment without changing stored leave rows          |
| Assign reviewer action returns the forbidden result    | `leave/actions.test.ts`                | returns the forbidden failure for reviewer assignment before invoking a write |
| Cancel or withdraw service denies unauthorized write   | `leave/foundation.integration.test.ts` | denies an unauthorized withdrawal without changing stored leave rows          |
| Cancel or withdraw action returns the forbidden result | `leave/actions.test.ts`                | returns the forbidden failure from the cancellation service                   |
| HR correction service denies unauthorized write        | `leave/foundation.integration.test.ts` | denies an unauthorized correction without changing stored leave rows          |
| HR correction action returns the forbidden result      | `leave/actions.test.ts`                | returns the forbidden failure for correction before invoking a write          |
| Rollover service denies unauthorized write             | `leave/foundation.integration.test.ts` | denies an unauthorized rollover without changing stored leave rows            |
| Rollover action returns the forbidden result           | `leave/actions.test.ts`                | returns the forbidden failure for rollover before invoking a write            |

## Database safety

- `20261210100100_leave_slots_and_opening_balances/migration.sql` locks `LeaveRequest` and rejects a non-empty table before any change. The same transaction drops `LeaveRequest_single_year_chk`, creates the composite foreign key and partial unique index, and adds the policy notice and available-balance checks. The initial migration supplies the ordered-date, positive-days, and nonnegative-column checks. `20261210100400_leave_corrections` replaces the request-level unique index with a history index while keeping occupied-slot uniqueness.
- The populated legacy fixture failed with `Existing leave requests must be reconciled to historical slots before this migration`. The row survived and `LeaveRequestSlot` did not exist afterward.
- `prisma migrate dev --create-only --name leave_audit_probe` generated only `-- This is an empty migration.` The probe was deleted. PostgreSQL still showed `LeaveRequestSlot_occupied_key` with `WHERE ("releasedAt" IS NULL)`.
- The development migration history contains a successfully executed slot migration (`applied_steps_count = 1`). The guard therefore found the table empty when the migration took the lock. The configured test database has no recorded slot migration in `_prisma_migrations`. Its historical pre-migration data cannot be confirmed. The disposable verification databases were created empty and migrated from scratch.

The slot migration's transaction runs these statements:

```sql
LOCK TABLE "LeaveRequest" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "LeaveRequest") THEN
        RAISE EXCEPTION 'Existing leave requests must be reconciled to historical slots before this migration';
    END IF;
END $$;

ALTER TABLE "LeaveRequest" DROP CONSTRAINT "LeaveRequest_single_year_chk";

CREATE UNIQUE INDEX "LeaveRequestSlot_occupied_key"
    ON "LeaveRequestSlot"("employeeId", "date", "half") WHERE "releasedAt" IS NULL;

ALTER TABLE "LeaveBalance"
    ADD CONSTRAINT "LeaveBalance_available_chk"
        CHECK ("entitled" + "carriedForward" + "accrued" - "used" - "pending" - "expired" >= 0);
```

The initial migration retains `LeaveRequest_dates_chk` for ordered dates and positive request days and a separate balance check for nonnegative values in every column. The slot migration also checks both notice settings are nonnegative. The generated probe SQL was exactly:

```sql
-- This is an empty migration.
```

## File inventory

The original Leave phase changed these integration files outside `src/modules/leave`:

- Attendance: `actions.ts`, `leave-coverage.ts`, `service.ts`.
- Employees: `service.ts`, `write.integration.test.ts`.
- Auth: `dal.ts`, `dal.test.ts`, `scope.ts`.

This audit changed `src/modules/employees/service.ts`, added `src/modules/employees/admin-guard.test.ts`, and corrected a fixture in `tests/e2e/employees.spec.ts`. It also updated the five module design documents and added this matrix and verification logs. The existing rollover route was already in the worktree before the audit.
