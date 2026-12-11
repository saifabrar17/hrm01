-- PostgreSQL requires newly added enum values to be committed before use.
ALTER TYPE "LedgerEntryType" ADD VALUE 'OPENING_BALANCE';
ALTER TYPE "LedgerEntryType" ADD VALUE 'LEAVE_RESERVE';
ALTER TYPE "LedgerEntryType" ADD VALUE 'LEAVE_RELEASE';
