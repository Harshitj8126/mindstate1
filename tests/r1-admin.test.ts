// tests/r1-admin.test.ts
//
// R1 Receptionist — Phase 5 tests.
// Tests the metrics service, config persistence fix, API route files, and UI components.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { getR1Metrics } from "../src/lib/admin/r1-receptionist-metrics"
import { updateEmployeeConfig } from "../src/lib/admin/ai-employee-admin-service"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant() {
  const tenant = await db.tenant.create({
    data: { name: `R1 5 Test ${Date.now()}`, businessType: "retail", planTier: "growth", status: "active", profileComplete: true, ownerPhone: "+919999900000" },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r1-5-${Date.now()}@test.com`, name: "R1 5 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R1 5 Chatbot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
    update: { isActive: true },
    create: { tenantId: tenant.id, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1, monthlyFee: 999 },
  })
  return { tenant, user, chatbot }
}

async function cleanupTenant(tenantId: string, userId: string) {
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiReminderLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.chatbot.deleteMany({ where: { tenantId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R1 Phase 5 Tests — Admin Dashboard + Metrics ===\n")
  console.log("Setting up test tenant...")
  const { tenant, user } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // 1. getR1Metrics returns the metrics shape
    console.log("1. getR1Metrics returns the metrics shape...")
    {
      const range = { from: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), to: new Date() }
      const metrics = await getR1Metrics(tenant.id, range)
      assert(metrics !== null && metrics !== undefined, "metrics is not null")
      assert(typeof metrics.totalConversations === "number", "totalConversations is a number")
      assert(typeof metrics.autoResolutionRate === "number", "autoResolutionRate is a number")
      assert(typeof metrics.escalationRate === "number", "escalationRate is a number")
      assert(typeof metrics.avgResponseTimeMs === "number", "avgResponseTimeMs is a number")
      assert(typeof metrics.bookingConversionRate === "number", "bookingConversionRate is a number")
      assert(typeof metrics.orderConversionRate === "number", "orderConversionRate is a number")
      assert(metrics.csatScore === null, "csatScore is null (Phase 6)")
      assert(typeof metrics.totalRemindersSent === "number", "totalRemindersSent is a number")
      assert(typeof metrics.totalProposals === "number", "totalProposals is a number")
      assert(typeof metrics.proposalsApproved === "number", "proposalsApproved is a number")
      assert(typeof metrics.proposalsRejected === "number", "proposalsRejected is a number")
      assert(typeof metrics.proposalsAutoExecuted === "number", "proposalsAutoExecuted is a number")
      assert(metrics.autoResolutionRate >= 0 && metrics.autoResolutionRate <= 100, "autoResolutionRate is 0-100")
    }
    console.log()

    // 2. getR1Metrics with no data returns 0% rates
    console.log("2. getR1Metrics with no data returns 0% rates...")
    {
      const range = { from: new Date("2020-01-01"), to: new Date("2020-01-02") }
      const metrics = await getR1Metrics(tenant.id, range)
      assert(metrics.totalConversations === 0, "totalConversations is 0 for empty range")
      assert(metrics.autoResolutionRate === 0, "autoResolutionRate is 0 for empty range (avoid divide by zero)")
    }
    console.log()

    // 3. updateEmployeeConfig persists commandTemplateOverride
    console.log("3. updateEmployeeConfig persists commandTemplateOverride...")
    {
      const adminCtx = { adminUserId: "test-admin", ip: "127.0.0.1", userAgent: "test" }
      await updateEmployeeConfig(adminCtx, tenant.id, "R1", { commandTemplate: "Custom command for R1" })
      const config = await db.aiEmployeeRoleConfig.findFirst({ where: { tenantId: tenant.id, roleId: "R1" } })
      assert(config!.commandTemplateOverride === "Custom command for R1", "commandTemplateOverride persisted")
    }
    console.log()

    // 4. updateEmployeeConfig persists personaOverride
    console.log("4. updateEmployeeConfig persists personaOverride...")
    {
      const adminCtx = { adminUserId: "test-admin", ip: "127.0.0.1", userAgent: "test" }
      await updateEmployeeConfig(adminCtx, tenant.id, "R1", { persona: "Custom persona for R1" })
      const config = await db.aiEmployeeRoleConfig.findFirst({ where: { tenantId: tenant.id, roleId: "R1" } })
      assert(config!.personaOverride === "Custom persona for R1", "personaOverride persisted")
    }
    console.log()

    // 5. updateEmployeeConfig persists preferredLanguage
    console.log("5. updateEmployeeConfig persists preferredLanguage...")
    {
      const adminCtx = { adminUserId: "test-admin", ip: "127.0.0.1", userAgent: "test" }
      await updateEmployeeConfig(adminCtx, tenant.id, "R1", { preferredLanguage: "hinglish" })
      const config = await db.aiEmployeeRoleConfig.findFirst({ where: { tenantId: tenant.id, roleId: "R1" } })
      assert(config!.preferredLanguage === "hinglish", "preferredLanguage persisted")
    }
    console.log()

    // 6. updateEmployeeConfig persists isActive toggle
    console.log("6. updateEmployeeConfig persists isActive toggle...")
    {
      const adminCtx = { adminUserId: "test-admin", ip: "127.0.0.1", userAgent: "test" }
      await updateEmployeeConfig(adminCtx, tenant.id, "R1", { isActive: false })
      const config = await db.aiEmployeeRoleConfig.findFirst({ where: { tenantId: tenant.id, roleId: "R1" } })
      assert(config!.isActive === false, "isActive is false after toggle off")
      await updateEmployeeConfig(adminCtx, tenant.id, "R1", { isActive: true })
    }
    console.log()

    // 7. Tenant.ownerPhone field exists + persists
    console.log("7. Tenant.ownerPhone field exists + persists...")
    {
      assert(tenant.ownerPhone === "+919999900000", `ownerPhone is set (got: ${tenant.ownerPhone})`)
      await db.tenant.update({ where: { id: tenant.id }, data: { ownerPhone: "+919999900099" } })
      const updated = await db.tenant.findUnique({ where: { id: tenant.id }, select: { ownerPhone: true } })
      assert(updated!.ownerPhone === "+919999900099", "ownerPhone updated to new value")
    }
    console.log()

    // 8. API route files exist
    console.log("8. API route files exist...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/metrics/route.ts"), "metrics route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/conversations/route.ts"), "conversations route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/escalations/route.ts"), "escalations route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/escalations/[id]/respond/route.ts"), "escalations/[id]/respond route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/pending-proposals/route.ts"), "pending-proposals route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/pending-proposals/[id]/approve/route.ts"), "approve route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/pending-proposals/[id]/reject/route.ts"), "reject route exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/admin/r1-receptionist/config/route.ts"), "config route exists")
    }
    console.log()

    // 9. R1 Receptionist dashboard tab component file exists
    console.log("9. R1 Receptionist dashboard tab component file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/tabs/r1-receptionist-tab.tsx"), "r1-receptionist-tab.tsx exists")
    }
    console.log()

    // 10. Pending Proposals panel component file exists
    console.log("10. Pending Proposals panel component file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/r1-pending-proposals-panel.tsx"), "r1-pending-proposals-panel.tsx exists")
    }
    console.log()

    // 11. escalation-service uses tenant.ownerPhone
    console.log("11. escalation-service uses tenant.ownerPhone...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r1-receptionist/escalation-service.ts", "utf-8")
      assert(code.includes("ownerPhone"), "escalation-service code contains 'ownerPhone'")
      assert(code.includes("whatsappNumber"), "escalation-service code still has 'whatsappNumber' as fallback")
      assert(code.includes("ownerPhone || tenant.whatsappNumber") || code.includes("ownerPhone || whatsappNumber"), "escalation-service prefers ownerPhone over whatsappNumber")
    }
    console.log()

    // 12. proactive-tick-executor uses tenant.ownerPhone
    console.log("12. proactive-tick-executor uses tenant.ownerPhone...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r1-receptionist/proactive-tick-executor.ts", "utf-8")
      assert(code.includes("ownerPhone"), "proactive-tick-executor code contains 'ownerPhone'")
      assert(code.includes("ownerPhone || tenant?.whatsappNumber") || code.includes("ownerPhone ||"), "proactive-tick-executor prefers ownerPhone")
    }
    console.log()

    // 13. Metrics service file exists
    console.log("13. Metrics service file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/admin/r1-receptionist-metrics.ts"), "r1-receptionist-metrics.ts exists")
    }
    console.log()

    // 14. whatsapp-service uses ownerPhone for owner routing
    console.log("14. whatsapp-service uses ownerPhone for owner routing...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/whatsapp-service.ts", "utf-8")
      assert(code.includes("ownerPhoneForRouting"), "whatsapp-service has ownerPhoneForRouting variable")
      assert(code.includes("tenant.ownerPhone || tenant.whatsappNumber") || code.includes("ownerPhone || tenant.whatsappNumber"), "whatsapp-service prefers ownerPhone")
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 5 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
