import bcrypt from "bcryptjs";

export const BCRYPT_ROUNDS = 12;

/**
 * Precomputed cost-12 bcrypt hash used when no user matches during login
 * so `verifyPassword` still runs and equalizes response timing.
 */
export const DUMMY_BCRYPT_HASH =
  "$2b$12$C6UzMDM.H6dfI/f/IKcEeO6q8xQeX5zJ4iD8wE0v2m3h4j5k6l7m8";

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  plain: string,
  hash: string,
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
