import { createHmac, timingSafeEqual } from "node:crypto";

function equalHexDigest(actual: string, expected: string): boolean {
  if (!/^[0-9a-f]{128}$/i.test(actual) || !/^[0-9a-f]{128}$/i.test(expected)) return false;
  const actualBytes = Buffer.from(actual, "hex");
  const expectedBytes = Buffer.from(expected, "hex");
  return timingSafeEqual(actualBytes, expectedBytes);
}

export function verifyLegacyPaystackSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha512", secret).update(rawBody).digest("hex");
  return equalHexDigest(signature, expected);
}
