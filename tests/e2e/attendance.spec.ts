import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import {
  AttendanceStatus,
  EmployeeStatus,
  EmploymentType,
  PrismaClient,
  Role,
  ShiftType,
} from "@prisma/client";
import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";
import { toDhakaDateString } from "../../src/modules/attendance/time";

test.describe.configure({ mode: "serial" });

const runId = randomUUID().slice(0, 8);
const password = `AttE2e-${runId}-1234`;

const emp1Email = `att.emp1.${runId}@hrm.local`;
const emp2Email = `att.emp2.${runId}@hrm.local`;
const otherEmail = `att.other.${runId}@hrm.local`;
const noEmpEmail = `att.noemp.${runId}@hrm.local`;

let prisma: PrismaClient;
let deptId: string;
let desigId: string;
let allDayShiftId: string;

let emp1Id: string;
let otherEmpId: string;
const createdUserIds: string[] = [];
const createdEmpIds: string[] = [];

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

async function signIn(
  page: import("@playwright/test").Page,
  email: string,
): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(email);
  await page.locator("#password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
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

  const passwordHash = await bcrypt.hash(password, 12);

  const dept = await prisma.department.create({
    data: {
      name: `Att E2E Dept ${runId}`,
      nameNormalized: `att e2e dept ${runId}`,
      code: `AE${runId}`.toUpperCase().slice(0, 10),
    },
  });
  deptId = dept.id;

  const desig = await prisma.designation.create({
    data: {
      title: `Att E2E Desig ${runId}`,
      titleNormalized: `att e2e desig ${runId}`,
    },
  });
  desigId = desig.id;

  // Test-only shift open all day (00:00-23:59, no weekend off-days, full grace)
  const shift = await prisma.shift.create({
    data: {
      name: `All-Day E2E ${runId}`,
      code: `ALL_${runId}`,
      type: ShiftType.REGULAR,
      startTime: "00:00",
      endTime: "23:59",
      isCrossMidnight: false,
      durationMinutes: 1439,
      graceMinutes: 1439,
      defaultOffDays: [],
    },
  });
  allDayShiftId = shift.id;

  async function seedEmp(email: string, code: string) {
    const user = await prisma.user.create({
      data: {
        email,
        emailNormalized: email.toLowerCase(),
        passwordHash,
        role: Role.EMPLOYEE,
        isActive: true,
      },
    });
    createdUserIds.push(user.id);

    const emp = await prisma.employee.create({
      data: {
        userId: user.id,
        employeeCode: code,
        firstName: code,
        lastName: "Attendance",
        workEmail: email.toLowerCase(),
        status: EmployeeStatus.ACTIVE,
        employmentType: EmploymentType.PERMANENT,
        departmentId: deptId,
        designationId: desigId,
        defaultShiftId: allDayShiftId,
        currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
        baseSalary: "50000.00",
      },
    });
    createdEmpIds.push(emp.id);

    await prisma.employmentHistory.create({
      data: {
        employeeId: emp.id,
        joiningDate: new Date("2025-01-01T00:00:00.000Z"),
        employmentTypeAtStart: EmploymentType.PERMANENT,
        departmentSnapshot: dept.name,
        designationSnapshot: desig.title,
      },
    });

    return emp.id;
  }

  emp1Id = await seedEmp(emp1Email, `E1-${runId}`.slice(0, 14));
  await seedEmp(emp2Email, `E2-${runId}`.slice(0, 14));
  otherEmpId = await seedEmp(otherEmail, `EO-${runId}`.slice(0, 14));

  // Seed a distinct AttendanceRecord for otherEmpId in current Dhaka month
  const todayStr = toDhakaDateString(new Date());
  await prisma.attendanceRecord.create({
    data: {
      employeeId: otherEmpId,
      shiftId: allDayShiftId,
      attendanceDate: new Date(`${todayStr}T00:00:00.000Z`),
      status: AttendanceStatus.HALF_DAY,
      workedMinutes: 123,
      isOverridden: true,
      overrideReason: "Other employee marker record",
    },
  });

  // Standalone user with no linked Employee
  const noEmpUser = await prisma.user.create({
    data: {
      email: noEmpEmail,
      emailNormalized: noEmpEmail.toLowerCase(),
      passwordHash,
      role: Role.SUPER_ADMIN,
      isActive: true,
    },
  });
  createdUserIds.push(noEmpUser.id);
});

