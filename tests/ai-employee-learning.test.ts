// tests/ai-employee-learning.test.ts
//
// Phase F5 — Learning Loop + Supervisor + Per-Action Autonomy test.
//
// Verifies:
//   1. Approval rate is tracked per role
//   2. Rejected proposals are fed back as "AVOID this" examples
//   3. Supervisor blocks over-budget actions
//   4. Supervisor redacts PII in action args
//   5. Per-action autonomy is respected (approve = blocked from auto-execute)
//
// Run via: `bun tests/ai-employee-learning.test.ts`

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  getApprovalRateStats,
  feedRejectedProposalsBack,
  buildLearningFeedback,
} from "../src/lib/ai-employee/learning-loop"
import {
  checkPolicy,
  checkAndRedact,
} from "../src/lib/ai-employee/supervisor"
import { getActionAutonomy } from "../src/lib/ai-employee/configs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

async function run() {
  console.log("=== Phase F5 — Learning Loop + Supervisor Test ===\n")

  // ─── 1. Approval rate tracked per role ───────────────────────────────
  console.log("1. Approval rate tracked per role...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F5 Test ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })
    const user = await db.user.create({
      data: { tenantId: tenant.id, email: `f5-${Date.now()}@test.com`, name: "F5 Owner", role: "owner", hashedPassword: hashPassword("t") },
    })

    // Create some proposals with different statuses
    await db.aiActionProposal.create({
      data: { tenantId: tenant.id, roleId: "R5", proposalType: "broadcast", title: "Test 1", description: "Test", actionData: "{}", status: "executed", estimatedCostPaise: 5000, estimatedValuePaise: 80000 },
    })
    await db.aiActionProposal.create({
      data: { tenantId: tenant.id, roleId: "R5", proposalType: "broadcast", title: "Test 2", description: "Test", actionData: "{}", status: "executed", estimatedCostPaise: 3000, estimatedValuePaise: 50000 },
    })
    await db.aiActionProposal.create({
      data: { tenantId: tenant.id, roleId: "R5", proposalType: "broadcast", title: "Test 3", description: "Test", actionData: "{}", status: "rejected", rejectionReason: "Too expensive" },
    })

    const stats = await getApprovalRateStats(tenant.id, "R5")
    assert(stats.totalProposals === 3, `Total proposals = 3 (got ${stats.totalProposals})`)
    assert(stats.approved === 2, `Approved = 2 (got ${stats.approved})`)
    assert(stats.rejected === 1, `Rejected = 1 (got ${stats.rejected})`)
    assert(stats.approvalRate > 0.6, `Approval rate > 0.6 (got ${stats.approvalRate})`)
    assert(stats.rejectionRate > 0.3, `Rejection rate > 0.3 (got ${stats.rejectionRate})`)
    assert(stats.perActionType["broadcast"]?.total === 3, "Per-action-type: broadcast has 3 proposals")
    assert(stats.perActionType["broadcast"]?.approvalRate > 0.6, "Per-action-type: broadcast approval rate > 0.6")

    // Cleanup
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── 2. Rejected proposals fed back as AVOID examples ─────────────────
  console.log("2. Rejected proposals fed back as AVOID examples...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F5 Reject ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })

    // Create a rejected proposal
    await db.aiActionProposal.create({
      data: { tenantId: tenant.id, roleId: "R5", proposalType: "broadcast", title: "Bad Idea", description: "This was rejected", actionData: "{}", status: "rejected", rejectionReason: "Owner prefers manual reorders" },
    })

    // Feed it back
    const result = await feedRejectedProposalsBack(tenant.id, "R5")
    assert(result.avoidExamples.length > 0, "AVOID examples generated")
    assert(result.avoidExamples[0].includes("AVOID"), "AVOID example starts with 'AVOID'")
    assert(result.avoidExamples[0].includes("Bad Idea"), "AVOID example contains the rejected title")
    assert(result.avoidExamples[0].includes("Owner prefers manual reorders"), "AVOID example contains the rejection reason")

    // Check TenantToolOverride was created
    const override = await db.tenantToolOverride.findFirst({
      where: { tenantId: tenant.id, toolSlug: "broadcast.create" },
    })
    assert(!!override, "TenantToolOverride created for broadcast.create")
    if (override?.customExamples) {
      const examples = JSON.parse(override.customExamples)
      assert(examples.some((e: any) => e.note?.includes("AVOID")), "Custom example has AVOID note")
    }

    // Build learning feedback
    const feedback = await buildLearningFeedback(tenant.id, "R5")
    assert(feedback.feedbackText.length > 0, "Feedback text is non-empty")
    assert(feedback.feedbackText.includes("AVOID"), "Feedback text contains AVOID examples")
    assert(feedback.feedbackText.includes("Learning feedback"), "Feedback text contains 'Learning feedback' header")

    // Cleanup
    await db.tenantToolOverride.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── 3. Supervisor blocks over-budget action ─────────────────────────
  console.log("3. Supervisor blocks over-budget action...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F5 Budget ${Date.now()}`, businessType: "medical_store", planTier: "growth", status: "active", profileComplete: true },
    })

    // Create a budget row that's over the limit with fail-closed
    await db.copilotTenantBudget.create({
      data: { tenantId: tenant.id, monthlyTokenCap: 1000, tokensUsedThisMonth: 2000, failClosedVerticals: "medical_store", lastResetAt: new Date() },
    })

    const result = await checkPolicy(tenant.id, "R5", "broadcast.create", { name: "Test" })
    assert(!result.allowed, "Over-budget action is blocked")
    assert(!!result.reason, "Blocked action has a reason")
    assert(result.reason!.includes("budget"), "Reason mentions budget")

    // Cleanup
    await db.copilotTenantBudget.delete({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── 4. Supervisor redacts PII ────────────────────────────────────────
  console.log("4. Supervisor redacts PII in action args...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F5 PII ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })

    const args = {
      message: "Call me at +919876543210 or email test@example.com",
      name: "John Doe",
    }

    const result = await checkAndRedact(tenant.id, "R1", "customer.list", args)
    assert(!result.blocked, "PII action is NOT blocked (redacted instead)")
    assert(!!result.args, "Redacted args are returned")
    assert(!result.args.message.includes("+919876543210"), "Phone number redacted from args")
    assert(result.args.message.includes("[PHONE]"), "Phone replaced with [PHONE]")
    assert(result.args.message.includes("[EMAIL]"), "Email replaced with [EMAIL]")
    assert(result.args.name === "John Doe", "Non-PII field preserved")

    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── 5. Per-action autonomy respected ─────────────────────────────────
  console.log("5. Per-action autonomy respected by Supervisor...")
  {
    // R5 broadcast.create = "approve" → supervisor should block auto-execute
    const result = await checkPolicy("dummy-tenant", "R5", "broadcast.create", {})
    assert(!result.allowed, "R5 broadcast.create (approve) is blocked by Supervisor")
    assert(!!result.reason, "Blocked action has a reason")
    assert(result.reason!.includes("approval"), "Reason mentions approval")

    // R1 customer.list = "auto" → supervisor should allow
    const result2 = await checkPolicy("dummy-tenant", "R1", "customer.list", {})
    assert(result2.allowed, "R1 customer.list (auto) is allowed by Supervisor")

    // R1 salon.book_appointment = "auto" → allowed
    const result3 = await checkPolicy("dummy-tenant", "R1", "salon.book_appointment", {})
    assert(result3.allowed, "R1 salon.book_appointment (auto) is allowed")
  }
  console.log()

  console.log(`\n=== Phase F5 Learning + Supervisor test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
