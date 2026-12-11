ALTER TYPE "LedgerEntryType" ADD VALUE 'LEAVE_CORRECTION';

ALTER TABLE "LeaveRequest" ADD COLUMN "cancellationReason" TEXT;

-- Keep released slot history even when a subsequent correction reopens that half.
-- The employee/date/half partial unique index still protects all occupied slots.
CREATE INDEX "LeaveRequestSlot_requestId_date_half_idx"
    ON "LeaveRequestSlot"("requestId", "date", "half");
DROP INDEX "LeaveRequestSlot_requestId_date_half_key";