test.afterAll(async () => {
  if (createdEmpIds.length > 0) {
    await prisma.attendanceRecord.deleteMany({
      where: { employeeId: { in: createdEmpIds } },
    });
    await prisma.employmentHistory.deleteMany({
      where: { employeeId: { in: createdEmpIds } },
    });
    await prisma.employee.deleteMany({
      where: { id: { in: createdEmpIds } },
    });
  }
  if (createdUserIds.length > 0) {
    await prisma.auditLog.deleteMany({
      where: { actorId: { in: createdUserIds } },
    });
    await prisma.session.deleteMany({
      where: { userId: { in: createdUserIds } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  if (deptId) {
    await prisma.department.deleteMany({ where: { id: deptId } });
  }
  if (desigId) {
    await prisma.designation.deleteMany({ where: { id: desigId } });
  }
  if (allDayShiftId) {
    await prisma.shift.deleteMany({ where: { id: allDayShiftId } });
  }
  await prisma.$disconnect();
});

test("employee checks in via sidebar, backdates 10m for 5m min rule, checks out and sees record", async ({
  page,
}) => {
  await signIn(page, emp1Email);

  await page.getByRole("link", { name: "Attendance" }).click();
  await expect(page).toHaveURL(/\/attendance/, { timeout: 15000 });
  await expect(
    page.getByRole("heading", { name: "My Attendance" }),
  ).toBeVisible({ timeout: 15000 });

  await page.getByRole("button", { name: "Check In" }).click();
  await expect(page.getByText("Checked in successfully.")).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByRole("button", { name: "Check Out" })).toBeVisible();

  // Backdate checkInAt by 10 minutes in test DB so the 5-minute minimum guard passes
  const openRec = await prisma.attendanceRecord.findFirstOrThrow({
    where: { employeeId: emp1Id, checkOutAt: null },
  });
  await prisma.attendanceRecord.update({
    where: { id: openRec.id },
    data: {
      checkInAt: new Date(openRec.checkInAt!.getTime() - 10 * 60_000),
    },
  });

  await page.reload();
  await page.getByRole("button", { name: "Check Out" }).click();
  await expect(page.getByText("Checked out successfully.")).toBeVisible({
    timeout: 10000,
  });
  await expect(page.getByText("Shift Completed")).toBeVisible();
  await expect(page.getByRole("table").getByText("10m")).toBeVisible();
});

test("double click on Check In shows no error page", async ({ page }) => {
  await signIn(page, emp2Email);
  await page.goto("/attendance");

  const checkInBtn = page.getByRole("button", { name: "Check In" });
  await expect(checkInBtn).toBeVisible();
  await checkInBtn.dblclick();

  await expect(page.getByText("Checked in successfully.")).toBeVisible({
    timeout: 10000,
  });
  await expect(
    page.getByRole("heading", { name: "My Attendance" }),
  ).toBeVisible();
  await expect(page.getByText(/Application error/i)).toHaveCount(0);
});

test("user without linked employee sees explanation and no check-in buttons", async ({
  page,
}) => {
  await signIn(page, noEmpEmail);
  await page.goto("/attendance");

  await expect(
    page.getByText(
      /not linked to an employee profile, so web check-in is unavailable/i,
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Check In" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check Out" })).toHaveCount(0);
});

test("employee cannot view another employee's records via URL manipulation", async ({
  page,
}) => {
  await signIn(page, emp1Email);
  await page.goto(`/attendance?employeeId=${otherEmpId}`);

  await expect(
    page.getByRole("heading", { name: "My Attendance" }),
  ).toBeVisible();
  // otherEmpId's record has 2h 3m (123m) and Overridden badge; emp1 only sees its own 10m record
  await expect(page.getByRole("table").getByText("10m")).toBeVisible();
  await expect(page.getByRole("table").getByText("2h 3m")).toHaveCount(0);
  await expect(page.getByRole("table").getByText("Overridden")).toHaveCount(0);
});
