import { db } from "../src/lib/db"
import { listIntegrations, getIntegrationDetail, rotateApiKey, testWebhook, disableIntegration, enableIntegration, healthCheck } from "../src/lib/admin/integration-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Integration Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-int-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Int Admin", role: "engineering" } })
  const ctx = { adminUser: { ...adminUser, role: "engineering" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    console.log("1. listIntegrations...")
    { const r = await listIntegrations(); assert(r.rows.length >= 11, "Returns ≥11 integrations"); assert(r.rows.some((i: any) => i.name === "razorpay"), "Includes razorpay") }
    console.log("2. getIntegrationDetail...")
    { const r = await getIntegrationDetail("razorpay"); assert(r.name === "razorpay", "Name is razorpay"); assert(typeof r.status === "string", "Status is string") }
    console.log("3. rotateApiKey...")
    { const r = await rotateApiKey(ctx, "razorpay"); assert(r.newKeyMasked.includes("sk_"), "New key masked"); assert(!!r.retireOldKeyAt, "Retire date set") }
    console.log("4. testWebhook...")
    { const r = await testWebhook(ctx, "razorpay"); assert(r.success === true, "Webhook test success"); assert(typeof r.responseTime === "number", "Response time is number") }
    console.log("5. disableIntegration...")
    { const r = await disableIntegration(ctx, "whatsapp"); assert(typeof r.affectedTenantsCount === "number", "Returns affected count") }
    console.log("6. enableIntegration...")
    { await enableIntegration(ctx, "whatsapp"); assert(true, "Enable succeeded") }
    console.log("7. healthCheck...")
    { await healthCheck(); assert(true, "Health check completed") }
    console.log()
  } finally {
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`=== Admin Integration: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
