import { EmployeeStatus } from "@prisma/client";
import { truncateEmailForAudit, writeAuditLog } from "@/lib/audit";
import { emailSender, type EmailSender } from "@/lib/email";
import { prisma } from "@/lib/prisma";
import {
  DUMMY_BCRYPT_HASH,
  hashPassword,
  verifyPassword,
} from "@/modules/auth/password";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";
import {
  generateSessionToken,
  hashToken,
  revokeAllUserSessions,
  revokeSession,
} from "@/modules/auth/session";

const GENERIC_LOGIN_ERROR = "Invalid email or password";
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes

export type AuthActionResult<T = undefined> =
  | (T extends undefined ? { ok: true } : { ok: true; data: T })
  | { ok: false; error: string };

export async function authenticateUser(
  input: {
    email: string;
    password: string;
    next?: string;
    ipAddress?: string | null;
  },
  client = prisma,
): Promise<AuthActionResult<{ userId: string; redirectTo: string }>> {
  const emailNormalized = input.email.trim().toLowerCase();

  const user = await client.user.findUnique({
    where: { emailNormalized },
    select: {
      id: true,
      passwordHash: true,
      isActive: true,
      employee: {
        select: { status: true },
      },
    },
  });

  if (!user) {
    // Equalize timing when email does not exist
    await verifyPassword(input.password, DUMMY_BCRYPT_HASH);
    await writeAuditLog(
      {
        actorId: null,
        action: "AUTH_LOGIN_FAILED",
        entityType: "User",
        entityId: "unknown",
        afterJson: {
          emailTruncated: truncateEmailForAudit(emailNormalized),
          reasonCode: "USER_NOT_FOUND",
        },
        ipAddress: input.ipAddress,
      },
      client,
    );
    return { ok: false, error: GENERIC_LOGIN_ERROR };
  }

  const isEmployeeInactive =
    user.employee !== null && user.employee.status === EmployeeStatus.INACTIVE;

  if (!user.isActive || isEmployeeInactive) {
    await verifyPassword(input.password, user.passwordHash);
    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_LOGIN_FAILED",
        entityType: "User",
        entityId: user.id,
        afterJson: { reasonCode: "ACCOUNT_INACTIVE" },
        ipAddress: input.ipAddress,
      },
      client,
    );
    return { ok: false, error: GENERIC_LOGIN_ERROR };
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_LOGIN_FAILED",
        entityType: "User",
        entityId: user.id,
        afterJson: { reasonCode: "INVALID_PASSWORD" },
        ipAddress: input.ipAddress,
      },
      client,
    );
    return { ok: false, error: GENERIC_LOGIN_ERROR };
  }

  await client.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  await writeAuditLog(
    {
      actorId: user.id,
      action: "AUTH_LOGIN_SUCCESS",
      entityType: "User",
      entityId: user.id,
      ipAddress: input.ipAddress,
    },
    client,
  );

  return {
    ok: true,
    data: {
      userId: user.id,
      redirectTo: sanitizeRedirectPath(input.next, "/dashboard"),
    },
  };
}

export async function logoutUserSession(
  input: {
    rawToken?: string;
    userId?: string | null;
    ipAddress?: string | null;
  },
  client = prisma,
): Promise<void> {
  if (input.rawToken) {
    await revokeSession(input.rawToken, client);
  }
  if (input.userId) {
    await writeAuditLog(
      {
        actorId: input.userId,
        action: "AUTH_LOGOUT",
        entityType: "User",
        entityId: input.userId,
        ipAddress: input.ipAddress,
      },
      client,
    );
  }
}

export async function changeUserPassword(
  input: {
    userId: string;
    currentSessionId?: string;
    currentPassword: string;
    newPassword: string;
    ipAddress?: string | null;
  },
  client = prisma,
): Promise<AuthActionResult> {
  const user = await client.user.findUnique({
    where: { id: input.userId },
    select: { id: true, passwordHash: true, isActive: true },
  });

  if (!user || !user.isActive) {
    return { ok: false, error: "Account not found or inactive." };
  }

  const matches = await verifyPassword(
    input.currentPassword,
    user.passwordHash,
  );
  if (!matches) {
    return { ok: false, error: "Current password is incorrect." };
  }

  const newHash = await hashPassword(input.newPassword);

  await client.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash: newHash },
    });

    await revokeAllUserSessions(
      user.id,
      input.currentSessionId,
      tx as unknown as typeof prisma,
    );

    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_PASSWORD_CHANGED",
        entityType: "User",
        entityId: user.id,
        ipAddress: input.ipAddress,
      },
      tx,
    );
  });

  return { ok: true };
}

export async function requestPasswordReset(
  input: {
    email: string;
    appOrigin: string;
    ipAddress?: string | null;
  },
  client = prisma,
  sender: EmailSender = emailSender,
  now = new Date(),
): Promise<{ ok: true; message: string }> {
  const emailNormalized = input.email.trim().toLowerCase();

  const user = await client.user.findUnique({
    where: { emailNormalized },
    select: {
      id: true,
      email: true,
      isActive: true,
      employee: { select: { status: true } },
    },
  });

  if (
    user &&
    user.isActive &&
    (!user.employee || user.employee.status === EmployeeStatus.ACTIVE)
  ) {
    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

    await client.user.update({
      where: { id: user.id },
      data: {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: expiresAt,
      },
    });

    const resetUrl = `${input.appOrigin}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sender.sendPasswordResetEmail({
      to: user.email,
      resetUrl,
    });

    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_PASSWORD_RESET_REQUESTED",
        entityType: "User",
        entityId: user.id,
        ipAddress: input.ipAddress,
      },
      client,
    );
  }

  return {
    ok: true,
    message:
      "If an account exists for that email, a password reset link has been sent.",
  };
}

export async function resetPasswordWithToken(
  input: {
    token: string;
    newPassword: string;
    ipAddress?: string | null;
  },
  client = prisma,
  now = new Date(),
): Promise<AuthActionResult> {
  const tokenHash = hashToken(input.token);

  const user = await client.user.findUnique({
    where: { passwordResetTokenHash: tokenHash },
    select: {
      id: true,
      isActive: true,
      passwordResetExpiresAt: true,
    },
  });

  if (
    !user ||
    !user.isActive ||
    !user.passwordResetExpiresAt ||
    user.passwordResetExpiresAt.getTime() <= now.getTime()
  ) {
    return { ok: false, error: "Invalid or expired reset link." };
  }

  const newHash = await hashPassword(input.newPassword);

  await client.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newHash,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      },
    });

    await revokeAllUserSessions(
      user.id,
      undefined,
      tx as unknown as typeof prisma,
      now,
    );

    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_PASSWORD_RESET_COMPLETED",
        entityType: "User",
        entityId: user.id,
        ipAddress: input.ipAddress,
      },
      tx,
    );
  });

  return { ok: true };
}
