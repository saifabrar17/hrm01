// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DUMMY_BCRYPT_HASH,
  hashPassword,
  verifyPassword,
} from "@/modules/auth/password";
import { passwordSchema } from "@/modules/auth/schemas";

describe("password helper & schema", () => {
  it("hashes and verifies a valid password", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).not.toBe("correct horse battery staple");
    expect(hash.startsWith("$2")).toBe(true);

    await expect(
      verifyPassword("correct horse battery staple", hash),
    ).resolves.toBe(true);
    await expect(verifyPassword("wrong password here", hash)).resolves.toBe(
      false,
    );
  });

  it("rejects passwords shorter than 10 characters", () => {
    const result = passwordSchema.safeParse("123456789");
    expect(result.success).toBe(false);
  });

  it("allows 10+ character passwords without forced composition rules", () => {
    expect(passwordSchema.safeParse("alllowercase").success).toBe(true);
    expect(passwordSchema.safeParse("1234567890").success).toBe(true);
  });

  it("rejects passwords exceeding 72 UTF-8 bytes", () => {
    const ascii73 = "a".repeat(73);
    expect(passwordSchema.safeParse(ascii73).success).toBe(false);

    // 25 four-byte emojis = 100 bytes (> 72 bytes) even though length is 25
    const emoji25 = "😀".repeat(25);
    expect(passwordSchema.safeParse(emoji25).success).toBe(false);

    const ascii72 = "a".repeat(72);
    expect(passwordSchema.safeParse(ascii72).success).toBe(true);
  });

  it("verifies against DUMMY_BCRYPT_HASH without throwing", async () => {
    await expect(verifyPassword("anything", DUMMY_BCRYPT_HASH)).resolves.toBe(
      false,
    );
  });
});
