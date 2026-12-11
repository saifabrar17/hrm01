import { cache } from "react";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";
import { hasPermission, type Permission } from "@/modules/auth/permissions";
import type { AuthUser } from "@/modules/auth/scope";
import {
  SESSION_COOKIE_NAME,
  validateSession,
  type ValidatedSession,
} from "@/modules/auth/session";

export const getCurrentSession = cache(
  async (): Promise<ValidatedSession | null> => {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!rawToken) {
      return null;
    }
    await io();
    return validateSession(rawToken);
  },
);

export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const session = await getCurrentSession();
  return session?.user ?? null;
});

/**
 * Authorizes a user in Server Actions and services.
 * Throws UnauthorizedError if no valid session exists.
 */
export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    throw new UnauthorizedError();
  }
  return user;
}

/**
 * Authorizes a user in Server Components, redirecting to /login if unauthenticated.
 */
export async function requirePageUser(nextPath?: string): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    const target = nextPath
      ? `/login?next=${encodeURIComponent(nextPath)}`
      : "/login";
    redirect(target);
  }
  return user;
}

/**
 * Enforces RBAC permission in Server Actions and services.
 * Throws UnauthorizedError if unauthenticated, or ForbiddenError (403) if denied.
 */
export async function requirePermission(
  permission: Permission,
): Promise<AuthUser> {
  const user = await requireUser();
  if (!hasPermission(user.role, permission)) {
    throw new ForbiddenError();
  }
  return user;
}
