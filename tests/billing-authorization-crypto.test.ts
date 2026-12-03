import { describe, expect, it } from "vitest";
import { decryptAuthorizationCode, encryptAuthorizationCode } from "../src/modules/billing/authorization-crypto.js";

const key = Buffer.alloc(32, 7).toString("base64");

describe("payment authorization encryption", () => {
  it("encrypts authorization codes and decrypts only with the matching key", () => {
    const encrypted = encryptAuthorizationCode("AUTH_test_secret", key);
    expect(encrypted).not.toContain("AUTH_test_secret");
    expect(decryptAuthorizationCode(encrypted, key)).toBe("AUTH_test_secret");
  });

  it("rejects malformed or unauthentic encrypted values", () => {
    expect(() => decryptAuthorizationCode("invalid", key)).toThrow();
    const encrypted = encryptAuthorizationCode("AUTH_test_secret", key);
    expect(() => decryptAuthorizationCode(encrypted, Buffer.alloc(32, 8).toString("base64"))).toThrow();
  });
});
