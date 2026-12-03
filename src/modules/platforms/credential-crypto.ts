import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../../Utils/errors.js";

const VERSION = "v1";

function keyBytes(configured: string): Buffer {
  let key: Buffer;
  if (/^[a-f0-9]{64}$/i.test(configured)) key = Buffer.from(configured, "hex");
  else key = Buffer.from(configured, "base64");
  if (key.length !== 32) {
    throw new AppError(503, "PLATFORM_CREDENTIAL_ENCRYPTION_NOT_CONFIGURED", "Platform credential encryption requires a 32-byte key");
  }
  return key;
}

export function encryptPlatformCredential(value: string, configuredKey: string): string {
  if (!configuredKey) throw new AppError(503, "PLATFORM_CREDENTIAL_ENCRYPTION_NOT_CONFIGURED", "Platform credential encryption is not configured");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyBytes(configuredKey), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptPlatformCredential(value: string, configuredKey: string): string {
  const [version, ivText, tagText, ciphertextText] = value.split(".");
  if (version !== VERSION || !ivText || !tagText || !ciphertextText || !configuredKey) {
    throw new AppError(500, "PLATFORM_CREDENTIAL_DECRYPTION_FAILED", "The stored platform credential could not be decrypted");
  }
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyBytes(configuredKey), Buffer.from(ivText, "base64url"));
    decipher.setAuthTag(Buffer.from(tagText, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new AppError(500, "PLATFORM_CREDENTIAL_DECRYPTION_FAILED", "The stored platform credential could not be decrypted");
  }
}
