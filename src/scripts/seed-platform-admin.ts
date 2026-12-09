import { prisma } from "../database/prisma.js";
import { hashPassword } from "../modules/identity/password.service.js";

const email = (process.env.PLATFORM_ADMIN_EMAIL || "support@postinmore.trustytech.com.ng").trim().toLowerCase();
const initialPassword = process.env.PLATFORM_ADMIN_INITIAL_PASSWORD;

if (!initialPassword) throw new Error("Set PLATFORM_ADMIN_INITIAL_PASSWORD before seeding the platform administrator");

try {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.isPlatformAdmin) {
      console.log(`Platform administrator ${email} already exists; credentials were left unchanged.`);
    } else {
      if (process.env.PLATFORM_ADMIN_PROMOTE_EXISTING !== "true") throw new Error(`A regular account already uses ${email}; set PLATFORM_ADMIN_PROMOTE_EXISTING=true to explicitly promote and reset it`);
      await prisma.user.update({ where: { id: existing.id }, data: { passwordHash: await hashPassword(initialPassword), emailVerifiedAt: existing.emailVerifiedAt ?? new Date(), isPlatformAdmin: true, mustChangePassword: true } });
      console.log(`Promoted ${email} to platform admin. Change the initial password immediately after signing in.`);
    }
  } else {
    const passwordHash = await hashPassword(initialPassword);
    await prisma.user.create({ data: {
      email,
      passwordHash,
      displayName: "Postinmore Platform Admin",
      emailVerifiedAt: new Date(),
      isPlatformAdmin: true,
      mustChangePassword: true,
    } });
    console.log(`Seeded platform administrator ${email}. Change the initial password immediately after signing in.`);
  }
} finally {
  await prisma.$disconnect();
}
