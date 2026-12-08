import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  EmployeeStatus,
  EmploymentType,
  PrismaClient,
  Role,
  ShiftType,
} from "@prisma/client";
import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

const runId = randomUUID().slice(0, 8);
const hrEmail = `e2e.emp.hr.${runId}@hrm.local`;
const viewerEmail = `e2e.emp.view.${runId}@hrm.local`;
const targetEmail = `e2e.emp.target.${runId}@hrm.local`;
const testPass = `E2eEmpPass-${runId}-1234`;
const targetNid = "9876543210";

let prisma: PrismaClient;
let shiftId: string;
let deptId: string;
let desigId: string;
let hrUserId: string;
let viewerUserId: string;
let targetEmpId: string;
let viewerEmpId: string;

function assertSafeTestDatabaseGuard(): void {
  const devEnvPath = path.resolve(process.cwd(), ".env");
  let devUrl = process.env.DATABASE_URL?.trim();
  if (!devUrl && fs.existsSync(devEnvPath)) {
    devUrl = dotenv.parse(fs.readFileSync(devEnvPath)).DATABASE_URL?.trim();
  }

  const testEnvPath = path.resolve(process.cwd(), ".env.test");
  let testUrl = process.env.DATABASE_URL_TEST?.trim();
  if (!testUrl && fs.existsSync(testEnvPath)) {
    testUrl = dotenv
      .parse(fs.readFileSync(testEnvPath))
      .DATABASE_URL_TEST?.trim();
  }

  if (!testUrl) {
    throw new Error("DATABASE_URL_TEST in .env.test is required.");
  }
  if (devUrl && testUrl === devUrl) {
    throw new Error(
      "Refusing to run e2e tests: DATABASE_URL_TEST must not equal DATABASE_URL.",
    );
  }
}

test.beforeAll(async () => {
  assertSafeTestDatabaseGuard();

  const devEnvPath = path.resolve(process.cwd(), ".env");
  if (!process.env.DATABASE_URL && fs.existsSync(devEnvPath)) {
    dotenv.config({ path: devEnvPath });
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for Playwright e2e tests.");
  }

  const adapter = new PrismaPg({ connectionString });
  prisma = new PrismaClient({ adapter });

  const passwordHash = await bcrypt.hash(testPass, 12);

  const shift = await prisma.shift.create({
    data: {
      name: `E2E Shift ${runId}`,
      code: `E2ES_${runId}`,
      type: ShiftType.REGULAR,
      startTime: "09:00",
      endTime: "17:00",
    },
  });
  shiftId = shift.id;

  const dept = await prisma.department.create({
    data: {
      name: `E2E EmpDept ${runId}`,
      nameNormalized: `e2e empdept ${runId}`,
      code: `E2ED_${runId}`,
    },
  });
  deptId = dept.id;

  const desig = await prisma.designation.create({
    data: {
      title: `E2E Analyst ${runId}`,
      titleNormalized: `e2e analyst ${runId}`,
      grade: "L2",
    },
  });
  desigId = desig.id;

  const [hrUser, viewerUser] = await Promise.all([
    prisma.user.create({
      data: {
        email: hrEmail,
        emailNormalized: hrEmail,
        passwordHash,
        role: Role.HR_ADMIN,
      },
    }),
    prisma.user.create({
      data: {
        email: viewerEmail,
        emailNormalized: viewerEmail,
        passwordHash,
        role: Role.EMPLOYEE,
      },
    }),
  ]);
  hrUserId = hrUser.id;
  viewerUserId = viewerUser.id;

  const targetEmp = await prisma.employee.create({
    data: {
      employeeCode: `E2E-T-${runId}`,
      firstName: "Target",
      lastName: "Person",
      workEmail: targetEmail,
      status: EmployeeStatus.ACTIVE,
      employmentType: EmploymentType.PERMANENT,
      departmentId: deptId,
      designationId: desigId,
      defaultShiftId: shiftId,
      currentJoiningDate: new Date("2025-02-01T00:00:00.000Z"),
      nid: targetNid,
      baseSalary: 75000,
    },
  });
  targetEmpId = targetEmp.id;

  const viewerEmp = await prisma.employee.create({
    data: {
      userId: viewerUserId,
      employeeCode: `E2E-V-${runId}`,
      firstName: "Viewer",
      lastName: "Colleague",
      workEmail: viewerEmail,
      status: EmployeeStatus.ACTIVE,
      employmentType: EmploymentType.PERMANENT,
      departmentId: deptId,
      designationId: desigId,
      defaultShiftId: shiftId,
      currentJoiningDate: new Date("2025-03-01T00:00:00.000Z"),
      baseSalary: 50000,
    },
  });
  viewerEmpId = viewerEmp.id;
});

test.afterAll(async () => {
  if (prisma) {
    const empIds = [targetEmpId, viewerEmpId].filter(Boolean);
    if (empIds.length > 0) {
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } });
    }
    const userIds = [hrUserId, viewerUserId].filter(Boolean);
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: { actorId: { in: userIds } },
      });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    if (deptId) await prisma.department.delete({ where: { id: deptId } });
    if (desigId) await prisma.designation.delete({ where: { id: desigId } });
    if (shiftId) await prisma.shift.delete({ where: { id: shiftId } });
    await prisma.$disconnect();
  }
});

test("HR Admin sees masked NID (with reveal) and salary while Employee sees directory fields only", async ({
  page,
}) => {
  // 1. Login as HR Admin
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  // Visit Target Person profile
  await page.goto(`/employees/${targetEmpId}`);
  await expect(
    page.getByRole("heading", { name: "Target Person" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("BDT 75000.00")).toBeVisible();
  await expect(page.getByText("••••••3210")).toBeVisible();

  await page.getByRole("button", { name: "Reveal NID" }).click();
  await expect(page.getByText(targetNid)).toBeVisible();

  // Sign out
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  // 2. Login as regular Employee
  await page.getByLabel("Work Email").fill(viewerEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  // Visit the exact same Target Person profile
  await page.goto(`/employees/${targetEmpId}`);
  await expect(
    page.getByRole("heading", { name: "Target Person" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(targetEmail)).toBeVisible();

  // Sensitive fields and section must be completely absent
  await expect(page.getByText("75000.00")).toHaveCount(0);
  await expect(page.getByText(targetNid)).toHaveCount(0);
  await expect(page.getByText("••••••3210")).toHaveCount(0);
  await expect(
    page.getByText("Sensitive Personal & Compensation Data"),
  ).toHaveCount(0);
});
