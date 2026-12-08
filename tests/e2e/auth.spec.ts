import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Role } from "@prisma/client";
import { expect, test } from "@playwright/test";
import bcrypt from "bcryptjs";
import dotenv from "dotenv";

const runId = randomUUID().slice(0, 8);
const e2eEmail = `e2e.${runId}@hrm.local`;
const e2ePassword = `E2ePass-${runId}-1234`;

let prisma: PrismaClient;
let testUserId: string;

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
    throw new Error("DATABASE_URL is required for Playwright auth e2e tests.");
  }

  const adapter = new PrismaPg({ connectionString });
  prisma = new PrismaClient({ adapter });

  const passwordHash = await bcrypt.hash(e2ePassword, 12);
  const user = await prisma.user.create({
    data: {
      email: e2eEmail,
      emailNormalized: e2eEmail,
      passwordHash,
      role: Role.EMPLOYEE,
      isActive: true,
    },
  });
  testUserId = user.id;
});

test.afterAll(async () => {
  if (prisma && testUserId) {
    await prisma.auditLog.deleteMany({
      where: {
        OR: [{ actorId: testUserId }, { entityId: "unknown" }],
      },
    });
    await prisma.user.delete({ where: { id: testUserId } });
    await prisma.$disconnect();
  }
});

test("blocks unauthenticated /dashboard, shows generic error on invalid login, allows login, and revokes on logout", async ({
  page,
}) => {
  // 1. Unauthenticated access to protected route redirects to /login
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);

  // 2. Invalid credentials show generic error
  await page.getByLabel("Work Email").fill(e2eEmail);
  await page.getByLabel("Password").fill("wrong-password-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Invalid email or password")).toBeVisible();

  // 3. Valid credentials sign in and land on /dashboard
  await page.getByLabel("Work Email").fill(e2eEmail);
  await page.getByLabel("Password").fill(e2ePassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
  await expect(
    page.getByRole("heading", { name: "HRM Dashboard" }),
  ).toBeVisible();
  await expect(page.getByText(e2eEmail).first()).toBeVisible();

  // 4. Logout clears session and blocks /dashboard again
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);

  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login\?next=%2Fdashboard/);
});

test("forgot-password flow shows identical confirmation for existing and non-existing emails", async ({
  page,
}) => {
  const expectedMessage =
    "If an account exists for that email, a password reset link has been sent.";

  await page.goto("/forgot-password");
  await page.getByLabel("Work Email").fill(e2eEmail);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(expectedMessage)).toBeVisible();

  await page.getByLabel("Work Email").fill(`nonexistent.${runId}@hrm.local`);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(expectedMessage)).toBeVisible();
});
