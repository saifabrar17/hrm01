import { NextResponse, type NextRequest } from "next/server";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";
import { SESSION_COOKIE_NAME } from "@/modules/auth/session";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/employees",
  "/departments",
  "/attendance",
  "/leave",
  "/settings",
];

/**
 * Optimistic route protection only: redirects unauthenticated requests
 * missing the session cookie. Real session & RBAC checks happen in dal.ts.
 */
export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const hasSessionCookie = Boolean(
    request.cookies.get(SESSION_COOKIE_NAME)?.value,
  );

  if (!hasSessionCookie) {
    const loginUrl = new URL("/login", request.url);
    const safeNext = sanitizeRedirectPath(`${pathname}${search}`, "/dashboard");
    loginUrl.searchParams.set("next", safeNext);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/employees/:path*",
    "/departments/:path*",
    "/attendance/:path*",
    "/leave/:path*",
    "/settings/:path*",
  ],
};
