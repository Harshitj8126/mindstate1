// tests/copilot-context.test.ts
//
// Phase E5 — Knowledge-grounding context builder tests.
//
// Verifies the 3 scenarios from the master prompt:
//   1. Feature-doc RAG retrieves the right tool for "create promotion"
//      (embeds the user's command, searches the VectorIndex, asserts
//      `asset-promotion.create` is in the top 5 results).
//   2. Tenant skill memory is updated after a successful booking
//      (calls `updateTenantSkillMemory`, reads it back, asserts it matches).
//   3. Owner directives still apply (creates a tenant + an owner directive,
//      calls `buildCopilotSystemContext`, asserts `ownerDirectives` field is
//      non-empty + contains the directive text).
//
// Run via: `bun tests/copilot-context.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import { embed, embeddingsAvailable } from "../src/lib/embeddings"
import { vectorStore } from "../src/lib/vector-store"
import {
  buildCopilotSystemContext,
  formatContextForPlannerPrompt,
  updateTenantSkillMemory,
  redactPii,
  hasPii,
  type CopilotSystemContext,
} from "../src/lib/copilot/context-builder"
import { createOwnerDirective } from "../src/lib/ai-copilot-service"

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
  console.log("=== Phase E5 — Context Builder test ===\n")

  // ─── Scenario 1: Feature-doc RAG retrieves the right tool for "create promotion" ──
  //
  // The user's exact phrase: "create an ASSET promotion with 5% discount for my followers"
  // After embedding + searching the copilot-doc-* VectorIndex, the top 5
  // results should include `asset-promotion.create`.
  console.log("Scenario 1: Feature-doc RAG retrieves the right tool for 'create promotion'...")
  {
    // Confirm the feature-docs have been generated (the dev script runs
    // `bun run db:generate-feature-docs` after every capability-map update).
    const docCount = await db.vectorIndex.count({
      where: { chunkId: { startsWith: "copilot-doc-" } },
    })
    if (docCount === 0) {
      console.warn(`  ⚠ No copilot-doc-* rows in VectorIndex (${docCount}). Run 'bun run db:generate-feature-docs' first.`)
      console.warn(`  ⚠ This scenario will be skipped (not a failure).`)
    } else {
      console.log(`  Found ${docCount} copilot-doc-* rows in VectorIndex (good).`)

      // Pre-load the _copilot:_copilot vectors into the in-memory cache so
      // the first vectorStore.search call returns results (otherwise the
      // lazy-load kicks off in the background and the first search returns
      // empty — this is the documented vector-store behavior on first query
      // for a tenant+chatbot pair).
      await vectorStore.loadFromDB("_copilot", "_copilot")

      // Embed the user's command + search the _copilot:_copilot pseudo-tenant
      const query = "create an ASSET promotion with 5% discount for my followers"
      const queryEmb = await embed(query)
      assert(!!queryEmb && queryEmb.length > 0, "Embedding generated for the user's command")
      if (queryEmb) {
        const results = await vectorStore.search(queryEmb, "_copilot", "_copilot", 12)
        assert(results.length > 0, "Feature-doc RAG returned at least 1 result")

        if (results.length > 0) {
          const top5Slugs = results.slice(0, 5).map((r) =>
            r.documentName.replace(/^Copilot Tool:\s*/, "")
          )
          console.log(`  Top 5 retrieved slugs: ${top5Slugs.join(", ")}`)

          // The user's command mentions "ASSET promotion" + "discount" — the
          // most relevant tool is `asset-promotion.create`. We accept it being
          // in the top 5 (the embedder is a 384-dim MiniLM, semantic search
          // may not be 100% precise but should clearly retrieve it).
          assert(
            top5Slugs.includes("asset-promotion.create"),
            "asset-promotion.create is in the top 5 retrieved tool docs"
          )

          // Sanity: at least one of the asset-promotion.* tools should be present
          const anyAssetPromo = top5Slugs.some((s) => s.startsWith("asset-promotion."))
          assert(anyAssetPromo, "At least one asset-promotion.* tool is in the top 5")
        }
      }
    }
  }
  console.log()

  // ─── Scenario 2: Tenant skill memory is updated after a successful booking ──
  //
  // `updateTenantSkillMemory(tenantId, skillSlug, facts)` upserts a row in
  // `CopilotTenantSkillMemory` (merging with any existing facts). Reading it
  // back via `db.copilotTenantSkillMemory.findUnique` should return the
  // stored facts. The agent-loop's `maybeUpdateSkillMemory` calls this after
  // successful executes (e.g. salon.book_appointment → lastCustomerName).
  console.log("Scenario 2: Tenant skill memory is updated after a successful booking...")
  {
    // Seed a fresh tenant (the CopilotTenantSkillMemory table has a unique
    // constraint on tenantId+skillSlug, so we use a new tenant to avoid
    // colliding with prior test data).
    const tenant = await db.tenant.create({
      data: {
        name: `E5 Memory Test ${Date.now()}`,
        businessType: "salon",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })

    // 2a. Write a fact
    await updateTenantSkillMemory(tenant.id, "salon.book_appointment", {
      lastCustomerName: "Anita",
    })

    // 2b. Read it back via Prisma directly
    const mem = await db.copilotTenantSkillMemory.findUnique({
      where: {
        tenantId_skillSlug: { tenantId: tenant.id, skillSlug: "salon.book_appointment" },
      },
    })
    assert(!!mem, "CopilotTenantSkillMemory row created by updateTenantSkillMemory")
    if (mem) {
      const parsed = JSON.parse(mem.facts)
      assertEqual(parsed.lastCustomerName, "Anita", "Stored facts match what we wrote")
    }

    // 2c. Update with a NEW fact — should MERGE (not replace)
    await updateTenantSkillMemory(tenant.id, "salon.book_appointment", {
      lastBookingTime: "2026-10-07T10:00:00Z",
    })
    const mem2 = await db.copilotTenantSkillMemory.findUnique({
      where: {
        tenantId_skillSlug: { tenantId: tenant.id, skillSlug: "salon.book_appointment" },
      },
    })
    if (mem2) {
      const parsed = JSON.parse(mem2.facts)
      assertEqual(parsed.lastCustomerName, "Anita", "Original fact preserved after merge")
      assert(!!parsed.lastBookingTime, "New fact merged in")
    }

    // 2d. Cleanup
    await db.copilotTenantSkillMemory.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 3: Owner directives still apply ──────────────────────────────
  //
  // `buildCopilotSystemContext` calls `buildOwnerContext(tenantId)` internally
  // to fetch the active directives + persona overrides. We seed a fresh
  // tenant + an owner directive, then verify the returned context's
  // `ownerDirectives` field is non-empty and contains the directive text.
  console.log("Scenario 3: Owner directives still apply...")
  {
    const tenant = await db.tenant.create({
      data: {
        name: `E5 Directive Test ${Date.now()}`,
        businessType: "restaurant",
        planTier: "growth",
        status: "active",
        profileComplete: true,
      },
    })
    const user = await db.user.create({
      data: {
        tenantId: tenant.id,
        email: `e5-dir-${Date.now()}@test.com`,
        name: "E5 Directive Owner",
        role: "owner",
        hashedPassword: hashPassword("test123"),
      },
    })

    const directiveText = `Always offer ten percent discount on slow days`
    await createOwnerDirective(tenant.id, user.id, directiveText, "marketing_action", false)

    // Build the system context — owner directives should appear
    const ctx: CopilotSystemContext = await buildCopilotSystemContext(tenant.id, "what's on the menu today?")

    assert(!!ctx.ownerDirectives && ctx.ownerDirectives.length > 0, "ownerDirectives field is non-empty")
    assert(
      ctx.ownerDirectives.includes(directiveText),
      "ownerDirectives contains the directive text we created"
    )

    // Also verify the tenant profile is populated
    assertEqual(ctx.tenantProfile.businessName, tenant.name, "Tenant profile name matches")
    assertEqual(ctx.tenantProfile.businessType, "restaurant", "Tenant profile businessType matches")
    assertEqual(ctx.tenantProfile.planTier, "growth", "Tenant profile planTier matches")

    // Also verify formatContextForPlannerPrompt produces a sensible string
    const formatted = formatContextForPlannerPrompt(ctx)
    assert(formatted.length > 0, "formatContextForPlannerPrompt returns a non-empty string")
    assert(
      formatted.includes("# Owner directives"),
      "Formatted context includes the Owner directives section header"
    )
    assert(
      formatted.includes(directiveText),
      "Formatted context includes the directive text we created"
    )
    assert(
      formatted.includes("# Tenant profile"),
      "Formatted context includes the Tenant profile section header"
    )

    // Cleanup
    await db.ownerDirective.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTenantSkillMemory.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Scenario 4: PII redaction (bonus — covers Phase E6.2) ─────────────────
  //
  // The `redactPii` function masks phone/email/Aadhaar/PAN/UPI/GSTIN patterns.
  // `buildCopilotSystemContext` applies it automatically to all string fields
  // (tenant profile fields, recent turn contents, owner directives) and
  // sets `redacted: true` if any redaction happened.
  console.log("Scenario 4: PII redaction (bonus — covers Phase E6.2)...")
  {
    // 4a. Test `redactPii` directly
    const input = "My phone is +919876543210 and email is test@example.com, GSTIN 27AAACR5055K1Z5"
    const redacted = redactPii(input)
    console.log(`  redactPii output: ${redacted}`)
    assert(!redacted.includes("+919876543210"), "Phone number redacted")
    assert(!redacted.includes("test@example.com"), "Email redacted")
    assert(!redacted.includes("27AAACR5055K1Z5"), "GSTIN redacted")
    assert(redacted.includes("[PHONE]"), "Phone replaced with [PHONE]")
    assert(redacted.includes("[EMAIL]"), "Email replaced with [EMAIL]")
    assert(redacted.includes("[GSTIN]"), "GSTIN replaced with [GSTIN]")

    // 4b. Test `hasPii`
    assert(hasPii(input), "hasPii returns true for input with PII")
    assert(!hasPii("Hello there, no PII here"), "hasPii returns false for plain text")

    // 4c. Test the context builder applies redaction to the gstin field
    const tenant = await db.tenant.create({
      data: {
        name: `E5 PII Test ${Date.now()}`,
        businessType: "retail",
        planTier: "growth",
        status: "active",
        profileComplete: true,
        gstin: "27AAACR5055K1Z5", // a real-looking GSTIN — should be redacted
      },
    })
    const user = await db.user.create({
      data: {
        tenantId: tenant.id,
        email: `e5-pii-${Date.now()}@test.com`,
        name: "E5 PII Owner",
        role: "owner",
        hashedPassword: hashPassword("test123"),
      },
    })

    const ctx = await buildCopilotSystemContext(tenant.id, "show my profile")
    assert(
      ctx.tenantProfile.gstin === "[GSTIN]",
      `Tenant profile GSTIN is redacted (got: ${ctx.tenantProfile.gstin})`
    )
    assert(ctx.redacted === true, "Context builder sets redacted=true when PII was masked")

    // Cleanup
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }
  console.log()

  // ─── Summary ──────────────────────────────────────────────────────────────
  console.log(`=== Phase E5 Context Builder test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch(async (err) => {
  console.error("Test failed:", err)
  process.exit(1)
})
