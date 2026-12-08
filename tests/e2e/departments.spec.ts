import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

const runId = randomUUID().slice(0, 8);
const hrEmail = `e2e.hr.${runId}@hrm.local`;
const hrPassword = `E2eHrPass-${runId}-1234`;
const deptName = `E2E Dept ${runId}`;
const deptCode = `E2E_${runId}`.toUpperCase();
const desigTitle = `E2E Role ${runId}`;

let prisma: PrismaClient;
let hrUserId: string;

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

  const passwordHash = await bcrypt.hash(hrPassword, 12);
  const user = await prisma.user.create({
    data: {
      email: hrEmail,
      emailNormalized: hrEmail,
      passwordHash,
      role: Role.HR_ADMIN,
      isActive: true,
    },
  });
  hrUserId = user.id;
});

test.afterAll(async () => {
  if (prisma && hrUserId) {
    await prisma.department.deleteMany({
      where: { code: deptCode },
    });
    await prisma.designation.deleteMany({
      where: { titleNormalized: desigTitle.toLowerCase() },
    });
    await prisma.auditLog.deleteMany({
      where: { actorId: hrUserId },
    });
    await prisma.user.delete({ where: { id: hrUserId } });
    await prisma.$disconnect();
  }
});

test("HR Admin navigates sidebar to create a department and designation", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("Work Email").fill(hrEmail);
  await page.getByLabel("Password").fill(hrPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

  await page.getByRole("link", { name: "Departments" }).click();
  await expect(page).toHaveURL(/\/departments/, { timeout: 15000 });

  await page.getByRole("button", { name: "New Department" }).click();
  await page.getByLabel("Name").fill(deptName);
  await page.getByLabel("Code").fill(deptCode);
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(deptName)).toBeVisible({ timeout: 10000 });

  await page.getByRole("link", { name: "Designations" }).click();
  await expect(page).toHaveURL(/\/designations/, { timeout: 15000 });

  await page.getByRole("button", { name: "New Designation" }).click();
  await page.getByLabel("Title").fill(desigTitle);
  await page.getByLabel("Grade (optional)").fill("L3");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(desigTitle)).toBeVisible({ timeout: 10000 });
});
