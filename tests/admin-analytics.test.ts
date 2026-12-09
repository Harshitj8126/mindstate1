import { db } from "../src/lib/db"
import { platformWide, perVertical, perPlan, funnel, retention, aiCost, errorMonitoring, realtimeActiveUsers, customReportBuilder, exportReport } from "../src/lib/admin/analytics-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Analytics Tests ===\n")
  const tenant = await db.tenant.create({ data: { name: "Analytics Test", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true } })
  await db.subscription.create({ data: { tenantId: tenant.id, plan: "growth", status: "active", amount: 999, currentPeriodEnd: new Date(Date.now() + 30 * 86400000) } })

  try {
    console.log("1. platformWide...")
    { const r = await platformWide({ range: "30d" }); assert(typeof r.mrr === "number", "MRR is number"); assert(typeof r.activeTenants === "number", "Active tenants is number"); assert(typeof r.churnRate === "number", "Churn rate is number") }
    console.log("2. perVertical...")
    { const r = await perVertical({ range: "30d" }); assert(r.rows.length > 0, "Returns rows"); assert(r.rows.some((row: any) => row.vertical === "coaching"), "Includes coaching") }
    console.log("3. perPlan...")
    { const r = await perPlan({ range: "30d" }); assert(r.rows.length > 0, "Returns rows"); assert(r.rows.some((row: any) => row.planTier === "growth"), "Includes growth") }
    console.log("4. funnel...")
    { const r = await funnel({ range: "30d" }); assert(r.steps.length === 5, "5 steps"); assert(r.steps[0].name === "Named", "Step 1 is Named") }
    console.log("5. retention...")
    { const r = await retention({ cohortMonth: new Date().toISOString().slice(0, 7) }); assert(typeof r.d1 === "number", "D1 is number"); assert(typeof r.d7 === "number", "D7 is number"); assert(typeof r.d30 === "number", "D30 is number") }
    console.log("6. aiCost...")
    { const r = await aiCost({ range: "30d", groupBy: "role" }); assert(Array.isArray(r.rows), "Rows is array") }
    console.log("7. errorMonitoring...")
    { const r = await errorMonitoring({ range: "24h" }); assert(typeof r.rate5xx === "number", "5xx rate is number") }
    console.log("8. realtimeActiveUsers...")
    { const r = await realtimeActiveUsers(); assert(typeof r.concurrentTenants === "number", "Concurrent tenants is number"); assert(typeof r.concurrentAdmins === "number", "Concurrent admins is number") }
    console.log("9. customReportBuilder...")
    { const r = await customReportBuilder({ metrics: ["tenantCount"], dimensions: ["name"], filters: {}, range: "30d" }); assert(r.rows.length > 0, "Returns rows"); assert(r.columns.includes("name"), "Columns include name") }
    console.log("10. exportReport...")
    { const r = await exportReport({ rows: [{ name: "test" }], columns: ["name"] }, "csv"); assert(r.downloadUrl.startsWith("data:"), "Download URL is data URL") }
    console.log()
  } finally {
    await db.subscription.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
  }
  console.log(`=== Admin Analytics: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
