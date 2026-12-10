import fs from "node:fs";
import path from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";

let cachedTestPrisma: PrismaClient | null = null;

function databaseIdentity(connectionString: string): string {
  const url = new URL(connectionString);
  return `${url.hostname.replace(/-pooler(?=\.)/, "")}:${url.port || "5432"}${url.pathname}`;
}

/**
 * Loads DATABASE_URL_TEST from .env.test and refuses to run if missing
 * or identical to DATABASE_URL (to protect the development database).
 */
export function getTestPrisma(): PrismaClient {
  if (cachedTestPrisma) {
    return cachedTestPrisma;
  }

  const testEnvPath = path.resolve(process.cwd(), ".env.test");
  const testEnv = fs.existsSync(testEnvPath)
    ? dotenv.parse(fs.readFileSync(testEnvPath))
    : {};

  const devEnvPath = path.resolve(process.cwd(), ".env");
  const devEnv = fs.existsSync(devEnvPath)
    ? dotenv.parse(fs.readFileSync(devEnvPath))
    : {};

  const testDatabaseUrl = (
    process.env.DATABASE_URL_TEST || testEnv.DATABASE_URL_TEST
  )?.trim();
  if (!testDatabaseUrl) {
    throw new Error(
      "Integration tests require DATABASE_URL_TEST in .env.test (pointing to a separate Neon test branch).",
    );
  }

  const appUrls = [
    process.env.DATABASE_URL,
    process.env.DIRECT_URL,
    devEnv.DATABASE_URL,
    devEnv.DIRECT_URL,
  ];
  if (
    appUrls.some(
      (url) =>
        url?.trim() &&
        databaseIdentity(url) === databaseIdentity(testDatabaseUrl),
    )
  ) {
    throw new Error(
      "Refusing to run integration tests against the application database.",
    );
  }

  const schema =
    new URL(testDatabaseUrl).searchParams.get("schema") ?? undefined;
  const adapter = new PrismaPg(
    { connectionString: testDatabaseUrl },
    { schema },
  );
  cachedTestPrisma = new PrismaClient({ adapter });
  return cachedTestPrisma;
}
