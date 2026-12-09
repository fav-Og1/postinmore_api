export type PlatformAdminGate = "ALLOWED" | "NOT_PLATFORM_ADMIN" | "PASSWORD_CHANGE_REQUIRED";

export function getPlatformAdminGate(user: { isPlatformAdmin: boolean; mustChangePassword: boolean } | null): PlatformAdminGate {
  if (!user?.isPlatformAdmin) return "NOT_PLATFORM_ADMIN";
  if (user.mustChangePassword) return "PASSWORD_CHANGE_REQUIRED";
  return "ALLOWED";
}
