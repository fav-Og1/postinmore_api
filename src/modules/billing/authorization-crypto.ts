import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../../Utils/errors.js";

function decodeKey(encodedKey: string): Buffer {
  const key = Buffer.from(encodedKey, "base64");
  if (key.length !== 32) {
    throw new AppError(503, "PAYMENT_ENCRYPTION_NOT_CONFIGURED", "A valid 32-byte payment authorization encryption key is required");
  }
  return key;
}

export function encryptAuthorizationCode(code: string, encodedKey: string): string {
  const key = decodeKey(encodedKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptAuthorizationCode(encrypted: string, encodedKey: string): string {
  const [version, encodedIv, encodedTag, encodedCiphertext, ...unexpected] = encrypted.split(".");
  if (version !== "v1" || !encodedIv || !encodedTag || !encodedCiphertext || unexpected.length > 0) {
    throw new AppError(500, "PAYMENT_AUTHORIZATION_INVALID", "Stored payment authorization data is invalid");
  }
  const key = decodeKey(encodedKey);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(encodedIv, "base64url"));
  decipher.setAuthTag(Buffer.from(encodedTag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
