// @vitest-environment node
import { randomUUID } from "node:crypto";
import { Role } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { EmailSender } from "@/lib/email";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import * as passwordMod from "@/modules/auth/password";
import {
  authenticateUser,
  changeUserPassword,
  logoutUserSession,
  requestPasswordReset,
  resetPasswordWithToken,
} from "@/modules/auth/service";
import { createSessionRecord, validateSession } from "@/modules/auth/session";

const prisma = getTestPrisma();
const runId = randomUUID().slice(0, 8);

describe("auth service integration (Neon test branch)", () => {
  let userId: string;
  const email = `svc.${runId}@test.local`;

  beforeAll(async () => {
    const passwordHash = await passwordMod.hashPassword("initial-password-123");
    const user = await prisma.user.create({
      data: {
        email,
        emailNormalized: email,
        passwordHash,
        role: Role.EMPLOYEE,
        isActive: true,
      },
    });
    userId = user.id;
  });

  afterAll(async () => {
    if (userId) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ actorId: userId }, { entityId: "unknown" }],
        },
      });
      await prisma.user.delete({ where: { id: userId } });
    }
    await prisma.$disconnect();
  });

  it("authenticates valid credentials, runs dummy hash on unknown email, and logs without secrets", async () => {
    const ok = await authenticateUser(
      { email, password: "initial-password-123", next: "//evil.com" },
      prisma,
    );
    expect(ok).toEqual({
      ok: true,
      data: { userId, redirectTo: "/dashboard" },
    });

    const verifySpy = vi.spyOn(passwordMod, "verifyPassword");
    const unknownPassword = "super-secret-attempt";
    const missing = await authenticateUser(
      { email: `missing.${runId}@test.local`, password: unknownPassword },
      prisma,
    );
    expect(missing).toEqual({ ok: false, error: "Invalid email or password" });
    expect(verifySpy).toHaveBeenCalledWith(
      unknownPassword,
      passwordMod.DUMMY_BCRYPT_HASH,
    );
    verifySpy.mockRestore();

    const failedLog = await prisma.auditLog.findFirst({
      where: { entityId: "unknown", action: "AUTH_LOGIN_FAILED" },
      orderBy: { createdAt: "desc" },
    });
    expect(failedLog).not.toBeNull();
    expect(JSON.stringify(failedLog?.afterJson ?? {})).not.toContain(
      unknownPassword,
    );
  });

  it("returns identical forgot-password response, enforces 30m expiry & single-use, and revokes all sessions", async () => {
    let capturedResetUrl = "";
    const mockSender: EmailSender = {
      sendPasswordResetEmail: vi.fn(async ({ resetUrl }) => {
        capturedResetUrl = resetUrl;
      }),
    };

    const baseTime = new Date("2026-06-01T10:00:00.000Z");
    const existingRes = await requestPasswordReset(
      { email, appOrigin: "http://localhost:3000" },
      prisma,
      mockSender,
      baseTime,
    );
    const missingRes = await requestPasswordReset(
      {
        email: `nonexistent.${runId}@test.local`,
        appOrigin: "http://localhost:3000",
      },
      prisma,
      mockSender,
      baseTime,
    );
    expect(existingRes).toEqual(missingRes);

    expect(capturedResetUrl).toContain("/reset-password?token=");
    const token = new URL(capturedResetUrl).searchParams.get("token")!;

    const activeSession = await createSessionRecord(userId, {}, prisma);

    // Expired after 31 minutes (> 30m TTL)
    const expiredTime = new Date(baseTime.getTime() + 31 * 60 * 1000);
    const expiredResult = await resetPasswordWithToken(
      { token, newPassword: "new-password-456" },
      prisma,
      expiredTime,
    );
    expect(expiredResult).toEqual({
      ok: false,
      error: "Invalid or expired reset link.",
    });

    // Valid within 10 minutes -> resets password and revokes all sessions
    const validTime = new Date(baseTime.getTime() + 10 * 60 * 1000);
    const resetResult = await resetPasswordWithToken(
      { token, newPassword: "new-password-456" },
      prisma,
      validTime,
    );
    expect(resetResult).toEqual({ ok: true });
    await expect(
      validateSession(activeSession.rawToken, prisma),
    ).resolves.toBeNull();

    // Reuse must be rejected
    const reuseResult = await resetPasswordWithToken(
      { token, newPassword: "another-password-789" },
      prisma,
      validTime,
    );
    expect(reuseResult).toEqual({
      ok: false,
      error: "Invalid or expired reset link.",
    });

    // Ensure raw reset token never leaked into audit logs
    const resetLogs = await prisma.auditLog.findMany({
      where: {
        actorId: userId,
        action: {
          in: [
            "AUTH_PASSWORD_RESET_REQUESTED",
            "AUTH_PASSWORD_RESET_COMPLETED",
          ],
        },
      },
    });
    expect(resetLogs.length).toBeGreaterThanOrEqual(2);
    for (const log of resetLogs) {
      expect(JSON.stringify(log.afterJson ?? {})).not.toContain(token);
    }
  });

  it("revokes other sessions on password change, logs logout, and records all AUTH_* actions", async () => {
    const s1 = await createSessionRecord(userId, {}, prisma);
    const s2 = await createSessionRecord(userId, {}, prisma);

    const changed = await changeUserPassword(
      {
        userId,
        currentSessionId: s1.sessionId,
        currentPassword: "new-password-456",
        newPassword: "updated-password-999",
      },
      prisma,
    );
    expect(changed).toEqual({ ok: true });

    await expect(validateSession(s1.rawToken, prisma)).resolves.not.toBeNull();
    await expect(validateSession(s2.rawToken, prisma)).resolves.toBeNull();

    await logoutUserSession({ rawToken: s1.rawToken, userId }, prisma);

    const actions = await prisma.auditLog.findMany({
      where: {
        OR: [{ actorId: userId }, { entityId: "unknown" }],
      },
      select: { action: true },
    });
    const actionSet = new Set(actions.map((a) => a.action));
    expect(actionSet.has("AUTH_LOGIN_SUCCESS")).toBe(true);
    expect(actionSet.has("AUTH_LOGIN_FAILED")).toBe(true);
    expect(actionSet.has("AUTH_LOGOUT")).toBe(true);
    expect(actionSet.has("AUTH_PASSWORD_CHANGED")).toBe(true);
    expect(actionSet.has("AUTH_PASSWORD_RESET_REQUESTED")).toBe(true);
    expect(actionSet.has("AUTH_PASSWORD_RESET_COMPLETED")).toBe(true);
  });
});
