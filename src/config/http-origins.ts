export const allowedHttpOrigins = [
  "http://localhost:8445",
  "https://localhost:8445",
  "https://footer-task-relight.ngrok-free.dev",
  "https://app.skmengineeringservices.com",
] as const;

export const allowedHttpOriginSet = new Set<string>(allowedHttpOrigins);
