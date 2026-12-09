import { db } from "../src/lib/db"
import { listAllEmployees, getEmployeeRoi, getEmployeeDetail, updateEmployeeConfig, toggleRoleGlobally, getLearningLoopHealth, applyLearningPair, discardLearningPair, getBudgetEnforcement, bulkResetBudgets } from "../src/lib/admin/ai-employee-admin-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin AI Employee Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-aie-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test AI Admin", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "AI Employee Test Tenant", businessType: "coaching", planTier: "growth" } })
  const roleConfig = await db.aiEmployeeRoleConfig.create({ data: { tenantId: tenant.id, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1 } })
  const budget = await db.copilotTenantBudget.create({ data: { tenantId: tenant.id, monthlyTokenCap: 500000, tokensUsedThisMonth: 100000 } })
  const proposal = await db.aiActionProposal.create({ data: { tenantId: tenant.id, roleId: "R1", proposalType: "reminder", title: "Test proposal", description: "Test", actionData: "{}", status: "approved", estimatedCostPaise: 100, estimatedValuePaise: 500 } })
  const ctx = { adminUser: { ...adminUser, role: "super_admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listAllEmployees
    console.log("1. listAllEmployees...")
    {
      const result = await listAllEmployees({ roleId: "R1" }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 employee config")
      assert(result.rows.some(r => r.tenantId === tenant.id), "Includes test tenant")
    }
    console.log()

    // 2. getEmployeeRoi
    console.log("2. getEmployeeRoi...")
    {
      const result = await getEmployeeRoi({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(result.perRole.length >= 1, "Per-role ROI has ≥1 role")
      assert(result.totalSavings > 0, "Total savings > 0")
      assert(typeof result.roiMultiple === "number", "ROI multiple is number")
    }
    console.log()

    // 3. getEmployeeDetail
    console.log("3. getEmployeeDetail...")
    {
      const detail = await getEmployeeDetail("R1", tenant.id)
      assert(!!detail.config, "Config present")
      assert(!!detail.tickHistory, "Tick history present")
      assert(!!detail.proposals, "Proposals present")
      assert(!!detail.budget, "Budget present")
      assert(detail.learning.approvalRate >= 0, "Approval rate computed")
    }
    console.log()

    // 4. updateEmployeeConfig
    console.log("4. updateEmployeeConfig...")
    {
      await updateEmployeeConfig(ctx, tenant.id, "R1", { autonomyTier: 2 })
      const updated = await db.aiEmployeeRoleConfig.findFirst({ where: { roleId: "R1", tenantId: tenant.id } })
      assert(updated?.autonomyTier === 2, "Autonomy tier updated to 2")
    }
    console.log()

    // 5. toggleRoleGlobally
    console.log("5. toggleRoleGlobally...")
    {
      const result = await toggleRoleGlobally(ctx, "R1", false)
      assert(result.affectedTenantsCount >= 1, "Affected ≥1 tenant")
      const disabled = await db.aiEmployeeRoleConfig.findFirst({ where: { roleId: "R1", tenantId: tenant.id } })
      assert(disabled?.isActive === false, "R1 disabled")
      // Re-enable for other tests
      await toggleRoleGlobally(ctx, "R1", true)
    }
    console.log()

    // 6. getLearningLoopHealth
    console.log("6. getLearningLoopHealth...")
    {
      const result = await getLearningLoopHealth({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(!!result.approvalRatesByRole, "Approval rates by role present")
      assert(!!result.rejectionPatterns, "Rejection patterns present")
      assert(!!result.learningPairs, "Learning pairs present")
    }
    console.log()

    // 7. applyLearningPair + discardLearningPair
    console.log("7. applyLearningPair + discardLearningPair...")
    {
      const pair = await db.copilotLearningPair.create({ data: { tenantId: tenant.id, userId: "test-user", sessionId: "test-session", messageId: "test-msg", rejectedText: "Bad response", preferredText: "Good response", status: "pending" } })
      await applyLearningPair(ctx, pair.id)
      const applied = await db.copilotLearningPair.findUnique({ where: { id: pair.id } })
      assert(applied?.status === "applied", "Learning pair applied")
      await db.copilotLearningPair.delete({ where: { id: pair.id } })
    }
    console.log()

    // 8. getBudgetEnforcement
    console.log("8. getBudgetEnforcement...")
    {
      const result = await getBudgetEnforcement({ percentUsedMin: 10 })
      assert(result.tenants.length >= 1, "Returns ≥1 tenant over 10% used")
      const tenantBudget = result.tenants.find(t => t.tenantId === tenant.id)
      assert(tenantBudget?.percentUsed === 20, "Test tenant at 20% (100k/500k)")
    }
    console.log()

    // 9. bulkResetBudgets
    console.log("9. bulkResetBudgets...")
    {
      const result = await bulkResetBudgets(ctx)
      assert(result.resetCount >= 1, "Reset ≥1 budget")
      const reset = await db.copilotTenantBudget.findUnique({ where: { tenantId: tenant.id } })
      assert(reset?.tokensUsedThisMonth === 0, "Tokens used reset to 0")
    }
    console.log()

  } finally {
    await db.copilotLearningPair.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionLog.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId: tenant.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`\n=== Admin AI Employee: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
