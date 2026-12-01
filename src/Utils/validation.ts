import { z, type ZodType } from "zod";
import { AppError } from "./errors.js";

export function parseBody<T extends ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; ");
    throw new AppError(400, "VALIDATION_ERROR", details);
  }
  return result.data;
}
