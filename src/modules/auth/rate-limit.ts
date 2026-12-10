import { randomInt } from "node:crypto";
import { isIP } from "node:net";
import { Prisma, type PrismaClient } from "@prisma/client";
import { hashToken } from "@/modules/auth/session";

const WINDOW_MS = 15 * 60 * 1000;
const LIMITS = {
  login: { email: 10, ip: 300 },
  reset: { email: 5, ip: 20 },
} as const;

export async function allowAuthAttempt(
  client: PrismaClient,
  flow: keyof typeof LIMITS,
  email: string,
  ipAddress?: string | null,
): Promise<boolean> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + WINDOW_MS);
  const accountKey = hashToken(`${flow}:email:${email}`);
  const keys = [accountKey];
  if (ipAddress && isIP(ipAddress)) {
    keys.push(hashToken(`${flow}:ip:${ipAddress}`));
  }

  const rows = await client.$queryRaw<{ key: string }[]>`
    INSERT INTO "AuthRateLimit" ("key", "attempts", "expiresAt")
    VALUES ${Prisma.join(keys.map((key) => Prisma.sql`(${key}, 1, ${expiresAt})`))}
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN "AuthRateLimit"."expiresAt" <= ${now}
        THEN 1 ELSE "AuthRateLimit"."attempts" + 1 END,
      "expiresAt" = CASE WHEN "AuthRateLimit"."expiresAt" <= ${now}
        THEN EXCLUDED."expiresAt" ELSE "AuthRateLimit"."expiresAt" END
    WHERE "AuthRateLimit"."expiresAt" <= ${now}
      OR "AuthRateLimit"."attempts" < CASE
        WHEN "AuthRateLimit"."key" = ${accountKey} THEN ${LIMITS[flow].email}::integer
        ELSE ${LIMITS[flow].ip}::integer
      END
    RETURNING "key"
  `;

  if (randomInt(64) === 0) {
    await client.$executeRaw`
      DELETE FROM "AuthRateLimit" WHERE "key" IN (
        SELECT "key" FROM "AuthRateLimit" WHERE "expiresAt" <= ${now}
        ORDER BY "expiresAt" LIMIT 128 FOR UPDATE SKIP LOCKED
      )
    `;
  }

  return rows.length === keys.length;
}
