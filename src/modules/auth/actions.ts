"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getCurrentSession, requireUser } from "@/modules/auth/dal";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
} from "@/modules/auth/schemas";
import {
  authenticateUser,
  changeUserPassword,
  logoutUserSession,
  requestPasswordReset,
  resetPasswordWithToken,
} from "@/modules/auth/service";
import {
  clearSessionCookie,
  setSessionCookie,
  SESSION_COOKIE_NAME,
} from "@/modules/auth/session";

export interface FormActionState {
  error?: string;
  success?: string;
}

async function getRequestMeta(): Promise<{
  ipAddress: string | null;
  userAgent: string | null;
  origin: string;
}> {
  const h = await headers();
  const trustedIpHeader = process.env.TRUSTED_CLIENT_IP_HEADER;
  const ipAddress = trustedIpHeader
    ? (h.get(trustedIpHeader)?.trim() ?? null)
    : null;
  const userAgent = h.get("user-agent");
  const host = h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? "http";
  return { ipAddress, userAgent, origin: `${proto}://${host}` };
}

export async function loginAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });

  if (!parsed.success) {
    return { error: "Invalid email or password" };
  }

  const meta = await getRequestMeta();
  const result = await authenticateUser({
    email: parsed.data.email,
    password: parsed.data.password,
    next: parsed.data.next,
    ipAddress: meta.ipAddress,
    session: { ipAddress: meta.ipAddress, userAgent: meta.userAgent },
  });

  if (!result.ok) {
    return { error: result.error };
  }

  if (!result.data.sessionToken) {
    return { error: "Invalid email or password" };
  }
  await setSessionCookie(result.data.sessionToken);

  redirect(result.data.redirectTo);
}

export async function logoutAction(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = await getCurrentSession();
  const meta = await getRequestMeta();

  await logoutUserSession({
    rawToken,
    userId: session?.user.id ?? null,
    ipAddress: meta.ipAddress,
  });

  await clearSessionCookie();
  redirect("/login");
}

export async function changePasswordAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const user = await requireUser();
  const session = await getCurrentSession();

  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid password input.",
    };
  }

  const meta = await getRequestMeta();
  const result = await changeUserPassword({
    userId: user.id,
    currentSessionId: session?.sessionId,
    currentPassword: parsed.data.currentPassword,
    newPassword: parsed.data.newPassword,
    ipAddress: meta.ipAddress,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  return {
    success: "Password updated. Other active sessions have been signed out.",
  };
}

export async function requestPasswordResetAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = forgotPasswordSchema.safeParse({
    email: formData.get("email"),
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Enter a valid email." };
  }

  const meta = await getRequestMeta();
  const result = await requestPasswordReset({
    email: parsed.data.email,
    appOrigin: meta.origin,
    ipAddress: meta.ipAddress,
  });

  return { success: result.message };
}

export async function resetPasswordAction(
  _prevState: FormActionState,
  formData: FormData,
): Promise<FormActionState> {
  const parsed = resetPasswordSchema.safeParse({
    token: formData.get("token"),
    newPassword: formData.get("newPassword"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Invalid reset request.",
    };
  }

  const meta = await getRequestMeta();
  const result = await resetPasswordWithToken({
    token: parsed.data.token,
    newPassword: parsed.data.newPassword,
    ipAddress: meta.ipAddress,
  });

  if (!result.ok) {
    return { error: result.error };
  }

  return {
    success:
      "Password has been reset. You can now sign in with your new password.",
  };
}
