import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export interface AuditLogInput {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson?: Prisma.InputJsonValue;
  afterJson?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

/**
 * Persists an immutable audit trail entry.
 * Callers must never pass passwords, raw session tokens, or reset links.
 */
export async function writeAuditLog(
  input: AuditLogInput,
  client: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<void> {
  await client.auditLog.create({
    data: {
      actorId: input.actorId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      beforeJson: input.beforeJson,
      afterJson: input.afterJson,
      ipAddress: input.ipAddress ?? null,
    },
  });
}

/**
 * Truncates an email for safe logging in AUTH_LOGIN_FAILED when no user matches.
 */
export function truncateEmailForAudit(email: string): string {
  const trimmed = email.trim().toLowerCase();
  if (trimmed.length <= 64) {
    return trimmed;
  }
  return `${trimmed.slice(0, 61)}...`;
}
