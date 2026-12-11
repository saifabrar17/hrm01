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
const captureFile = path.resolve(process.cwd(), ".next/e2e-emails.jsonl");
const captureMarker = path.resolve(process.cwd(), ".next/.e2e-capture-enabled");

let prisma: PrismaClient;
let shiftId: string;
let deptId: string;
let deptName: string;
let desigId: string;
let hrUserId: string;
let viewerUserId: string;
let targetUserId: string;
let targetEmpId: string;
let viewerEmpId: string;

function readCapturedResetUrls(recipientEmail: string): string[] {
  if (!fs.existsSync(captureFile)) {
    return [];
  }
  const lines = fs
    .readFileSync(captureFile, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  const urls: string[] = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as { to: string; resetUrl: string };
      if (parsed.to.toLowerCase() === recipientEmail.toLowerCase()) {
        urls.push(parsed.resetUrl);
      }
    } catch {
      // ignore malformed lines
    }
  }
  return urls;
}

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

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  assertSafeTestDatabaseGuard();
  fs.mkdirSync(path.dirname(captureMarker), { recursive: true });
  fs.writeFileSync(captureMarker, "1");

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

  deptName = `E2E EmpDept ${runId}`;
  const dept = await prisma.department.create({
    data: {
      name: deptName,
      nameNormalized: deptName.toLowerCase(),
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

  const [hrUser, viewerUser, targetUser] = await Promise.all([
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
    prisma.user.create({
      data: {
        email: targetEmail,
        emailNormalized: targetEmail,
        passwordHash,
        role: Role.EMPLOYEE,
      },
    }),
  ]);
  hrUserId = hrUser.id;
  viewerUserId = viewerUser.id;
  targetUserId = targetUser.id;

  const targetEmp = await prisma.employee.create({
    data: {
      userId: targetUserId,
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
  if (fs.existsSync(captureMarker)) fs.unlinkSync(captureMarker);
  if (fs.existsSync(captureFile)) fs.unlinkSync(captureFile);
  if (prisma) {
    if (deptId) {
      await prisma.department.updateMany({
        where: { id: deptId },
        data: { headEmployeeId: null },
      });
    }

    const extraEmps = await prisma.employee.findMany({
      where: { workEmail: { contains: runId } },
      select: { id: true, userId: true },
    });
    const empIds = Array.from(
      new Set(
        [targetEmpId, viewerEmpId, ...extraEmps.map((e) => e.id)].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    if (empIds.length > 0) {
      await prisma.employee.updateMany({
        where: { id: { in: empIds } },
        data: { managerId: null },
      });
      await prisma.attendanceRecord.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.leaveLedgerEntry.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.leaveBalance.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.employmentHistory.deleteMany({
        where: { employeeId: { in: empIds } },
      });
      await prisma.employee.deleteMany({ where: { id: { in: empIds } } });
    }

    const extraUsers = await prisma.user.findMany({
      where: { emailNormalized: { contains: runId } },
      select: { id: true },
    });
    const userIds = Array.from(
      new Set(
        [
          hrUserId,
          viewerUserId,
          targetUserId,
          ...extraUsers.map((u) => u.id),
        ].filter((id): id is string => Boolean(id)),
      ),
    );
    if (userIds.length > 0) {
      await prisma.auditLog.deleteMany({
        where: {
          OR: [
            { actorId: { in: userIds } },
            { entityId: { in: [...empIds, ...userIds] } },
          ],
        },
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
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  await page.goto(`/employees/${targetEmpId}`);
  await expect(
    page.getByRole("heading", { name: "Target Person" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("BDT 75000.00")).toBeVisible();
  await expect(page.getByText("••••••3210")).toBeVisible();

  await page.getByRole("button", { name: "Reveal NID" }).click();
  await expect(page.getByText(targetNid)).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel("Work Email").fill(viewerEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  await page.goto(`/employees/${targetEmpId}`);
  await expect(
    page.getByRole("heading", { name: "Target Person" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(targetEmail)).toBeVisible();

  await expect(page.getByText("75000.00")).toHaveCount(0);
  await expect(page.getByText(targetNid)).toHaveCount(0);
  await expect(page.getByText("••••••3210")).toHaveCount(0);
  await expect(
    page.getByText("Sensitive Personal & Compensation Data"),
  ).toHaveCount(0);
});

test("HR Admin creates employee with login -> captured setup link -> set password -> login", async ({
  page,
  browser,
}) => {
  const createdEmail = `e2e.setup.${runId}@hrm.local`;
  const createdNid = "4455667788";
  const setupPassword = `SetupPass-${runId}-999`;

  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  await page.getByRole("link", { name: "Employees" }).click();
  await expect(page).toHaveURL(/\/employees/, { timeout: 15000 });
  await page.getByRole("link", { name: "New Employee" }).click();
  await expect(page).toHaveURL(/\/employees\/new/, { timeout: 15000 });
  await expect(page.getByLabel("First Name")).toBeVisible();

  await page.getByLabel("First Name").fill("Created");
  await page.getByLabel("Last Name").fill("Hire");
  await page.locator("#workEmail").fill(createdEmail);
  await page.getByLabel("Department").selectOption(deptId);
  await page.getByLabel("Designation").selectOption(desigId);
  await page.getByLabel("Default Shift").selectOption(shiftId);
  await page.getByLabel("Base Salary (BDT)").fill("82000");
  await page.getByLabel("NID (optional)").fill(createdNid);

  await page.getByRole("button", { name: "Create Employee" }).click();
  await expect(page).toHaveURL(/\/employees\/(?!new$)[^/]+$/, {
    timeout: 15000,
  });

  // Capture setup link from dev email capture file and set password in new context
  await expect
    .poll(() => readCapturedResetUrls(createdEmail).length, { timeout: 10000 })
    .toBeGreaterThan(0);
  const setupUrl = readCapturedResetUrls(createdEmail).at(-1)!;

  const newEmpContext = await browser.newContext();
  const newEmpPage = await newEmpContext.newPage();
  await newEmpPage.goto(setupUrl);
  await newEmpPage.getByLabel("New Password").fill(setupPassword);
  await newEmpPage.getByRole("button", { name: "Reset password" }).click();
  await expect(
    newEmpPage.getByText(
      "Password has been reset. You can now sign in with your new password.",
    ),
  ).toBeVisible({ timeout: 10000 });

  await newEmpPage.getByRole("link", { name: "Back to sign in" }).click();
  await expect(newEmpPage).toHaveURL(/\/login/, { timeout: 15000 });
  await newEmpPage.getByLabel("Work Email").fill(createdEmail);
  await newEmpPage.locator("#password").fill(setupPassword);
  await newEmpPage.getByRole("button", { name: "Sign in" }).click();
  await expect(newEmpPage).toHaveURL(/\/dashboard/, { timeout: 15000 });
  await expect(newEmpPage.getByText(createdEmail).first()).toBeVisible();
  await newEmpContext.close();
});

test("rejects stale edit from second context and shows friendly manager-cycle error", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  // 1. Stale edit from two contexts
  const ctx2 = await browser.newContext();
  const cookies = await page.context().cookies();
  await ctx2.addCookies(cookies);
  const page2 = await ctx2.newPage();

  await page.goto(`/employees/${targetEmpId}/edit`);
  await page2.goto(`/employees/${targetEmpId}/edit`);
  await expect(page.getByLabel("First Name")).toBeVisible();
  await expect(page2.getByLabel("First Name")).toBeVisible();

  await page.getByLabel("First Name").fill("TargetUpdated");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/employees/${targetEmpId}$`), {
    timeout: 15000,
  });

  await page2.getByLabel("First Name").fill("TargetStale");
  await page2.getByRole("button", { name: "Save Changes" }).click();
  await expect(
    page2.getByText(
      "This record was updated by another user. Please reload and try again.",
    ),
  ).toBeVisible({ timeout: 10000 });
  await ctx2.close();

  // 2. Manager-cycle friendly error (assign targetEmp -> viewerEmp, then try viewerEmp -> targetEmp)
  await page.goto(`/employees/${targetEmpId}/edit`);
  await page.getByLabel("Reporting Manager").selectOption(viewerEmpId);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/employees/${targetEmpId}$`), {
    timeout: 15000,
  });

  await page.goto(`/employees/${viewerEmpId}/edit`);
  await page.getByLabel("Reporting Manager").selectOption(targetEmpId);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(
    page.getByText(
      "Reporting hierarchy cycle detected. Choose a different manager.",
    ),
  ).toBeVisible({ timeout: 10000 });

  // Clean up manager link
  await page.goto(`/employees/${targetEmpId}/edit`);
  await page.getByLabel("Reporting Manager").selectOption("");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page).toHaveURL(new RegExp(`/employees/${targetEmpId}$`), {
    timeout: 15000,
  });
});

test("blocks deactivation of dept head, allows after reassign (revoking open session), and rehires with new setup link + old password invalid", async ({
  page,
  browser,
}) => {
  test.setTimeout(60000);
  const lifecycleEmail = `e2e.life.${runId}@hrm.local`;
  const oldPassword = `LifeOldPass-${runId}-123`;
  const passwordHash = await bcrypt.hash(oldPassword, 12);

  const lifeUser = await prisma.user.create({
    data: {
      email: lifecycleEmail,
      emailNormalized: lifecycleEmail,
      passwordHash,
      role: Role.MANAGER,
      isActive: true,
    },
  });

  const lifeEmp = await prisma.employee.create({
    data: {
      userId: lifeUser.id,
      employeeCode: `E2E-L-${runId}`,
      firstName: "Lifecycle",
      lastName: "Head",
      workEmail: lifecycleEmail,
      status: EmployeeStatus.ACTIVE,
      employmentType: EmploymentType.PERMANENT,
      departmentId: deptId,
      designationId: desigId,
      defaultShiftId: shiftId,
      currentJoiningDate: new Date("2025-01-01T00:00:00.000Z"),
      baseSalary: 95000,
    },
  });

  await prisma.employmentHistory.create({
    data: {
      employeeId: lifeEmp.id,
      joiningDate: new Date("2025-01-01T00:00:00.000Z"),
      employmentTypeAtStart: EmploymentType.PERMANENT,
      departmentSnapshot: deptName,
      designationSnapshot: `E2E Analyst ${runId}`,
    },
  });

  await prisma.department.update({
    where: { id: deptId },
    data: { headEmployeeId: lifeEmp.id },
  });

  // 1. Open active session for lifeEmp
  const lifeContext = await browser.newContext();
  const lifePage = await lifeContext.newPage();
  await lifePage.goto("/login");
  await lifePage.getByLabel("Work Email").fill(lifecycleEmail);
  await lifePage.getByLabel("Password").fill(oldPassword);
  await lifePage.getByRole("button", { name: "Sign in" }).click();
  await expect(lifePage).toHaveURL(/\/dashboard/, { timeout: 15000 });

  // 2. HR tries to deactivate department head -> blocked
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(testPass);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  await page.goto(`/employees/${lifeEmp.id}`);
  await page.getByRole("button", { name: "Deactivate" }).click();
  await page.getByLabel("Exit Reason").fill("Resigned");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Deactivate" })
    .click();
  await expect(
    page.getByText(/Cannot deactivate an employee who is a department head/i),
  ).toBeVisible({ timeout: 10000 });

  // 3. Reassign department head to None in /departments
  await page.goto("/departments");
  const deptRow = page.getByRole("row", { name: new RegExp(deptName) });
  await deptRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Department Head (optional)").selectOption("");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(deptRow.getByText("Unassigned")).toBeVisible({ timeout: 10000 });

  // 4. Deactivate succeeds -> open session immediately stops working
  await page.goto(`/employees/${lifeEmp.id}`);
  await page.getByRole("button", { name: "Deactivate" }).click();
  await page
    .getByLabel("Exit Date")
    .fill(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
  await page.getByLabel("Exit Reason").fill("Resigned");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Deactivate" })
    .click();
  await expect(page.getByText("Employee deactivated.")).toBeVisible({
    timeout: 10000,
  });

  await lifePage.reload();
  await expect(lifePage).toHaveURL(/\/login/, { timeout: 10000 });

  // 5. Chunk B regression: filter /employees by INACTIVE and test ?page=999 clamping
  await page.goto("/employees");
  await page.getByLabel("Status").selectOption("INACTIVE");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/status=INACTIVE/, { timeout: 10000 });
  await expect(page.getByText("Lifecycle Head")).toBeVisible();

  await page.goto("/employees?page=999");
  await expect(page.getByText(/Showing page 999/)).toHaveCount(0);

  // 6. Reactivate / Rehire -> new setup link, old password no longer works
  const linksBefore = readCapturedResetUrls(lifecycleEmail).length;
  await page.goto(`/employees/${lifeEmp.id}`);
  await page.getByRole("button", { name: "Reactivate / Rehire" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Reactivate" })
    .click();
  await expect(
    page.getByText("Employee reactivated and setup link sent."),
  ).toBeVisible({ timeout: 10000 });

  await expect
    .poll(() => readCapturedResetUrls(lifecycleEmail).length, {
      timeout: 10000,
    })
    .toBeGreaterThan(linksBefore);

  // Old password rejected
  await lifePage.goto("/login");
  await lifePage.getByLabel("Work Email").fill(lifecycleEmail);
  await lifePage.getByLabel("Password").fill(oldPassword);
  await lifePage.getByRole("button", { name: "Sign in" }).click();
  await expect(lifePage.getByText("Invalid email or password")).toBeVisible();

  await lifeContext.close();
});
