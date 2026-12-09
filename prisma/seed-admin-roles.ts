// prisma/seed-admin-roles.ts
//
// Admin Panel Phase 1 — Seed default roles + first super_admin.
// Run via: bun run db:seed:admin-roles

import { db } from "../src/lib/db"
import { seedDefaultRoles } from "../src/lib/admin/rbac-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

async function main() {
  console.log("=== Admin Panel — Seeding default roles + first super_admin ===\n")

  // 1. Seed 7 default roles
  console.log("Seeding 7 admin roles...")
  await seedDefaultRoles()
  console.log("  ✓ 7 roles seeded (super_admin, admin, support_agent, billing_agent, onboarding_specialist, compliance_officer, engineering)")

  // 2. Create first super_admin if not exists
  const email = process.env.FIRST_SUPER_ADMIN_EMAIL || "admin@mindstack.ai"
  const password = process.env.FIRST_SUPER_ADMIN_PASSWORD || "MindStack@2026"

  const existing = await db.adminUser.findUnique({ where: { email } })
  if (existing) {
    console.log(`\n  ✓ Super admin already exists: ${email} (skipping)`)
  } else {
    console.log(`\nCreating first super_admin: ${email}`)
    await db.adminUser.create({
      data: {
        email,
        hashedPassword: hashAdminPassword(password),
        name: "Super Admin",
        role: "super_admin",
        scope: JSON.stringify({ allowedSections: [], allowedVerticals: [], maskedPII: false, ipAllowlist: [] }),
        isActive: true,
        twoFactorEnabled: false,
      },
    })
    console.log(`  ✓ Super admin created: ${email}`)
    console.log(`  ⚠  Password: ${password} (change on first login!)`)
    console.log(`  ⚠  2FA not enabled — set up on first login via /admin/auth/2fa`)
  }

  console.log("\nDone.")
}

main().catch((e) => {
  console.error("Seed failed:", e)
  process.exit(1)
})
