import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { EmployeeStatus, type Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AuthUser } from "@/modules/auth/scope";

export const SESSION_COOKIE_NAME = "hrm_session";
export const SESSION_IDLE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const SESSION_ABSOLUTE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const SESSION_ABSOLUTE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_REFRESH_THRESHOLD_MS = 3.5 * 24 * 60 * 60 * 1000; // ~3.5 days

export interface SessionMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface ValidatedSession {
  sessionId: string;
  user: AuthUser;
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

/**
 * Creates a Session row in PostgreSQL and returns the raw token (to be stored in the cookie).
 * Separated from cookie setting so tests can exercise session creation without Next.js request context.
 */
export async function createSessionRecord(
  userId: string,
  meta: SessionMeta = {},
  client: Pick<Prisma.TransactionClient, "session"> = prisma,
  now = new Date(),
): Promise<{ sessionId: string; rawToken: string; expiresAt: Date }> {
  const rawToken = generateSessionToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(now.getTime() + SESSION_IDLE_TTL_MS);

  const session = await client.session.create({
    data: {
      userId,
      tokenHash,
      expiresAt,
      createdAt: now,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    },
    select: {
      id: true,
      expiresAt: true,
    },
  });

  return {
    sessionId: session.id,
    rawToken,
    expiresAt: session.expiresAt,
  };
}

/**
 * Sets the hrm_session cookie once at login with a fixed 30-day maxAge.
 */
export async function setSessionCookie(rawToken: string): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_ABSOLUTE_MAX_AGE_SECONDS,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE_NAME);
}

/**
 * Creates a session in the database and sets the hrm_session cookie.
 */
export async function createSession(
  userId: string,
  meta: SessionMeta = {},
  client = prisma,
): Promise<{ sessionId: string; expiresAt: Date }> {
  const { sessionId, rawToken, expiresAt } = await createSessionRecord(
    userId,
    meta,
    client,
  );
  await setSessionCookie(rawToken);
  return { sessionId, expiresAt };
}

/**
 * Validates an opaque session token against PostgreSQL.
 * Enforces: not revoked, idle timeout (7d), absolute lifetime (30d), active User, and active Employee.
 * Performs DB-only throttled sliding refresh of Session.expiresAt; never touches cookies.
 */
export async function validateSession(
  rawToken: string,
  client = prisma,
  now = new Date(),
): Promise<ValidatedSession | null> {
  if (!rawToken) {
    return null;
  }

  const tokenHash = hashToken(rawToken);
  const session = await client.session.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      expiresAt: true,
      revokedAt: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true,
          employee: {
            select: {
              id: true,
              status: true,
              departmentId: true,
              managerId: true,
              headedDepartments: {
                select: { id: true },
              },
            },
          },
        },
      },
    },
  });

  if (!session) {
    return null;
  }

  if (session.revokedAt !== null) {
    return null;
  }

  const nowMs = now.getTime();
  const absoluteDeadlineMs =
    session.createdAt.getTime() + SESSION_ABSOLUTE_TTL_MS;

  if (nowMs >= absoluteDeadlineMs) {
    return null;
  }

  if (session.expiresAt.getTime() <= nowMs) {
    return null;
  }

  if (!session.user.isActive) {
    return null;
  }

  if (
    session.user.employee &&
    session.user.employee.status === EmployeeStatus.INACTIVE
  ) {
    return null;
  }

  // DB-only throttled sliding refresh: extend expiresAt only if < 3.5 days remain
  const remainingMs = session.expiresAt.getTime() - nowMs;
  if (remainingMs < SESSION_REFRESH_THRESHOLD_MS) {
    const nextExpiresAtMs = Math.min(
      nowMs + SESSION_IDLE_TTL_MS,
      absoluteDeadlineMs,
    );
    if (nextExpiresAtMs > session.expiresAt.getTime()) {
      await client.session.update({
        where: { id: session.id },
        data: { expiresAt: new Date(nextExpiresAtMs) },
      });
    }
  }

  const employee = session.user.employee;

  return {
    sessionId: session.id,
    user: {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      employeeId: employee?.id ?? null,
      departmentId: employee?.departmentId ?? null,
      managerId: employee?.managerId ?? null,
      headedDepartmentIds: employee
        ? employee.headedDepartments.map((d) => d.id)
        : [],
    },
  };
}

export async function revokeSession(
  rawToken: string,
  client = prisma,
  now = new Date(),
): Promise<void> {
  if (!rawToken) {
    return;
  }

  const tokenHash = hashToken(rawToken);
  await client.session.updateMany({
    where: {
      tokenHash,
      revokedAt: null,
    },
    data: {
      revokedAt: now,
    },
  });
}

export async function revokeAllUserSessions(
  userId: string,
  exceptSessionId?: string,
  client: Pick<Prisma.TransactionClient, "session"> = prisma,
  now = new Date(),
): Promise<number> {
  const result = await client.session.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptSessionId ? { id: { not: exceptSessionId } } : {}),
    },
    data: {
      revokedAt: now,
    },
  });
  return result.count;
}
