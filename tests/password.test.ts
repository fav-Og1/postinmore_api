import { describe, expect, it } from "vitest";
import { hashPassword, isStrongPassword, verifyPassword } from "../src/modules/identity/password.service.js";

describe("password hashing", () => {
  it("requires the configured password complexity", () => {
    expect(isStrongPassword("Strong1!")).toBe(true);
    expect(isStrongPassword("weak")).toBe(false);
    expect(isStrongPassword("NO123!")).toBe(true);
    expect(isStrongPassword("NoSpecial1")).toBe(false);
  });
  it("stores a salted scrypt hash and verifies the original password", async () => {
    const password = "a-long-password-for-test-only";
    const encoded = await hashPassword(password);

    expect(encoded).not.toContain(password);
    expect(encoded).toMatch(/^scrypt\$32768\$8\$1\$/);
    await expect(verifyPassword(password, encoded)).resolves.toBe(true);
    await expect(verifyPassword("different-password", encoded)).resolves.toBe(false);
  });

  it("rejects malformed or altered hash records without deriving from untrusted parameters", async () => {
    await expect(verifyPassword("password", "scrypt$999999999$8$1$00$00")).resolves.toBe(false);
    await expect(verifyPassword("password", "not-a-hash")).resolves.toBe(false);
  });
});
