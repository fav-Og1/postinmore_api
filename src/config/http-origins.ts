import { env } from "./env.js";

const builtInOrigins = [
  "http://localhost:8443",
  "https://localhost:8443",
  "https://footer-task-relight.ngrok-free.dev",
  "https://postinmore.trustytech.com.ng",
] as const;

export const allowedHttpOrigins = [
  ...new Set([
    ...builtInOrigins,
    ...env.corsOrigins,
  ]),
] as const;

export const allowedHttpOriginSet = new Set<string>(allowedHttpOrigins);
