import { db } from "../src/lib/db"
import { listSubscriptions, getSubscriptionDetail, changePlan, cancelSubscription, issueRefund, approveRefund, issueCredit, approveCredit, extendTrial, listRefunds, reconciliation, generateGstInvoice } from "../src/lib/admin/billing-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Billing Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-billing-${Date.now()}@mindstack.ai`, hashedPassword: hashAdminPassword("Test@2026Pass"), name: "Test Billing", role: "billing_agent" } })
  const superAdmin = await db.adminUser.create({ data: { email: `test-billing-super-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Super", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "Billing Test Tenant", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true, gstin: "27AAACR5055K1Z5" } })
  const sub = await db.subscription.create({ data: { tenantId: tenant.id, plan: "growth", status: "active", amount: 999, currentPeriodEnd: new Date(Date.now() + 30 * 86400000) } })
  const billingCtx = { adminUser: { ...adminUser, role: "billing_agent" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }
  const superCtx = { adminUser: { ...superAdmin, role: "super_admin" }, adminUserId: superAdmin.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listSubscriptions
    console.log("1. listSubscriptions...")
    {
      const result = await listSubscriptions({ status: "active" }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 active subscription")
      assert(result.rows.some(r => r.id === sub.id), "Includes test subscription")
    }
    console.log()

    // 2. getSubscriptionDetail
    console.log("2. getSubscriptionDetail...")
    {
      const detail = await getSubscriptionDetail(sub.id)
      assert(detail.plan === "growth", "Plan is growth")
      assert(detail.tenant.name === "Billing Test Tenant", "Tenant name correct")
    }
    console.log()

    // 3. changePlan
    console.log("3. changePlan...")
    {
      const result = await changePlan(billingCtx, sub.id, "professional", true)
      assert(result.oldPlan === "growth", "Old plan is growth")
      assert(result.newPlan === "professional", "New plan is professional")
      const updated = await db.subscription.findUnique({ where: { id: sub.id } })
      assert(updated?.plan === "professional", "Plan updated in DB")
    }
    console.log()

    // 4. cancelSubscription
    console.log("4. cancelSubscription...")
    {
      await cancelSubscription(billingCtx, sub.id, "Testing cancellation", true)
      const cancelled = await db.subscription.findUnique({ where: { id: sub.id } })
      assert(cancelled?.status === "cancelled", "Status is cancelled")
      // Reactivate for next tests
      await db.subscription.update({ where: { id: sub.id }, data: { status: "active" } })
    }
    console.log()

    // 5. issueRefund (auto-approve ≤ ₹10K)
    console.log("5. issueRefund (auto-approve)...")
    {
      const refund = await issueRefund(billingCtx, sub.id, { amount: 500, reason: "Partial refund test" })
      assert(refund.status === "approved", "Auto-approved (≤ ₹10K by billing_agent)")
      const executed = await db.billingAdjustment.findUnique({ where: { id: refund.id } })
      assert(executed?.status === "executed", "Refund executed")
    }
    console.log()

    // 6. issueRefund (> ₹10K → pending, then approve)
    console.log("6. issueRefund (> ₹10K → pending + approve)...")
    {
      const refund = await issueRefund(billingCtx, sub.id, { amount: 15000, reason: "Large refund test" })
      assert(refund.status === "pending", "Pending (> ₹10K)")
      await approveRefund(superCtx, refund.id)
      const approved = await db.billingAdjustment.findUnique({ where: { id: refund.id } })
      assert(approved?.status === "executed", "Approved + executed by super_admin")
    }
    console.log()

    // 7. issueCredit
    console.log("7. issueCredit...")
    {
      const credit = await issueCredit(billingCtx, sub.id, { amount: 200, reason: "Service credit" })
      assert(credit.status === "approved", "Auto-approved (≤ ₹10K)")
    }
    console.log()

    // 8. extendTrial
    console.log("8. extendTrial...")
    {
      await extendTrial(billingCtx, sub.id, 7, "Testing trial extension")
      const updated = await db.subscription.findUnique({ where: { id: sub.id } })
      assert(!!updated?.trialEndsAt, "Trial extended")
      try { await extendTrial(billingCtx, sub.id, 30, "Too long"); assert(false, "Should throw for >14 days by billing_agent") }
      catch (e: any) { assert(e.message.includes("super_admin"), "Throws for >14 days") }
    }
    console.log()

    // 9. generateGstInvoice
    console.log("9. generateGstInvoice...")
    {
      const result = await generateGstInvoice(billingCtx, sub.id)
      assert(!!result.invoiceNumber, "GST invoice generated")
      assert(result.invoiceNumber.includes("GST/"), "Invoice number format correct")
      const invoice = await db.universalInvoice.findFirst({ where: { tenantId: tenant.id, kind: "invoice" }, orderBy: { createdAt: "desc" } })
      assert(!!invoice, "UniversalInvoice created")
      assert(invoice?.customerGstin === "27AAACR5055K1Z5", "GSTIN on invoice")
    }
    console.log()

    // 10. reconciliation
    console.log("10. reconciliation...")
    {
      const result = await reconciliation(billingCtx, { month: "2026-10", csvData: "test,data\n1,2" })
      assert(typeof result.totalLines === "number", "Returns totalLines")
    }
    console.log()

  } finally {
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.billingAdjustment.deleteMany({ where: { tenantId: tenant.id } })
    await db.subscription.deleteMany({ where: { id: sub.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: { in: [adminUser.id, superAdmin.id] } } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: { in: [adminUser.id, superAdmin.id] } } })
  }

  console.log(`\n=== Admin Billing: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
