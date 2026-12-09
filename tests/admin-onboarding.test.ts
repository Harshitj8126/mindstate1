import { db } from "../src/lib/db"
import { listOnboardingTenants, getOnboardingDetail, assignSpecialist, sendReminder, logCall, completeStepOnBehalf, funnelAnalytics } from "../src/lib/admin/onboarding-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Onboarding Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-onb-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Onboarding", role: "onboarding_specialist" } })
  const tenant = await db.tenant.create({ data: { name: "Onboarding Test Tenant", businessType: "coaching", planTier: "growth", profileComplete: false } })
  const adminCtx = { adminUser: { ...adminUser, role: "onboarding_specialist" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listOnboardingTenants
    console.log("1. listOnboardingTenants...")
    {
      const result = await listOnboardingTenants({}, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 onboarding tenant")
      assert(result.rows.some(r => r.id === tenant.id), "Includes test tenant")
      assert(typeof result.rows[0].completionPct === "number", "Completion % computed")
    }
    console.log()

    // 2. getOnboardingDetail
    console.log("2. getOnboardingDetail...")
    {
      const detail = await getOnboardingDetail(tenant.id)
      assert(!!detail.tenant, "Tenant info present")
      assert(detail.step1Named === false, "Step 1 not done initially")
    }
    console.log()

    // 3. assignSpecialist
    console.log("3. assignSpecialist...")
    {
      await assignSpecialist(adminCtx, tenant.id, adminUser.id)
      const detail = await getOnboardingDetail(tenant.id)
      assert(detail.assignedSpecialistId === adminUser.id, "Specialist assigned")
    }
    console.log()

    // 4. sendReminder
    console.log("4. sendReminder...")
    {
      await sendReminder(adminCtx, tenant.id, "email")
      const detail = await getOnboardingDetail(tenant.id)
      assert(!!detail.lastReminderSentAt, "lastReminderSentAt set")
    }
    console.log()

    // 5. logCall
    console.log("5. logCall...")
    {
      await logCall(adminCtx, tenant.id, { outcome: "reached", notes: "Tenant is happy" })
      const detail = await getOnboardingDetail(tenant.id)
      assert(!!detail.lastCallAt, "lastCallAt set")
      assert(detail.lastCallNotes === "Tenant is happy", "Notes saved")
    }
    console.log()

    // 6. completeStepOnBehalf
    console.log("6. completeStepOnBehalf...")
    {
      try { await completeStepOnBehalf(adminCtx, tenant.id, 1, false); assert(false, "Should throw without consent") }
      catch (e: any) { assert(e.message.includes("Consent required"), "Throws without consent") }
      await completeStepOnBehalf(adminCtx, tenant.id, 1, true)
      const detail = await getOnboardingDetail(tenant.id)
      assert(detail.step1Named === true, "Step 1 completed")
    }
    console.log()

    // 7. funnelAnalytics
    console.log("7. funnelAnalytics...")
    {
      const result = await funnelAnalytics({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(result.steps.length === 5, "5 steps returned")
      assert(result.steps[0].name === "Named", "Step 1 is Named")
      assert(typeof result.steps[0].count === "number", "Step count is number")
      assert(typeof result.steps[0].completionRate === "number", "Completion rate is number")
    }
    console.log()

  } finally {
    await db.onboardingChecklist.deleteMany({ where: { tenantId: tenant.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Onboarding: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
