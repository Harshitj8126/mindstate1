import { db } from "../src/lib/db"
import { listTools, getToolDetail, enableToolGlobally, disableToolGlobally, enableToolPerTenant, updateToolDescription, updateToolExamples, getToolHealth, manageEdges } from "../src/lib/admin/copilot-tool-admin-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Copilot Tool Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-tool-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Tool Admin", role: "engineering" } })
  const tenant = await db.tenant.create({ data: { name: "Tool Test Tenant", businessType: "coaching" } })
  const ctx = { adminUser: { ...adminUser, role: "engineering" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  // Create test tool if not exists
  const testSlug = `test-tool-${Date.now()}`
  await db.copilotTool.create({ data: { slug: testSlug, name: "Test Tool", description: "A test tool", inputSchema: "{}", handlerRef: "service:test", method: "service", enabled: true } })

  try {
    // 1. listTools
    console.log("1. listTools...")
    {
      const result = await listTools({ search: testSlug }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 tool")
      assert(result.rows.some(t => t.slug === testSlug), "Includes test tool")
    }
    console.log()

    // 2. getToolDetail
    console.log("2. getToolDetail...")
    {
      const detail = await getToolDetail(testSlug)
      assert(!!detail, "Tool found")
      assert(detail.name === "Test Tool", "Name correct")
      assert(!!detail.perTenantOverrides, "Overrides array present")
    }
    console.log()

    // 3. enableToolGlobally + disableToolGlobally
    console.log("3. enable/disable globally...")
    {
      await disableToolGlobally(ctx, testSlug)
      const disabled = await db.copilotTool.findUnique({ where: { slug: testSlug } })
      assert(disabled?.enabled === false, "Tool disabled")
      await enableToolGlobally(ctx, testSlug)
      const enabled = await db.copilotTool.findUnique({ where: { slug: testSlug } })
      assert(enabled?.enabled === true, "Tool re-enabled")
    }
    console.log()

    // 4. enableToolPerTenant
    console.log("4. enableToolPerTenant...")
    {
      const override = await enableToolPerTenant(ctx, testSlug, tenant.id, false, "Testing override")
      assert(override.enabled === false, "Override created with enabled=false")
      const updated = await enableToolPerTenant(ctx, testSlug, tenant.id, true, "Re-enabling")
      assert(updated.enabled === true, "Override updated to enabled=true")
    }
    console.log()

    // 5. updateToolDescription + updateToolExamples
    console.log("5. updateToolDescription + updateToolExamples...")
    {
      await updateToolDescription(ctx, testSlug, "Updated description")
      const tool = await db.copilotTool.findUnique({ where: { slug: testSlug } })
      assert(tool?.description === "Updated description", "Description updated")
      await updateToolExamples(ctx, testSlug, [{ input: "test", output: "result" }])
      const tool2 = await db.copilotTool.findUnique({ where: { slug: testSlug } })
      assert(!!tool2?.examples, "Examples updated")
    }
    console.log()

    // 6. getToolHealth
    console.log("6. getToolHealth...")
    {
      const health = await getToolHealth({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(typeof health.totalCalls30d === "number", "Total calls is number")
      assert(typeof health.avgSuccessRate === "number", "Success rate is number")
    }
    console.log()

    // 7. manageEdges
    console.log("7. manageEdges...")
    {
      // Create a second tool for the edge
      const testSlug2 = `test-tool-2-${Date.now()}`
      await db.copilotTool.create({ data: { slug: testSlug2, name: "Test Tool 2", description: "Second test", inputSchema: "{}", handlerRef: "service:test2", method: "service", enabled: true } })
      await manageEdges(ctx, testSlug, [{ fromToolSlug: testSlug, toToolSlug: testSlug2, relation: "prerequisite" }])
      const detail = await getToolDetail(testSlug)
      assert(detail.edgesFrom.length >= 1, "Edge created")
      await db.copilotTool.delete({ where: { slug: testSlug2 } })
    }
    console.log()

  } finally {
    await db.copilotCapabilityEdge.deleteMany({ where: { OR: [{ fromToolId: testSlug }, { toToolId: testSlug }] } })
    await db.tenantToolOverride.deleteMany({ where: { toolSlug: testSlug } })
    await db.copilotTool.deleteMany({ where: { slug: testSlug } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`\n=== Admin Copilot Tool: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
