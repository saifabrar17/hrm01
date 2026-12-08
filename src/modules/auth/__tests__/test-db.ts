import fs from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";

let cachedTestPrisma: PrismaClient | null = null;

/**
 * Loads DATABASE_URL_TEST from .env.test and refuses to run if missing
 * or identical to DATABASE_URL (to protect the development database).
 */
export function getTestPrisma(): PrismaClient {
  if (cachedTestPrisma) {
    return cachedTestPrisma;
  }

  const testEnvPath = path.resolve(process.cwd(), ".env.test");
  if (fs.existsSync(testEnvPath)) {
    const parsedTest = dotenv.parse(fs.readFileSync(testEnvPath));
    if (parsedTest.DATABASE_URL_TEST) {
      process.env.DATABASE_URL_TEST = parsedTest.DATABASE_URL_TEST;
    }
  }

  const devEnvPath = path.resolve(process.cwd(), ".env");
  let devDatabaseUrl = process.env.DATABASE_URL?.trim();
  if (!devDatabaseUrl && fs.existsSync(devEnvPath)) {
    const parsedDev = dotenv.parse(fs.readFileSync(devEnvPath));
    devDatabaseUrl = parsedDev.DATABASE_URL?.trim();
  }

  const testDatabaseUrl = process.env.DATABASE_URL_TEST?.trim();
  if (!testDatabaseUrl) {
    throw new Error(
      "Integration tests require DATABASE_URL_TEST in .env.test (pointing to a separate Neon test branch).",
    );
  }

  if (devDatabaseUrl && testDatabaseUrl === devDatabaseUrl) {
    throw new Error(
      "Refusing to run integration tests: DATABASE_URL_TEST must not equal DATABASE_URL.",
    );
  }

  const adapter = new PrismaPg({ connectionString: testDatabaseUrl });
  cachedTestPrisma = new PrismaClient({ adapter });
  return cachedTestPrisma;
}
