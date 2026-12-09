// tests/copilot-self-learning.test.ts
//
// Phase E7 — Self-learning test suite.
//
// 3 scenarios (per the master prompt):
//   1. Thumbs-down pair extracted from AICopilotMessage.feedback
//   2. Custom example updated (TenantToolOverride.customExamples modified)
//   3. Frozen global prompt unchanged (CopilotTool.description + examples
//      NOT mutated by the self-learning pass)
//
// Run via: `bun tests/copilot-self-learning.test.ts`

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  extractLearningPairs,
  storeLearningPairs,
  applyLearningPairs,
  runSelfLearningPass,
  verifyGlobalPromptUnchanged,
} from "../src/lib/copilot/self-learning"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function run() {
  console.log("=== Phase E7 — Self-Learning test ===\n")

  // ─── Step 0: Seed tenant + user + session ─────────────────────────────
  console.log("Step 0: seed tenant + user + session...")
  const tenant = await db.tenant.create({
    data: { name: `E7 SL ${Date.now()}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `e7-sl-${Date.now()}@test.com`, name: "E7 SL Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const session = await db.aICopilotSession.create({
    data: { tenantId: tenant.id, userId: user.id, title: "E7 SL Test Session" },
  })

  // Seed a CopilotTool (for the override target)
  const tool = await db.copilotTool.create({
    data: {
      slug: `e7-test-tool-${Date.now()}`,
      name: "E7 Test Tool",
      description: "Original global description — should NOT be mutated by self-learning.",
      vertical: "coaching",
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
      examples: JSON.stringify([{ input: {}, output: { original: true } }]),
    },
  })

  assert(!!tenant, "Tenant created")
  assert(!!user, "User created")
  assert(!!session, "Session created")
  assert(!!tool, "Tool created")
  console.log()

  // ─── Scenario 1: Thumbs-down pair extracted ──────────────────────────
  console.log("Scenario 1: thumbs-down pair extracted...")
  {
    // Seed a user message
    const userMsg = await db.aICopilotMessage.create({
      data: {
        sessionId: session.id, tenantId: tenant.id, role: "user",
        content: "Create a coaching batch", feedback: null,
      },
    })

    // Seed an assistant message with thumbs-down + plan (tool calls)
    const assistantMsg = await db.aICopilotMessage.create({
      data: {
        sessionId: session.id, tenantId: tenant.id, role: "assistant",
        content: "I'd be happy to help! Could you tell me more?", // bad response — generic prose
        feedback: "down", // user gave thumbs-down
        plan: JSON.stringify([{ toolSlug: tool.slug, args: {} }]),
        actionsTaken: JSON.stringify([]),
      },
    })

    // Extract learning pairs
    const { extracted, errors } = await extractLearningPairs(tenant.id)
    assert(extracted.length >= 1, `extracted ≥ 1 pair (got ${extracted.length})`)
    assert(errors.length === 0, `no errors (got ${errors.length})`)

    if (extracted.length > 0) {
      const pair = extracted[0]
      assertEqual(pair.tenantId, tenant.id, "pair has correct tenantId")
      assertEqual(pair.messageId, assistantMsg.id, "pair has correct messageId")
      assert(!!pair.rejectedText, "pair has rejectedText")
      assert(pair.rejectedText.includes("I'd be happy to help"), "rejectedText contains the bad response")
      assert(!!pair.rejectedToolCalls, "pair has rejectedToolCalls")
      assert(pair.rejectedToolCalls!.length > 0, "rejectedToolCalls has ≥1 entry")
      assertEqual(pair.rejectedToolCalls![0].toolSlug, tool.slug, "rejectedToolCalls has the correct tool slug")
    }

    // Store the pairs
    const stored = await storeLearningPairs(extracted)
    assert(stored >= 1, `stored ≥ 1 pair (got ${stored})`)

    // Verify the CopilotLearningPair row was created
    const pairInDb = await db.copilotLearningPair.findFirst({
      where: { tenantId: tenant.id, messageId: assistantMsg.id },
    })
    assert(!!pairInDb, "CopilotLearningPair row in DB")
    assertEqual(pairInDb!.status, "pending", "pair status is 'pending'")
    assert(!!pairInDb!.rejectedText, "pair has rejectedText in DB")

    console.log(`    → Extracted ${extracted.length} pair(s), stored ${stored}`)
  }
  console.log()

  // ─── Scenario 2: Custom example updated ──────────────────────────────
  console.log("Scenario 2: custom example updated (TenantToolOverride)...")
  {
    // Apply the pending learning pairs
    const { applied, discarded, errors } = await applyLearningPairs(tenant.id)
    assert(applied >= 1, `applied ≥ 1 pair (got ${applied})`)
    assert(errors.length === 0, `no errors (got ${errors.length})`)

    // Verify the TenantToolOverride was created
    const override = await db.tenantToolOverride.findUnique({
      where: { tenantId_toolSlug: { tenantId: tenant.id, toolSlug: tool.slug } },
    })
    assert(!!override, "TenantToolOverride created")
    assert(!!override!.customExamples, "override has customExamples")

    // Parse the custom examples + verify the "AVOID" note
    const customExamples = JSON.parse(override!.customExamples!)
    assert(Array.isArray(customExamples), "customExamples is an array")
    assert(customExamples.length >= 1, "customExamples has ≥1 entry")
    assert(!!customExamples[0].note, "customExample has a 'note' field")
    assert(customExamples[0].note.includes("AVOID"), "customExample note mentions 'AVOID'")
    assert(!!customExamples[0].output, "customExample has 'output' (the rejected text)")

    // Verify the CopilotLearningPair was marked as 'applied'
    const pairInDb = await db.copilotLearningPair.findFirst({
      where: { tenantId: tenant.id, status: "applied" },
    })
    assert(!!pairInDb, "pair marked as 'applied'")
    assertEqual(pairInDb!.status, "applied", "pair status is 'applied'")
    assert(!!pairInDb!.appliedToOverrideId, "pair has appliedToOverrideId")

    console.log(`    → Applied ${applied} pair(s), discarded ${discarded}`)
  }
  console.log()

  // ─── Scenario 3: Frozen global prompt unchanged ─────────────────────
  console.log("Scenario 3: frozen global prompt unchanged...")
  {
    // Verify the CopilotTool.description + examples were NOT mutated
    const unchanged = await verifyGlobalPromptUnchanged(
      tool.slug,
      "Original global description — should NOT be mutated by self-learning.",
      JSON.stringify([{ input: {}, output: { original: true } }]),
    )
    assert(unchanged, "Global CopilotTool description + examples unchanged")

    // Double-check by re-reading the tool from the DB
    const toolAfter = await db.copilotTool.findUnique({
      where: { slug: tool.slug },
      select: { description: true, examples: true },
    })
    assert(!!toolAfter, "Tool still exists")
    assertEqual(toolAfter!.description, "Original global description — should NOT be mutated by self-learning.", "description unchanged")
    assertEqual(toolAfter!.examples, JSON.stringify([{ input: {}, output: { original: true } }]), "examples unchanged")

    console.log("    → Global prompt verified unchanged (only per-tenant override was modified)")
  }
  console.log()

  // ─── Bonus: full pass ────────────────────────────────────────────────
  console.log("Bonus: run full self-learning pass (extract + store + apply)...")
  {
    // Seed another thumbs-down
    const userMsg2 = await db.aICopilotMessage.create({
      data: { sessionId: session.id, tenantId: tenant.id, role: "user", content: "List batches", feedback: null },
    })
    const assistantMsg2 = await db.aICopilotMessage.create({
      data: {
        sessionId: session.id, tenantId: tenant.id, role: "assistant",
        content: "I'm not sure what you mean.", feedback: "down",
        plan: JSON.stringify([{ toolSlug: tool.slug, args: {} }]),
      },
    })

    const result = await runSelfLearningPass(tenant.id)
    assert(result.extracted >= 1, `full pass extracted ≥ 1 (got ${result.extracted})`)
    assert(result.applied >= 1, `full pass applied ≥ 1 (got ${result.applied})`)
    console.log(`    → Full pass: extracted=${result.extracted}, applied=${result.applied}, discarded=${result.discarded}`)
  }
  console.log()

  // ─── Cleanup ─────────────────────────────────────────────────────────
  console.log("Cleanup...")
  await db.copilotLearningPair.deleteMany({ where: { tenantId: tenant.id } })
  await db.tenantToolOverride.deleteMany({ where: { tenantId: tenant.id } })
  await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
  await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
  await db.copilotTool.delete({ where: { slug: tool.slug } })
  await db.user.delete({ where: { id: user.id } })
  await db.tenant.delete({ where: { id: tenant.id } })
  assert(true, "Cleanup complete")

  console.log(`\n=== Phase E7 Self-Learning test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
