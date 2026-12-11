BEGIN;

-- Existing requests have no calendar snapshot from which to recover their exact slots.
LOCK TABLE "LeaveRequest" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM "LeaveRequest") THEN
        RAISE EXCEPTION 'Existing leave requests must be reconciled to historical slots before this migration';
    END IF;
END $$;

ALTER TABLE "LeaveRequest" DROP CONSTRAINT "LeaveRequest_single_year_chk";
CREATE UNIQUE INDEX "LeaveRequest_id_employeeId_key" ON "LeaveRequest"("id", "employeeId");

CREATE TYPE "LeaveHalfDay" AS ENUM ('FIRST_HALF', 'SECOND_HALF');

CREATE TABLE "LeaveRequestSlot" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "half" "LeaveHalfDay" NOT NULL,
    "isWorkingDay" BOOLEAN NOT NULL,
    "releasedAt" TIMESTAMP(3),
    CONSTRAINT "LeaveRequestSlot_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LeaveRequestSlot_requestId_employeeId_fkey"
        FOREIGN KEY ("requestId", "employeeId")
        REFERENCES "LeaveRequest"("id", "employeeId") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "LeaveRequestSlot_requestId_date_half_key"
    ON "LeaveRequestSlot"("requestId", "date", "half");

CREATE UNIQUE INDEX "LeaveRequestSlot_occupied_key"
    ON "LeaveRequestSlot"("employeeId", "date", "half") WHERE "releasedAt" IS NULL;

ALTER TABLE "LeavePolicyConfig"
    ADD COLUMN "maxBackdatedDays" INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN "minNoticeDays" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "LeavePolicyConfig_notice_values_chk"
        CHECK ("maxBackdatedDays" >= 0 AND "minNoticeDays" >= 0);

ALTER TABLE "LeaveBalance"
    ADD CONSTRAINT "LeaveBalance_available_chk"
        CHECK ("entitled" + "carriedForward" + "accrued" - "used" - "pending" - "expired" >= 0);

-- Available balance can be larger than any individual balance column.
ALTER TABLE "LeaveLedgerEntry"
    ADD COLUMN "openingBalance" JSONB,
    ADD COLUMN "requestDays" DECIMAL(5, 2),
    ALTER COLUMN "delta" TYPE DECIMAL(6, 2),
    ALTER COLUMN "balanceAfter" TYPE DECIMAL(6, 2);

WITH opening AS (
    SELECT *,
        "entitled" + "carriedForward" + "accrued" - "used" - "pending" - "expired" AS available
    FROM "LeaveBalance"
)
INSERT INTO "LeaveLedgerEntry" (
    "id", "employeeId", "leaveYear", "leaveType", "entryType", "delta",
    "balanceAfter", "referenceType", "referenceId", "openingBalance"
)
SELECT 'opening:' || "id", "employeeId", "leaveYear", "leaveType", 'OPENING_BALANCE',
    available, available, 'BALANCE_OPENING', "id",
    jsonb_build_object(
        'entitled', "entitled"::text,
        'carriedForward', "carriedForward"::text,
        'accrued', "accrued"::text,
        'used', "used"::text,
        'pending', "pending"::text,
        'expired', "expired"::text
    )
FROM opening
ON CONFLICT ("referenceType", "referenceId", "entryType", "leaveType", "leaveYear") DO NOTHING;

COMMIT;
