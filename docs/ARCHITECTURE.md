# HRM Application Architecture

This document describes the architecture, folder layout, database setup, security boundaries, and engineering conventions for the HRM web application.

---

## 1. Architectural Style: Modular Monolith

The application is built as a **modular monolith** on Next.js (App Router) with TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`).

### Directory Layout

```text
├── docs/
│   ├── PRD.md                  # Product requirements & finalized MVP policies
│   └── ARCHITECTURE.md         # System architecture & technical decisions
├── prisma/
│   └── schema.prisma           # PostgreSQL schema (no hardcoded URL; managed via prisma.config.ts)
├── prisma.config.ts            # Prisma 7 CLI configuration (uses DIRECT_URL for migrations)
├── src/
│   ├── app/                    # Next.js App Router (pages, layouts, thin route handlers)
│   ├── components/
│   │   └── ui/                 # shadcn/ui primitives
│   ├── lib/                    # Shared infrastructure (prisma.ts, env.ts, utils.ts, auth/RBAC)
│   └── modules/                # Feature modules (domain boundaries)
│       ├── auth/
│       ├── employees/
│       ├── departments/
│       ├── attendance/
│       └── leave/
└── tests/
    └── e2e/                    # Playwright end-to-end tests
```

### Inside Each Feature Module (`src/modules/<module>/`)

Each module is self-contained and organized into four layers:

- `schemas.ts` — Zod validation schemas and inferred input/output types.
- `service.ts` — Pure business logic, Prisma queries/transactions, and domain invariants.
- `actions.ts` — Next.js Server Actions (`"use server"`). Every Server Action follows the strict pipeline:
  1. Validate input with `schemas.ts` (Zod).
  2. Authenticate session and enforce role/ownership permissions.
  3. Delegate to `service.ts`.
- `components/` — Module-specific React Server and Client Components (no business logic).

**Dependency Rule:** `app/` and `components/` call `actions.ts` or read-only `service.ts` functions; business logic never lives in React components or Route Handlers. Cross-module calls go through another module's `service.ts` rather than reaching directly into internal helpers.

---

## 2. Database & Prisma 7 + Neon PostgreSQL Setup

- **Provider:** Hosted **Neon PostgreSQL** (no Docker, no local Postgres).
- **Prisma Version:** Prisma 7 (`@prisma/client` + `@prisma/adapter-pg`).
- **Dual Connection Strategy:**
  - **Application Runtime (`src/lib/prisma.ts`):** Uses the **pooled** `DATABASE_URL` (`-pooler` endpoint) with `@prisma/adapter-pg` (`PrismaPg`) and a `globalThis` singleton to prevent connection exhaustion during Next.js development hot-reloads and serverless concurrency spikes.
  - **Prisma CLI (`prisma.config.ts`):** Uses `DIRECT_URL` (unpooled Neon endpoint) for `prisma migrate` and DDL operations, because Neon's PgBouncer transaction pooler does not support migration advisory locks.
- **Environment Security:** `.env` is excluded via `.gitignore` and never committed, read, or printed by tooling; `.env.example` documents required placeholders.

---

## 3. Core Domain & Security Decisions

1. **Role-Based Access Control (RBAC):**
   - Roles: `Super Admin`, `HR Admin`, `Manager`, `Employee`.
   - Salary/compensation fields and sensitive PII (`nid`, `personalPhone`, `homeAddress`) are stripped at the service layer unless the requester is `Super Admin`, `HR Admin`, or the employee viewing their own record.
2. **Employee Lifecycle & Rehire Preservation:**
   - Employee records are **never hard-deleted or soft-deleted**; instead, they use `Active` / `Inactive` status.
   - Offboarding sets the employee to `Inactive` and revokes login sessions. Reactivating a returning employee preserves the account and appends a new `EmploymentHistory` record (`joiningDate`, `exitDate`, etc.).
3. **Monetary Precision:**
   - Salary and allowance fields are stored as exact integers or `Decimal`, never floating-point numbers.
4. **Timezone & Calendar Normalization:**
   - All attendance check-in/out evaluations, shift boundaries (including cross-midnight Shift 3), and leave date calculations operate in `Asia/Dhaka` (`UTC+6`) with Friday–Saturday default weekends (or custom rostered off-days).
5. **Leave & Attendance Integrity:**
   - Leave balances and late-arrival deductions (`1.0` Casual Leave or `LWP` when CL = `0`) are recorded via an immutable ledger so approvals, rejections, regularizations, Comp-Off 15-day expirations, and year-end rollovers (`SL`/`CL` reset to `0`; `EL` capped at `40` days) are fully auditable.

---

## 4. Tooling & Quality Gates

- **Formatting & Linting:** Prettier (`prettier-plugin-tailwindcss`) + ESLint (`eslint-config-next` + `eslint-config-prettier`).
- **Type Checking:** `tsc --noEmit` with `strict: true` and `noUncheckedIndexedAccess: true`.
- **Testing:**
  - **Unit & Integration:** Vitest (`src/**/*.test.{ts,tsx}`) + Testing Library (`jsdom`).
  - **End-to-End:** Playwright (`tests/e2e/`).
- **Definition of Done:** Every change must pass `npm run lint`, `npm run format:check`, `npm run typecheck`, and `npm run test`.
