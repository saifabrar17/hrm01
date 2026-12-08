<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Auth & Security

- Custom session auth backed by the Session table: random token in an httpOnly, Secure, SameSite=Lax cookie; only the SHA-256 hash is stored in the database
- Authorization is enforced in a server-side data access layer (requireUser, requirePermission), never only in middleware/proxy or the UI
- Roles map to permissions in one file (src/modules/auth/permissions.ts); no scattered role checks
- Login errors are generic ("Invalid email or password"); never reveal whether an email exists
- Never log passwords, tokens or reset links in production
