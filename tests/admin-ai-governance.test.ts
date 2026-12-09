import { db } from "../src/lib/db"
import { getEmployeeRoi, getBudgetEnforcement, toggleRoleGlobally } from "../src/lib/admin/ai-employee-admin-service"
import { disableToolGlobally, enableToolGlobally } from "../src/lib/admin/copilot-tool-admin-service"
import { killSwitch } from "@/lib/admin/feature-flag-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin AI Governance Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-gov-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Gov Admin", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "Governance Test Tenant", businessType: "coaching" } })
  const ctx = { adminUser: { ...adminUser, role: "super_admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  // Create test data
  const testToolSlug = `gov-test-tool-${Date.now()}`
  await db.copilotTool.create({ data: { slug: testToolSlug, name: "Gov Test Tool", description: "Test", inputSchema: "{}", handlerRef: "service:test", method: "service", enabled: true, destructive: true, requiresConfirmation: true } })
  const flagSlug = `gov-test-flag-${Date.now()}`
  await db.featureFlag.create({ data: { tenantId: tenant.id, flag: flagSlug, enabled: true } })
  const budget = await db.copilotTenantBudget.create({ data: { tenantId: tenant.id, monthlyTokenCap: 100000, tokensUsedThisMonth: 50000 } })
  await db.aiActionProposal.create({ data: { tenantId: tenant.id, roleId: "R1", proposalType: "reminder", title: "Test", description: "Test", actionData: "{}", status: "approved", estimatedCostPaise: 100, estimatedValuePaise: 500 } })

  try {
    // 1. AI Employee ROI reflects approved proposals
    console.log("1. AI Employee ROI reflects approved proposals...")
    {
      const roi = await getEmployeeRoi({ tenantId: tenant.id, fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(roi.perRole.length >= 1, "ROI has ≥1 role")
      assert(roi.totalSavings >= 5, "Total savings ≥ ₹5 (from 500 paise value)")
    }
    console.log()

    // 2. Budget enforcement detects over-budget tenants
    console.log("2. Budget enforcement detects over-budget tenants...")
    {
      const result = await getBudgetEnforcement({ percentUsedMin: 40 })
      assert(result.tenants.some(t => t.tenantId === tenant.id), "Test tenant (50% used) appears in >40% filter")
    }
    console.log()

    // 3. Toggle role globally (disable R1)
    console.log("3. Toggle role globally (disable R1)...")
    {
      await db.aiEmployeeRoleConfig.create({ data: { tenantId: tenant.id, roleId: "R1", roleName: "Receptionist", isActive: true } })
      const result = await toggleRoleGlobally(ctx, "R1", false)
      assert(result.affectedTenantsCount >= 1, "≥1 tenant affected")
      const config = await db.aiEmployeeRoleConfig.findFirst({ where: { roleId: "R1", tenantId: tenant.id } })
      assert(config?.isActive === false, "R1 disabled for tenant")
      await toggleRoleGlobally(ctx, "R1", true) // Re-enable
    }
    console.log()

    // 4. Copilot tool disable globally
    console.log("4. Copilot tool disable globally...")
    {
      const result = await disableToolGlobally(ctx, testToolSlug)
      assert(typeof result.affectedTenantsCount === "number", "Returns affected count")
      const tool = await db.copilotTool.findUnique({ where: { slug: testToolSlug } })
      assert(tool?.enabled === false, "Tool disabled globally")
      await enableToolGlobally(ctx, testToolSlug) // Re-enable
    }
    console.log()

    // 5. Feature flag kill switch
    console.log("5. Feature flag kill switch...")
    {
      const result = await killSwitch(ctx, flagSlug)
      assert(result.affectedCount >= 1, "≥1 tenant affected")
      const flag = await db.featureFlag.findUnique({ where: { tenantId_flag: { tenantId: tenant.id, flag: flagSlug } } })
      assert(flag?.enabled === false, "Flag killed (disabled)")
    }
    console.log()

  } finally {
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.featureFlag.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTool.deleteMany({ where: { slug: testToolSlug } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`\n=== Admin AI Governance: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
