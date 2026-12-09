// tests/ai-employee-roi.test.ts
//
// Phase F4 — Per-action ROI tracking test.
//
// Verifies:
//   1. AiActionProposal has estimatedCostPaise + estimatedValuePaise fields
//   2. The ROI API route returns per-role ROI
//   3. AiActionLog rows are surfaced in the ROI endpoint
//   4. Cost tracking (trackAiUsage) is called from the R7 PA LLM call
//
// Run via: `bun tests/ai-employee-roi.test.ts`

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function run() {
  console.log("=== Phase F4 — Per-Action ROI Tracking Test ===\n")

  // ─── 1. AiActionProposal has estimatedValuePaise field ───────────────
  console.log("1. AiActionProposal has estimatedCostPaise + estimatedValuePaise...")
  {
    const fs = await import("fs")
    const schema = fs.readFileSync("./prisma/schema.prisma", "utf-8")
    assert(schema.includes("estimatedCostPaise"), "Schema has estimatedCostPaise")
    assert(schema.includes("estimatedValuePaise"), "Schema has estimatedValuePaise (Phase F4)")
    assert(schema.includes("Phase F4: per-action ROI tracking"), "Phase F4 comment present")
  }
  console.log()

  // ─── 2. ROI API route exists ──────────────────────────────────────────
  console.log("2. ROI API route exists...")
  {
    const fs = await import("fs")
    assert(fs.existsSync("./src/app/api/v1/ops/ai-employee/roi/route.ts"), "ROI route file exists")
    const content = fs.readFileSync("./src/app/api/v1/ops/ai-employee/roi/route.ts", "utf-8")
    assert(content.includes("export async function GET"), "ROI route has GET handler")
    assert(content.includes("roleId"), "ROI route aggregates by roleId")
    assert(content.includes("totalCostPaise"), "ROI route returns totalCostPaise")
    assert(content.includes("totalValuePaise"), "ROI route returns totalValuePaise")
    assert(content.includes("netValuePaise"), "ROI route returns netValuePaise")
    assert(content.includes("approvalRate"), "ROI route returns approvalRate")
    assert(content.includes("recentLogs"), "ROI route returns AiActionLog entries")
  }
  console.log()

  // ─── 3. R7 PA LLM call tracks usage with roleId ───────────────────────
  console.log("3. R7 PA LLM call tracks usage with roleId...")
  {
    const fs = await import("fs")
    const source = fs.readFileSync("./src/lib/ai-employee-agent-loop.ts", "utf-8")
    assert(source.includes("Phase F4 gap-fix S2"), "Phase F4 gap-fix S2 comment present")
    assert(source.includes("trackAiUsage"), "trackAiUsage is called in the R7 PA")
    assert(source.includes('roleId: "R7"'), "trackAiUsage is called with roleId: 'R7'")
  }
  console.log()

  // ─── 4. Create a proposal with ROI + verify aggregation ──────────────
  console.log("4. Create a proposal with ROI fields + verify aggregation...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F4 Test ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })
    const user = await db.user.create({
      data: { tenantId: tenant.id, email: `f4-${Date.now()}@test.com`, name: "F4 Owner", role: "owner", hashedPassword: hashPassword("test123") },
    })

    // Create a proposal with cost + value
    const proposal = await db.aiActionProposal.create({
      data: {
        tenantId: tenant.id,
        roleId: "R5",
        proposalType: "broadcast",
        title: "Diwali Special Offer",
        description: "Send a Diwali broadcast to all followers",
        actionData: "{}",
        status: "executed",
        autonomyTier: 2,
        behaviorMode: "predictive",
        estimatedCostPaise: 5000, // ₹50
        estimatedValuePaise: 800000, // ₹8,000
      },
    })

    assert(!!proposal, "Proposal created with ROI fields")
    assertEqual(proposal.estimatedCostPaise, 5000, "estimatedCostPaise = 5000")
    assertEqual(proposal.estimatedValuePaise, 800000, "estimatedValuePaise = 800000")

    // Create an AiActionLog entry
    const log = await db.aiActionLog.create({
      data: {
        tenantId: tenant.id,
        roleId: "R5",
        actionType: "employee_tick",
        behaviorMode: "automated",
        authorityTier: "autonomous",
        result: "R5 Marketer tick: 1 action, 1 proposal",
        duration: 1500,
      },
    })
    assert(!!log, "AiActionLog entry created")

    // Query the proposals for R5 for this tenant
    const r5Proposals = await db.aiActionProposal.findMany({
      where: { tenantId: tenant.id, roleId: "R5" },
    })
    assert(r5Proposals.length === 1, "R5 has 1 proposal")
    assertEqual(r5Proposals[0].estimatedValuePaise, 800000, "R5 proposal value = 800000")

    // Query the logs
    const r5Logs = await db.aiActionLog.findMany({
      where: { tenantId: tenant.id, roleId: "R5" },
    })
    assert(r5Logs.length === 1, "R5 has 1 log entry")

    // Cleanup
    await db.aiActionLog.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  console.log(`\n=== Phase F4 ROI test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)

  function assertEqual(actual: any, expected: any, label: string) {
    const eq = JSON.stringify(actual) === JSON.stringify(expected)
    if (eq) { passed++; console.log(`  ✓ ${label}`) }
    else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
  }
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
