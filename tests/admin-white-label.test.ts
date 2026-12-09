import { db } from "../src/lib/db"
import { listResellers, getResellerDetail, createReseller, updateReseller, suspendReseller, reinstateReseller, addResellerTenant, removeResellerTenant, revenueSharePayouts } from "../src/lib/admin/reseller-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin White-Label Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-res-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Reseller Admin", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "Reseller Test Tenant", businessType: "coaching", planTier: "growth", status: "active" } })
  await db.subscription.create({ data: { tenantId: tenant.id, plan: "growth", status: "active", amount: 999, currentPeriodEnd: new Date(Date.now() + 30 * 86400000) } })
  const ctx = { adminUser: { ...adminUser, role: "super_admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    console.log("1. createReseller...")
    { const r = await createReseller(ctx, { name: "Test Reseller", revenueSharePercent: 20, customDomain: "admin.test.com" }); assert(!!r.id, "Reseller created"); assert(r.revenueSharePercent === 20, "Revenue share 20%"); assert(r.status === "active", "Status is active"); var resellerId = r.id }
    console.log("2. listResellers...")
    { const r = await listResellers({}, { limit: 10, offset: 0 }); assert(r.total >= 1, "Returns ≥1 reseller") }
    console.log("3. getResellerDetail...")
    { const r = await getResellerDetail(resellerId); assert(r.name === "Test Reseller", "Name correct") }
    console.log("4. addResellerTenant...")
    { await addResellerTenant(ctx, resellerId, tenant.id); const r = await getResellerDetail(resellerId); assert(r.tenants.length >= 1, "Tenant added") }
    console.log("5. revenueSharePayouts...")
    { const r = await revenueSharePayouts(ctx, resellerId, new Date().toISOString().slice(0, 7)); assert(typeof r.grossMrr === "number", "Gross MRR is number"); assert(typeof r.payoutAmount === "number", "Payout amount is number"); assert(r.payoutStatus === "processed", "Payout processed") }
    console.log("6. removeResellerTenant...")
    { await removeResellerTenant(ctx, resellerId, tenant.id); const r = await getResellerDetail(resellerId); assert(r.tenants.length === 0, "Tenant removed") }
    console.log("7. suspendReseller + reinstateReseller...")
    { await suspendReseller(ctx, resellerId, "Testing suspension"); const s = await db.reseller.findUnique({ where: { id: resellerId } }); assert(s?.status === "suspended", "Reseller suspended"); await reinstateReseller(ctx, resellerId); const r = await db.reseller.findUnique({ where: { id: resellerId } }); assert(r?.status === "active", "Reseller reinstated") }
    console.log("8. updateReseller...")
    { await updateReseller(ctx, resellerId, { name: "Updated Reseller" }); const r = await db.reseller.findUnique({ where: { id: resellerId } }); assert(r?.name === "Updated Reseller", "Name updated") }
    console.log()
  } finally {
    await db.subscription.deleteMany({ where: { tenantId: tenant.id } })
    await db.resellerTenant.deleteMany({ where: { resellerId: resellerId } }).catch(() => {})
    await db.reseller.deleteMany({ where: { id: resellerId } }).catch(() => {})
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`=== Admin White-Label: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
