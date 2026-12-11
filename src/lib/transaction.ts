import { Prisma, type PrismaClient } from "@prisma/client";
import { ConflictError } from "@/lib/errors";

export async function serializableTransaction<T>(
  client: PrismaClient,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  options?: { timeout?: number },
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await client.$transaction(work, {
        ...options,
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2034"
      ) {
        throw error;
      }
    }
  }

  throw new ConflictError(
    "Another update happened at the same time. Please reload and try again.",
  );
}
