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
const mgrEmail = `att.mgr.${runId}@hrm.local`;
const hrEmail = `att.hr.${runId}@hrm.local`;
const noEmpEmail = `att.noemp.${runId}@hrm.local`;

let prisma: PrismaClient;
let deptId: string;
let otherDeptId: string;
let desigId: string;
let allDayShiftId: string;

let emp1Id: string;
let emp2Id: string;
let otherEmpId: string;
let mgrEmpId: string;
let hrEmpId: string;
const createdUserIds: string[] = [];
const createdEmpIds: string[] = [];
const cleanupHolidayDate = new Date("2026-02-02T00:00:00.000Z");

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

  const otherDept = await prisma.department.create({
    data: {
      name: `Att E2E Other Dept ${runId}`,
      nameNormalized: `att e2e other dept ${runId}`,
      code: `AO${runId}`.toUpperCase().slice(0, 10),
    },
  });
  otherDeptId = otherDept.id;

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

  async function seedEmp(
    email: string,
    code: string,
    opts?: {
      role?: Role;
      departmentId?: string;
      managerId?: string | null;
    },
  ) {
    const user = await prisma.user.create({
      data: {
        email,
        emailNormalized: email.toLowerCase(),
        passwordHash,
        role: opts?.role ?? Role.EMPLOYEE,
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
        departmentId: opts?.departmentId ?? deptId,
        designationId: desigId,
        managerId: opts?.managerId ?? null,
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

  mgrEmpId = await seedEmp(mgrEmail, `MG-${runId}`.slice(0, 14), {
    role: Role.MANAGER,
  });
  hrEmpId = await seedEmp(hrEmail, `HR-${runId}`.slice(0, 14), {
    role: Role.HR_ADMIN,
  });
  emp1Id = await seedEmp(emp1Email, `E1-${runId}`.slice(0, 14), {
    managerId: mgrEmpId,
  });
  emp2Id = await seedEmp(emp2Email, `E2-${runId}`.slice(0, 14), {
    managerId: mgrEmpId,
  });
  otherEmpId = await seedEmp(otherEmail, `EO-${runId}`.slice(0, 14), {
    departmentId: otherDeptId,
  });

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
  await prisma.publicHoliday.deleteMany({
    where: { date: cleanupHolidayDate },
  });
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
  await prisma.department.deleteMany({
    where: { id: { in: [deptId, otherDeptId].filter(Boolean) } },
  });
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

test("double click on Check In shows no error page and creates exactly one AttendanceRecord", async ({
  page,
}) => {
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

  const count = await prisma.attendanceRecord.count({
    where: { employeeId: emp2Id },
  });
  expect(count).toBe(1);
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

test("invalid ?month= params (2027-13, abc, 1900-01) fall back to current month with no error page", async ({
  page,
}) => {
  const currentMonth = toDhakaDateString(new Date()).slice(0, 7);
  await signIn(page, emp1Email);

  for (const badMonth of ["2027-13", "abc", "1900-01"]) {
    await page.goto(`/attendance?month=${badMonth}`);
    await expect(
      page.getByRole("heading", { name: "My Attendance" }),
    ).toBeVisible();
    await expect(
      page.getByText(`Monthly Summary (${currentMonth})`),
    ).toBeVisible();
  }
});

test("renders Missing Check-out and Overridden badges for incomplete and HR-adjusted records", async ({
  page,
}) => {
  // Insert two past-date records in an isolated historical month (2026-01) for emp1Id
  await prisma.attendanceRecord.createMany({
    data: [
      {
        employeeId: emp1Id,
        shiftId: allDayShiftId,
        attendanceDate: new Date("2026-01-05T00:00:00.000Z"),
        checkInAt: new Date("2026-01-05T03:00:00.000Z"),
        checkOutAt: null,
        status: AttendanceStatus.PRESENT,
        workedMinutes: 0,
      },
      {
        employeeId: emp1Id,
        shiftId: allDayShiftId,
        attendanceDate: new Date("2026-01-06T00:00:00.000Z"),
        checkInAt: new Date("2026-01-06T03:00:00.000Z"),
        checkOutAt: new Date("2026-01-06T11:00:00.000Z"),
        status: AttendanceStatus.PRESENT,
        workedMinutes: 480,
        isOverridden: true,
        overrideReason: "HR badge test override",
      },
    ],
  });

  await signIn(page, emp1Email);
  await page.goto("/attendance?month=2026-01");

  await expect(
    page.getByRole("table").getByText("Missing Check-out"),
  ).toBeVisible();
  await expect(page.getByRole("table").getByText("Overridden")).toBeVisible();
});

test("HR creates a holiday for a past finalized date and sees ABSENT rows convert", async ({
  page,
}) => {
  await prisma.attendanceRecord.create({
    data: {
      employeeId: emp1Id,
      shiftId: allDayShiftId,
      attendanceDate: cleanupHolidayDate,
      status: AttendanceStatus.ABSENT,
    },
  });

  await signIn(page, hrEmail);
  await page.getByRole("link", { name: "Public Holidays" }).click();
  await expect(page).toHaveURL(/\/attendance\/holidays/, { timeout: 15000 });

  await page.getByRole("button", { name: "Add Public Holiday" }).click();
  await page.getByLabel("Holiday Name").fill(`Retro E2E Holiday ${runId}`);
  await page.getByLabel("Date (Asia/Dhaka)").fill("2026-02-02");
  await page.getByRole("button", { name: "Save Holiday" }).click();

  await expect(page.getByText(/Holiday created.*recalculated/)).toBeVisible({
    timeout: 10000,
  });

  const updated = await prisma.attendanceRecord.findUniqueOrThrow({
    where: {
      employeeId_attendanceDate: {
        employeeId: emp1Id,
        attendanceDate: cleanupHolidayDate,
      },
    },
  });
  expect(updated.status).toBe(AttendanceStatus.HOLIDAY);
});

test("HR overrides an incomplete record, self-override shows error, and double finalize reports 0 created", async ({
  page,
}) => {
  await prisma.attendanceRecord.create({
    data: {
      employeeId: emp1Id,
      shiftId: allDayShiftId,
      attendanceDate: new Date("2026-02-03T00:00:00.000Z"),
      checkInAt: new Date("2026-02-03T03:00:00.000Z"), // 09:00 Dhaka
      checkOutAt: null,
      status: AttendanceStatus.PRESENT,
      workedMinutes: 0,
    },
  });

  await signIn(page, hrEmail);
  await page.getByRole("link", { name: "Company Attendance" }).click();
  await expect(page).toHaveURL(/\/attendance\/company/, { timeout: 15000 });

  // 1. Self-override shows friendly error
  await page.getByRole("button", { name: "Manual Override" }).click();
  await page.locator("#override-employee").selectOption(hrEmpId);
  await page.getByLabel("Attendance Date").fill("2026-02-03");
  await page
    .getByLabel("Override Reason")
    .fill("Attempting self override validation check");
  await page.getByRole("button", { name: "Save Override" }).click();
  await expect(
    page.getByText("You cannot override your own attendance record."),
  ).toBeVisible({ timeout: 10000 });
  await page.getByRole("button", { name: "Cancel" }).click();

  // 2. Override incomplete record for emp1Id and verify table updates
  await page.goto("/attendance/company?from=2026-02-03&to=2026-02-03");
  const emp1Row = page.locator("tr", { hasText: `E1-${runId}`.slice(0, 14) });
  await emp1Row.getByRole("button", { name: "Override" }).click();
  await page.getByLabel("Check Out (Asia/Dhaka)").fill("2026-02-03T17:00");
  await page
    .getByLabel("Override Reason")
    .fill("Verified manual exit time from gate log");
  await page.getByRole("button", { name: "Save Override" }).click();

  await expect(emp1Row.getByText("Overridden")).toBeVisible({
    timeout: 10000,
  });
  await expect(emp1Row.getByText("8h")).toBeVisible();

  // 3. Finalize a day twice -> second run reports 0 created
  await page.locator("#finalize-date").fill("2026-02-04");
  await page.getByRole("button", { name: "Finalize missing days" }).click();
  await page.getByRole("button", { name: "Confirm Finalize" }).click();
  await expect(page.getByText(/Finalized successfully:/)).toBeVisible({
    timeout: 15000,
  });

  await page.getByRole("button", { name: "Finalize missing days" }).click();
  await page.getByRole("button", { name: "Confirm Finalize" }).click();
  await expect(
    page.getByText("Finalized successfully: 0 record(s) created."),
  ).toBeVisible({ timeout: 15000 });
});

test("manager sees only their team and cannot open /attendance/company; employee cannot open /attendance/team or /attendance/company", async ({
  page,
}) => {
  await signIn(page, mgrEmail);
  await page.getByRole("link", { name: "Team Attendance" }).click();
  await expect(page).toHaveURL(/\/attendance\/team/, { timeout: 15000 });

  await expect(
    page.getByRole("table").first().getByText(`E1-${runId}`.slice(0, 14)),
  ).toBeVisible();
  await expect(
    page.getByRole("table").first().getByText(`EO-${runId}`.slice(0, 14)),
  ).toHaveCount(0);

  await expect(
    page.getByRole("link", { name: "Company Attendance" }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Public Holidays" })).toHaveCount(
    0,
  );

  await page.goto("/attendance/company");
  await expect(page.getByText(/404|not found/i).first()).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, emp1Email);
  await expect(page.getByRole("link", { name: "Team Attendance" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("link", { name: "Company Attendance" }),
  ).toHaveCount(0);

  await page.goto("/attendance/team");
  await expect(page.getByText(/404|not found/i).first()).toBeVisible();

  await page.goto("/attendance/company");
  await expect(page.getByText(/404|not found/i).first()).toBeVisible();
});
