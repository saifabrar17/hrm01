import { EmployeeStatus, type Prisma } from "@prisma/client";
import { truncateEmailForAudit, writeAuditLog } from "@/lib/audit";
import {
  emailSender,
  trySendPasswordLink,
  type EmailSender,
} from "@/lib/email";
import { prisma } from "@/lib/prisma";
import { allowAuthAttempt } from "@/modules/auth/rate-limit";
import {
  DUMMY_BCRYPT_HASH,
  hashPassword,
  verifyPassword,
} from "@/modules/auth/password";
import { sanitizeRedirectPath } from "@/modules/auth/schemas";
import {
  createSessionRecord,
  generateSessionToken,
  hashToken,
  revokeAllUserSessions,
  revokeSession,
  type SessionMeta,
} from "@/modules/auth/session";

const GENERIC_LOGIN_ERROR = "Invalid email or password";
const INVALID_RESET_LINK = "Invalid or expired reset link.";
const RESET_CONFIRMATION = {
  ok: true,
  message:
    "If an account exists for that email, a password reset link has been sent.",
} as const;
const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000; // 30 minutes
const activeAccount: Prisma.UserWhereInput = {
  isActive: true,
  OR: [{ employee: null }, { employee: { status: EmployeeStatus.ACTIVE } }],
};

export type AuthActionResult<T = undefined> =
  | (T extends undefined ? { ok: true } : { ok: true; data: T })
  | { ok: false; error: string };

export async function authenticateUser(
  input: {
    email: string;
    password: string;
    next?: string;
    ipAddress?: string | null;
    session?: SessionMeta;
  },
  client = prisma,
): Promise<
  AuthActionResult<{
    userId: string;
    redirectTo: string;
    sessionToken?: string;
  }>
> {
  const emailNormalized = input.email.trim().toLowerCase();
  if (
    !(await allowAuthAttempt(client, "login", emailNormalized, input.ipAddress))
  ) {
    return { ok: false, error: GENERIC_LOGIN_ERROR };
  }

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

  return client.$transaction(async (tx) => {
    const authenticated = await tx.user.updateMany({
      where: {
        id: user.id,
        emailNormalized,
        passwordHash: user.passwordHash,
        ...activeAccount,
      },
      data: { lastLoginAt: new Date() },
    });
    if (authenticated.count === 0) {
      return { ok: false, error: GENERIC_LOGIN_ERROR };
    }
    await tx.authRateLimit.deleteMany({
      where: { key: hashToken(`login:email:${emailNormalized}`) },
    });

    await writeAuditLog(
      {
        actorId: user.id,
        action: "AUTH_LOGIN_SUCCESS",
        entityType: "User",
        entityId: user.id,
        ipAddress: input.ipAddress,
      },
      tx,
    );

    const session = input.session
      ? await createSessionRecord(user.id, input.session, tx)
      : null;
    return {
      ok: true,
      data: {
        userId: user.id,
        redirectTo: sanitizeRedirectPath(input.next, "/dashboard"),
        ...(session ? { sessionToken: session.rawToken } : {}),
      },
    };
  });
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

  return client.$transaction(async (tx) => {
    const updated = await tx.user.updateMany({
      where: { id: user.id, passwordHash: user.passwordHash, ...activeAccount },
      data: {
        passwordHash: newHash,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      },
    });
    if (updated.count === 0) {
      return { ok: false, error: "Current password is incorrect." };
    }

    await revokeAllUserSessions(user.id, input.currentSessionId, tx);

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
    return { ok: true };
  });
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
  if (
    !(await allowAuthAttempt(client, "reset", emailNormalized, input.ipAddress))
  ) {
    return RESET_CONFIRMATION;
  }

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

    const issued = await client.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: user.id, emailNormalized, ...activeAccount },
        data: {
          passwordResetTokenHash: tokenHash,
          passwordResetExpiresAt: expiresAt,
        },
      });
      if (updated.count === 0) {
        return false;
      }

      await writeAuditLog(
        {
          actorId: user.id,
          action: "AUTH_PASSWORD_RESET_REQUESTED",
          entityType: "User",
          entityId: user.id,
          ipAddress: input.ipAddress,
        },
        tx,
      );
      return true;
    });
    if (issued) {
      await trySendPasswordLink(sender, user.email, rawToken, input.appOrigin);
    }
  }

  return RESET_CONFIRMATION;
}

export async function resetPasswordWithToken(
  input: {
    token: string;
    newPassword: string;
    ipAddress?: string | null;
  },
  client = prisma,
  now?: Date,
): Promise<AuthActionResult> {
  const tokenHash = hashToken(input.token);

  const user = await client.user.findFirst({
    where: {
      passwordResetTokenHash: tokenHash,
      passwordResetExpiresAt: { gt: now ?? new Date() },
      ...activeAccount,
    },
    select: { id: true },
  });

  if (!user) {
    return { ok: false, error: INVALID_RESET_LINK };
  }

  const newHash = await hashPassword(input.newPassword);

  return client.$transaction(async (tx) => {
    const consumedAt = now ?? new Date();
    const consumed = await tx.user.updateMany({
      where: {
        id: user.id,
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { gt: consumedAt },
        ...activeAccount,
      },
      data: {
        passwordHash: newHash,
        passwordResetTokenHash: null,
        passwordResetExpiresAt: null,
      },
    });
    if (consumed.count === 0) {
      return { ok: false, error: INVALID_RESET_LINK };
    }

    await revokeAllUserSessions(user.id, undefined, tx, consumedAt);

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
    return { ok: true };
  });
}
