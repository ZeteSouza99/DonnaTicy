import { PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { z } from "zod";
import { seedPassword } from "./seed-password";

export async function provisionAdmin(prisma: PrismaClient): Promise<void> {
  const email = z.email().parse(process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase());
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended('donnaticy-primary-admin', 0))`;
    const owner = await tx.user.findUnique({ where: { primaryAdmin: true } });
    if (owner && owner.email !== email) throw new Error("Esta instalação já tem uma conta administradora.");
    const existing = owner ?? await tx.user.findUnique({ where: { email } });
    if (existing) {
      if (!existing.isActive || existing.deletedAt || existing.role !== "SUPER_ADMIN") {
        throw new Error("A conta configurada precisa ser uma administradora ativa.");
      }
      if (!existing.primaryAdmin) {
        await tx.user.update({ where: { id: existing.id, role: "SUPER_ADMIN", isActive: true, deletedAt: null },
          data: { primaryAdmin: true, tokenVersion: { increment: 1 } } });
      }
      return;
    }
    const candidates = await tx.user.count({ where: { role: "SUPER_ADMIN", isActive: true, deletedAt: null } });
    if (candidates) throw new Error("Defina SEED_ADMIN_EMAIL com o e-mail de uma das contas administradoras existentes.");
    await tx.user.create({ data: {
      email, name: process.env.SEED_ADMIN_NAME?.trim() || "Administrador",
      passwordHash: await hash(seedPassword("SEED_ADMIN_PASSWORD"), 12),
      role: "SUPER_ADMIN", primaryAdmin: true, mustChangePassword: true,
    } });
  });
}
