// tests/copilot-rbac-budget.test.ts
//
// Phase E6 — RBAC + per-tenant budget + PII redaction tests.
//
// Verifies the 5 scenarios from the master prompt:
//   1. Cashier denied owner-only tool: a `cashier` user tries to invoke
//      `asset-promotion.create` (which has rbacRoles="owner") — should get
//      an RBAC denied error.
//   2. Owner can call owner-only tool: an `owner` user calls the same tool —
//      should succeed (or fail for a non-RBAC reason like "no storefront").
//   3. Pharmacy tenant over budget gets fail-closed: a `medical_store` tenant
//      with `CopilotTenantBudget.monthlyTokenCap=1000, tokensUsedThisMonth=2000,
//      failClosedVerticals="medical_store"` — calling runAgentLoop should
//      return `{ intent: "budget_exceeded", terminationReason: "budget_exceeded" }`.
//   4. Coaching tenant over budget gets fail-open (degraded): a `coaching`
//      tenant with the same over-budget config (but `failClosedVerticals`
//      does NOT include "coaching") — calling runAgentLoop should proceed
//      (NOT return budget_exceeded). The reasoningTrace should mention
//      "Budget exceeded".
//   5. PII redaction: `redactPii("My phone is +919876543210 and email is
//      test@example.com, GSTIN 27AAACR5055K1Z5")` should return a string with
//      [PHONE], [EMAIL], [GSTIN] and NOT the original values.
//
// Run via: `bun tests/copilot-rbac-budget.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import { executeCopilotTool } from "../src/lib/copilot/tool-executor"
import { invalidateCatalogueCache } from "../src/lib/copilot/tool-catalogue"
import { runAgentLoop, type AgentLoopResult } from "../src/lib/copilot/agent-loop"
import { redactPii } from "../src/lib/copilot/context-builder"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label}`)
  }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
  }
}

async function run() {
  console.log("=== Phase E6 — RBAC + Budget + PII redaction test ===\n")

  // ─── Scenario 1: Cashier denied owner-only tool ─────────────────────────
  //
  // `asset-promotion.create` has `rbacRoles="owner"` in the seed script.
  // A cashier calling it should get `RBAC denied: role 'cashier' cannot
  // invoke 'asset-promotion.create'. Allowed: owner` (via the
  // `checkRbac` function in tool-executor.ts).
  console.log("Scenario 1: Cashier denied owner-only tool (asset-promotion.create)...")
  {
    const tenant = await db.tenant.create({
      data: {
        name: `E6 RBAC Cashier Test ${Date.now()}`,
        businessType: "restaurant",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })
    const owner = await db.user.create({
      data: { tenantId: tenant.id, email: `e6-owner-${Date.now()}@test.com`, name: "E6 Owner", role: "owner", hashedPassword: hashPassword("test123") },
    })
    const cashier = await db.user.create({
      data: { tenantId: tenant.id, email: `e6-cashier-${Date.now()}@test.com`, name: "E6 Cashier", role: "cashier", hashedPassword: hashPassword("test123") },
    })

    // Sanity: the tool exists with rbacRoles=owner
    const tool = await db.copilotTool.findUnique({
      where: { slug: "asset-promotion.create" },
      select: { slug: true, rbacRoles: true, handlerRef: true },
    })
    assert(!!tool, "asset-promotion.create tool exists in the catalogue")
    assertEqual(tool?.rbacRoles, "owner", "Tool's rbacRoles is 'owner' (so cashier should be denied)")

    // Cashier tries to call it — should fail with RBAC denied
    const cashierCtx = {
      tenantId: tenant.id,
      userId: cashier.id,
      sessionId: "e6-rbac-cashier-test",
      userRole: "cashier",
    }
    const cashierResult = await executeCopilotTool(
      "asset-promotion.create",
      { title: "Test", body: "Test", audienceType: "followers" },
      cashierCtx,
      { skipValidation: false }
    )
    assert(!cashierResult.success, "Cashier call returns success=false")
    assert(
      !!cashierResult.error && cashierResult.error.includes("RBAC denied"),
      `Cashier error mentions 'RBAC denied' (got: ${cashierResult.error})`
    )
    assert(
      !!cashierResult.error && cashierResult.error.includes("cashier"),
      `Cashier error mentions role 'cashier' (got: ${cashierResult.error})`
    )
    assert(
      !!cashierResult.error && cashierResult.error.includes("asset-promotion.create"),
      "Cashier error mentions the tool slug 'asset-promotion.create'"
    )

    // Cleanup
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 2: Owner can call owner-only tool ────────────────────────
  //
  // An owner calling the same tool should NOT get an RBAC error. It may
  // fail for other reasons (e.g. "no published storefront"), but the
  // failure should NOT be an RBAC failure.
  console.log("Scenario 2: Owner can call owner-only tool (asset-promotion.create)...")
  {
    const tenant = await db.tenant.create({
      data: {
        name: `E6 RBAC Owner Test ${Date.now()}`,
        businessType: "restaurant",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })
    const owner = await db.user.create({
      data: { tenantId: tenant.id, email: `e6-owner2-${Date.now()}@test.com`, name: "E6 Owner 2", role: "owner", hashedPassword: hashPassword("test123") },
    })

    const ownerCtx = {
      tenantId: tenant.id,
      userId: owner.id,
      sessionId: "e6-rbac-owner-test",
      userRole: "owner",
    }
    const ownerResult = await executeCopilotTool(
      "asset-promotion.create",
      { title: "Test Promo", body: "Test body", audienceType: "followers" },
      ownerCtx,
      { skipValidation: false }
    )
    // The owner should NOT get an RBAC error. They may fail for other
    // reasons (no storefront) — that's fine. We only assert the RBAC check
    // passed.
    assert(
      !ownerResult.error || !ownerResult.error.includes("RBAC denied"),
      `Owner call does NOT return RBAC denied (got: ${ownerResult.error})`
    )
    // The result is either success=true (somehow) or success=false with a
    // non-RBAC error like "Publish your ASSET storefront first".
    if (ownerResult.success) {
      console.log(`    → Owner call succeeded (no storefront check fired?)`)
      // Cleanup the promotion if created
      if (ownerResult.data?.promotion?.id) {
        await db.assetPromotion.delete({ where: { id: ownerResult.data.promotion.id } })
      }
    } else {
      console.log(`    → Owner call failed for a non-RBAC reason: ${ownerResult.error}`)
      assert(
        !ownerResult.error!.includes("RBAC"),
        `Owner's non-RBAC error doesn't mention 'RBAC' (got: ${ownerResult.error})`
      )
    }

    // Cleanup
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 3: Pharmacy tenant over budget gets fail-closed ──────────
  //
  // medical_store tenant + budget row with monthlyTokenCap=1000,
  // tokensUsedThisMonth=2000, failClosedVerticals="medical_store".
  // Calling runAgentLoop should return immediately with
  // intent: "budget_exceeded" + terminationReason: "budget_exceeded"
  // (NO planner call).
  console.log("Scenario 3: Pharmacy tenant over budget gets fail-closed...")
  {
    const tenant = await db.tenant.create({
      data: {
        name: `E6 Budget Closed Test ${Date.now()}`,
        businessType: "medical_store",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })
    const user = await db.user.create({
      data: { tenantId: tenant.id, email: `e6-budget-${Date.now()}@test.com`, name: "E6 Pharmacy Owner", role: "owner", hashedPassword: hashPassword("test123") },
    })

    // Pre-create the budget row with over-budget values + fail-closed vertical
    await db.copilotTenantBudget.create({
      data: {
        tenantId: tenant.id,
        monthlyTokenCap: 1000,
        tokensUsedThisMonth: 2000, // 2x the cap
        failClosedVerticals: "medical_store", // tenant's businessType IS in this list
        lastResetAt: new Date(),
      },
    })

    const result: AgentLoopResult = await runAgentLoop({
      tenantId: tenant.id,
      userId: user.id,
      userRole: "owner",
      command: "What's on the menu today?",
    })

    assertEqual(result.intent, "budget_exceeded", "intent is 'budget_exceeded'")
    assertEqual(result.terminationReason, "budget_exceeded", "terminationReason is 'budget_exceeded'")
    assert(
      result.response.includes("budget has been exceeded"),
      `Response mentions budget exceeded (got: ${result.response})`
    )
    assertEqual(result.completed, false, "Loop did NOT complete (fail-closed)")
    assertEqual(result.toolCallsMade, 0, "No tool calls were made (fail-closed before planner)")
    assertEqual(result.iterations, 0, "No iterations (fail-closed at S1)")

    // The response should suggest upgrading or contacting support
    assert(
      result.response.includes("upgrade") || result.response.includes("support"),
      "Response suggests upgrade or contact support"
    )

    // Cleanup
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 4: Coaching tenant over budget gets fail-open (degraded) ──
  //
  // coaching tenant + budget row with the SAME over-budget values BUT
  // failClosedVerticals="medical_store" (coaching NOT in the list). The
  // loop should NOT return budget_exceeded — it should proceed normally
  // (the planner is called). The reasoningTrace should mention "Budget
  // exceeded" so the planner knows to keep responses concise.
  console.log("Scenario 4: Coaching tenant over budget gets fail-open (degraded)...")
  {
    const tenant = await db.tenant.create({
      data: {
        name: `E6 Budget Open Test ${Date.now()}`,
        businessType: "coaching",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })
    const user = await db.user.create({
      data: { tenantId: tenant.id, email: `e6-coach-${Date.now()}@test.com`, name: "E6 Coaching Owner", role: "owner", hashedPassword: hashPassword("test123") },
    })

    // Pre-create the budget row with over-budget values, fail-closed list does NOT include coaching
    await db.copilotTenantBudget.create({
      data: {
        tenantId: tenant.id,
        monthlyTokenCap: 1000,
        tokensUsedThisMonth: 2000, // 2x the cap
        failClosedVerticals: "medical_store", // coaching NOT in this list
        lastResetAt: new Date(),
      },
    })

    const result: AgentLoopResult = await runAgentLoop({
      tenantId: tenant.id,
      userId: user.id,
      userRole: "owner",
      command: "What batches do I have?",
    })

    // The loop should NOT have terminated at S1 with budget_exceeded — it
    // should have proceeded (planner was called).
    assert(
      result.terminationReason !== "budget_exceeded",
      `Coaching tenant did NOT get budget_exceeded (got: ${result.terminationReason})`
    )
    assert(
      result.intent !== "budget_exceeded",
      `Coaching tenant intent is NOT budget_exceeded (got: ${result.intent})`
    )

    // The reasoning trace should mention "Budget exceeded" — proving the
    // budget check ran and detected over-budget, but the loop proceeded
    // anyway (fail-open).
    assert(
      result.reasoningTrace.includes("Budget exceeded"),
      `reasoningTrace mentions 'Budget exceeded' (fail-open signal) (got first 200: ${result.reasoningTrace.slice(0, 200)})`
    )

    // Cleanup
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 5: PII redaction ─────────────────────────────────────────
  //
  // Direct test of `redactPii` — masks phone, email, GSTIN, Aadhaar, PAN,
  // UPI IDs from any string.
  console.log("Scenario 5: PII redaction...")
  {
    const input = "My phone is +919876543210 and email is test@example.com, GSTIN 27AAACR5055K1Z5"
    const redacted = redactPii(input)
    console.log(`  redactPii output: ${redacted}`)

    // Should NOT contain the original PII values
    assert(!redacted.includes("+919876543210"), "Phone number redacted (not in output)")
    assert(!redacted.includes("test@example.com"), "Email redacted (not in output)")
    assert(!redacted.includes("27AAACR5055K1Z5"), "GSTIN redacted (not in output)")

    // Should contain the sentinel masks
    assert(redacted.includes("[PHONE]"), "Output contains [PHONE] sentinel")
    assert(redacted.includes("[EMAIL]"), "Output contains [EMAIL] sentinel")
    assert(redacted.includes("[GSTIN]"), "Output contains [GSTIN] sentinel")

    // Aadhaar
    const aadhaarInput = "Aadhaar 1234 5678 9012 here"
    const aadhaarRed = redactPii(aadhaarInput)
    assert(!aadhaarRed.includes("1234 5678 9012"), "Aadhaar redacted")
    assert(aadhaarRed.includes("[AADHAAR]"), "Aadhaar replaced with [AADHAAR]")

    // PAN
    const panInput = "PAN ABCDE1234F registered"
    const panRed = redactPii(panInput)
    assert(!panRed.includes("ABCDE1234F"), "PAN redacted")
    assert(panRed.includes("[PAN]"), "PAN replaced with [PAN]")

    // UPI
    const upiInput = "Send to anita@oksbi"
    const upiRed = redactPii(upiInput)
    assert(!upiRed.includes("anita@oksbi"), "UPI ID redacted")
    assert(upiRed.includes("[UPI]"), "UPI replaced with [UPI]")

    // Should NOT redact ordinary text
    const plainInput = "Hello there, this is a normal message with no PII."
    const plainRed = redactPii(plainInput)
    assertEqual(plainRed, plainInput, "Ordinary text is unchanged")
  }
  console.log()

  // ─── Summary ──────────────────────────────────────────────────────────
  console.log(`=== Phase E6 RBAC + Budget + PII test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch(async (err) => {
  console.error("Test failed:", err)
  process.exit(1)
})
