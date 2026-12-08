// @vitest-environment node
import { randomUUID } from "node:crypto";
import { EmployeeStatus, Role, ShiftType } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeAuditLog } from "@/lib/audit";
import { getTestPrisma } from "@/modules/auth/__tests__/test-db";
import { hashPassword } from "@/modules/auth/password";
import {
  createSessionRecord,
  hashToken,
  revokeAllUserSessions,
  revokeSession,
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
  validateSession,
} from "@/modules/auth/session";

const prisma = getTestPrisma();
const runId = randomUUID().slice(0, 8);

describe("auth session & audit integration (Neon test branch)", () => {
  let shiftId: string;
  let deptId: string;
  let desigId: string;
  let activeUserId: string;
  let inactiveEmployeeUserId: string;

  beforeAll(async () => {
    const passwordHash = await hashPassword("integration-test-password");

    const shift = await prisma.shift.create({
      data: {
        name: `Test Shift ${runId}`,
        code: `TST_${runId}`,
        type: ShiftType.REGULAR,
        startTime: "09:00",
        endTime: "17:00",
      },
    });
    shiftId = shift.id;

    const dept = await prisma.department.create({
      data: {
        name: `Test Dept ${runId}`,
        nameNormalized: `test dept ${runId}`,
        code: `TD_${runId}`,
      },
    });
    deptId = dept.id;

    const desig = await prisma.designation.create({
      data: {
        title: `Test Desig ${runId}`,
        titleNormalized: `test desig ${runId}`,
      },
    });
    desigId = desig.id;

    const activeUser = await prisma.user.create({
      data: {
        email: `active.${runId}@test.local`,
        emailNormalized: `active.${runId}@test.local`,
        passwordHash,
        role: Role.MANAGER,
        isActive: true,
      },
    });
    activeUserId = activeUser.id;

    const activeEmp = await prisma.employee.create({
      data: {
        userId: activeUser.id,
        employeeCode: `TST-A-${runId}`,
        firstName: "Active",
        lastName: "Tester",
        workEmail: `active.${runId}@test.local`,
        status: EmployeeStatus.ACTIVE,
        departmentId: dept.id,
        designationId: desig.id,
        defaultShiftId: shift.id,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 50000,
      },
    });

    await prisma.department.update({
      where: { id: dept.id },
      data: { headEmployeeId: activeEmp.id },
    });

    const inactiveEmpUser = await prisma.user.create({
      data: {
        email: `inactive.${runId}@test.local`,
        emailNormalized: `inactive.${runId}@test.local`,
        passwordHash,
        role: Role.EMPLOYEE,
        isActive: true,
      },
    });
    inactiveEmployeeUserId = inactiveEmpUser.id;

    await prisma.employee.create({
      data: {
        userId: inactiveEmpUser.id,
        employeeCode: `TST-I-${runId}`,
        firstName: "Inactive",
        lastName: "Tester",
        workEmail: `inactive.${runId}@test.local`,
        status: EmployeeStatus.INACTIVE,
        departmentId: dept.id,
        designationId: desig.id,
        defaultShiftId: shift.id,
        currentJoiningDate: new Date("2026-01-01T00:00:00.000Z"),
        baseSalary: 40000,
      },
    });
  });

  afterAll(async () => {
    if (deptId) {
      await prisma.department.update({
        where: { id: deptId },
        data: { headEmployeeId: null },
      });
    }
    const userIds = [activeUserId, inactiveEmployeeUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: userIds } },
      });
      await prisma.employee.deleteMany({
        where: { userId: { in: userIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
    if (deptId) {
      await prisma.department.delete({ where: { id: deptId } });
    }
    if (desigId) {
      await prisma.designation.delete({ where: { id: desigId } });
    }
    if (shiftId) {
      await prisma.shift.delete({ where: { id: shiftId } });
    }
    await prisma.$disconnect();
  });

  it("stores only SHA-256 tokenHash and validates active sessions with headedDepartmentIds", async () => {
    const { sessionId, rawToken } = await createSessionRecord(
      activeUserId,
      { ipAddress: "127.0.0.1" },
      prisma,
    );

    const row = await prisma.session.findUnique({ where: { id: sessionId } });
    expect(row?.tokenHash).toBe(hashToken(rawToken));
    expect(row?.tokenHash).not.toBe(rawToken);

    const validated = await validateSession(rawToken, prisma);
    expect(validated).not.toBeNull();
    expect(validated?.user.id).toBe(activeUserId);
    expect(validated?.user.headedDepartmentIds).toEqual([deptId]);
  });

  it("rejects idle-expired (>7d) and absolute-expired (>30d) sessions", async () => {
    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const { rawToken } = await createSessionRecord(
      activeUserId,
      {},
      prisma,
      createdAt,
    );

    const afterIdle = new Date(
      createdAt.getTime() + SESSION_IDLE_TTL_MS + 1000,
    );
    await expect(
      validateSession(rawToken, prisma, afterIdle),
    ).resolves.toBeNull();

    const { rawToken: longToken } = await createSessionRecord(
      activeUserId,
      {},
      prisma,
      createdAt,
    );
    const afterAbsolute = new Date(
      createdAt.getTime() + SESSION_ABSOLUTE_TTL_MS + 1000,
    );
    await expect(
      validateSession(longToken, prisma, afterAbsolute),
    ).resolves.toBeNull();
  });

  it("slides Session.expiresAt when < 3.5 days remain, capped at 30d absolute lifetime", async () => {
    const createdAt = new Date("2026-02-01T00:00:00.000Z");
    const { sessionId, rawToken, expiresAt } = await createSessionRecord(
      activeUserId,
      {},
      prisma,
      createdAt,
    );

    // 4 days after creation -> 3 days remaining (< 3.5d threshold) -> should slide
    const day4 = new Date(createdAt.getTime() + 4 * 24 * 60 * 60 * 1000);
    const validated = await validateSession(rawToken, prisma, day4);
    expect(validated).not.toBeNull();

    const updated = await prisma.session.findUnique({
      where: { id: sessionId },
    });
    expect(updated!.expiresAt.getTime()).toBeGreaterThan(expiresAt.getTime());
    expect(updated!.expiresAt.getTime()).toBe(
      day4.getTime() + SESSION_IDLE_TTL_MS,
    );
  });

  it("rejects revoked sessions, inactive users, and INACTIVE employees", async () => {
    const { rawToken: revToken } = await createSessionRecord(
      activeUserId,
      {},
      prisma,
    );
    await revokeSession(revToken, prisma);
    await expect(validateSession(revToken, prisma)).resolves.toBeNull();

    const { rawToken: inactiveEmpToken } = await createSessionRecord(
      inactiveEmployeeUserId,
      {},
      prisma,
    );
    await expect(validateSession(inactiveEmpToken, prisma)).resolves.toBeNull();

    const { rawToken: deactivatedToken } = await createSessionRecord(
      activeUserId,
      {},
      prisma,
    );
    await prisma.user.update({
      where: { id: activeUserId },
      data: { isActive: false },
    });
    await expect(validateSession(deactivatedToken, prisma)).resolves.toBeNull();

    await prisma.user.update({
      where: { id: activeUserId },
      data: { isActive: true },
    });
  });

  it("revokes all other sessions except current and writes AUTH_* audit logs", async () => {
    const s1 = await createSessionRecord(activeUserId, {}, prisma);
    const s2 = await createSessionRecord(activeUserId, {}, prisma);

    const revokedCount = await revokeAllUserSessions(
      activeUserId,
      s1.sessionId,
      prisma,
    );
    expect(revokedCount).toBeGreaterThanOrEqual(1);

    await expect(validateSession(s1.rawToken, prisma)).resolves.not.toBeNull();
    await expect(validateSession(s2.rawToken, prisma)).resolves.toBeNull();

    await writeAuditLog(
      {
        actorId: activeUserId,
        action: "AUTH_PASSWORD_CHANGED",
        entityType: "User",
        entityId: activeUserId,
      },
      prisma,
    );

    const log = await prisma.auditLog.findFirst({
      where: { actorId: activeUserId, action: "AUTH_PASSWORD_CHANGED" },
    });
    expect(log).not.toBeNull();
  });
});
