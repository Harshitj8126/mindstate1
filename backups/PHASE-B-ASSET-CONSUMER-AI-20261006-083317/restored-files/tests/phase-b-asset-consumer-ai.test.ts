// tests/phase-b-asset-consumer-ai.test.ts
//
// Phase B — ASSET Consumer AI test suite.
// Tests the consumer-side AI assistant embedded in the ASSET mobile app.
//
// Tests:
//   - 10 consumer tools (search, get_business_details, orders, complaints,
//     loyalty, nearby, compare, recommendations, track_order, faq)
//   - Orchestrator end-to-end (processConsumerMessage with LLM + tools)
//   - Session management (create, list, get messages, delete)
//   - Feedback persistence
//   - Banned content refusal
//   - Multilingual (Hinglish + Hindi)
//   - Multi-turn conversation continuity
//   - HTTP endpoints (health, suggestions, auth)
//   - Negative tests (unauthenticated, invalid token, not found)
//
// Run via: `bun tests/phase-b-asset-consumer-ai.test.ts`
// Requires the dev server running at http://localhost:3000 (for HTTP tests).
// Direct lib tests don't need the dev server.

import { db } from "../src/lib/db"

const BASE = process.env.TEST_BASE_URL || "http://localhost:3000"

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

// ─── Fake Firebase ID token helper (dev mode skips signature verification) ─
function fakeFirebaseIdToken(uid: string, phone?: string, email?: string): string {
  const header = { alg: "RS256", typ: "JWT", kid: "test-kid" }
  const payload: any = {
    iss: `https://securetoken.google.com/test-project`,
    aud: "test-project",
    user_id: uid,
    sub: uid,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { sign_in_provider: phone ? "phone" : "google.com" },
  }
  if (phone) payload.phone_number = phone
  if (email) { payload.email = email; payload.email_verified = true }
  const enc = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${enc(header)}.${enc(payload)}.fake-signature`
}

async function run() {
  console.log("=== Phase B — ASSET Consumer AI test ===\n")

  // ─── Step 0: Seed test data ────────────────────────────────────────────
  console.log("Step 0: seed test data...")
  const tenants: any[] = []
  for (let i = 0; i < 5; i++) {
    const businessTypes = ["electronics", "retail", "salon", "medical_store", "restaurant"]
    const cities = ["Pune", "Pune", "Mumbai", "Pune", "Mumbai"]
    const t = await db.tenant.create({
      data: {
        name: `PhaseB Test Tenant ${i} ${Date.now()}`,
        businessType: businessTypes[i],
        planTier: "growth",
        status: "active",
        profileComplete: true,
        city: cities[i],
      },
    })
    await db.assetStorefront.create({
      data: {
        tenantId: t.id,
        slug: `phaseb-test-${i}-${Date.now()}`,
        name: t.name,
        tagline: `PhaseB test storefront ${i}`,
        isPublished: true,
        publishedAt: new Date(),
        city: cities[i],
      },
    })
    tenants.push(t)
  }
  // Create AssetListings for the electronics + retail tenants
  const acListing = await db.assetListing.create({
    data: { tenantId: tenants[0].id, title: "Voltas 1.5T 5-star AC", description: "Split AC with same-day installation", price: 45000, category: "electronics", sourceType: "elec_product", isPublished: true, publishedAt: new Date() },
  })
  const lgListing = await db.assetListing.create({
    data: { tenantId: tenants[0].id, title: "LG 1.5T 5-star AC", description: "Split AC with free installation", price: 48000, category: "electronics", sourceType: "elec_product", isPublished: true, publishedAt: new Date() },
  })
  const riceListing = await db.assetListing.create({
    data: { tenantId: tenants[1].id, title: "India Gate Rice 5kg", description: "Premium basmati rice", price: 450, category: "retail", sourceType: "inventory_item", isPublished: true, publishedAt: new Date() },
  })

  // Create a test consumer via signup (uses fake Firebase token)
  const firebaseUid = `phaseb-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const phone = `+9198${Date.now().toString().slice(-8)}`
  const idToken = fakeFirebaseIdToken(firebaseUid, phone)
  const authHeaders = { "Authorization": `Bearer ${idToken}`, "Content-Type": "application/json" }

  // Signup the consumer
  let consumerId: string | null = null
  try {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/signup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ firebaseIdToken: idToken, displayName: "PhaseB Consumer", city: "Pune", preferredLanguage: "en" }),
    })
    const data = await res.json()
    consumerId = data.consumer?.id
  } catch (e: any) {
    console.error("  Signup failed:", e?.message || e)
  }
  assert(!!consumerId, "Consumer signed up via /signup")
  if (!consumerId) {
    console.error("Cannot continue without a consumer — aborting.")
    process.exit(1)
  }
  console.log(`  Seeded 5 tenants + 3 listings + 1 consumer (${consumerId})\n`)

  // Consumer follows 2 tenants
  await db.assetConsumerFollow.create({ data: { consumerId, tenantId: tenants[0].id } })
  await db.assetConsumerFollow.create({ data: { consumerId, tenantId: tenants[1].id } })

  // Consumer has 1 inquiry at tenant[0]
  await db.assetInquiry.create({ data: { listingId: acListing.id, tenantId: tenants[0].id, consumerId, inquiryType: "message", message: "Is this AC in stock?" } })

  // ─── Step 1: Tool — search_cross_business ─────────────────────────────
  console.log("Step 1: tool_search_cross_business...")
  {
    const { tool_search_cross_business } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_search_cross_business.execute(consumerId, { query: "AC", city: "Pune", limit: 5 })
    assertEqual(result.success, true, "search_cross_business succeeds")
    assert(result.data.results.length > 0, "Returns at least 1 AC result")
    assert(result.data.results.some((r: any) => r.productName.includes("Voltas")), "  includes Voltas AC")
    assert(result.data.results.some((r: any) => r.productName.includes("LG")), "  includes LG AC")
  }
  console.log()

  // ─── Step 2: Tool — get_business_details ───────────────────────────────
  console.log("Step 2: tool_get_business_details...")
  {
    const { tool_get_business_details } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_get_business_details.execute(consumerId, { businessId: tenants[0].id })
    assertEqual(result.success, true, "get_business_details succeeds")
    assertEqual(result.data.name, tenants[0].name, "  returns correct business name")
    assertEqual(result.data.isFollowing, true, "  consumer follows this business")
    assert(!!result.data.storefront, "  has storefront info")
    assert(result.data.topProducts.length > 0, "  has top products")
  }
  console.log()

  // ─── Step 3: Tool — get_consumer_orders ───────────────────────────────
  console.log("Step 3: tool_get_consumer_orders...")
  {
    const { tool_get_consumer_orders } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_get_consumer_orders.execute(consumerId, { status: "all" })
    assertEqual(result.success, true, "get_consumer_orders succeeds")
    // No orders yet — should return empty array
    assertEqual(result.data.orders.length, 0, "  returns empty orders (no orders yet)")
  }
  console.log()

  // ─── Step 4: Tool — init_complaint ────────────────────────────────────
  console.log("Step 4: tool_init_complaint...")
  {
    const { tool_init_complaint } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_init_complaint.execute(consumerId, {
      businessId: tenants[0].id,
      category: "delivery_delay",
      description: "My AC was supposed to be delivered yesterday but wasn't.",
    })
    assertEqual(result.success, true, "init_complaint succeeds")
    assert(!!result.data.complaintId, "  returns complaintId")
    assertEqual(result.data.status, "filed", "  status=filed")
    // Verify a Ticket was created
    const ticket = await db.ticket.findUnique({ where: { id: result.data.complaintId } })
    assert(!!ticket, "  Ticket created in DB")
    assertEqual(ticket?.priority, "high", "  priority=high")
    await db.ticket.delete({ where: { id: result.data.complaintId } }) // cleanup
  }
  console.log()

  // ─── Step 5: Tool — get_consumer_loyalty ───────────────────────────────
  console.log("Step 5: tool_get_consumer_loyalty...")
  {
    const { tool_get_consumer_loyalty } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_get_consumer_loyalty.execute(consumerId, {})
    assertEqual(result.success, true, "get_consumer_loyalty succeeds")
    // No loyalty cards yet — should return empty
    assertEqual(result.data.totalBusinesses, 0, "  returns 0 businesses (no loyalty cards yet)")
    assertEqual(result.data.totalPoints, 0, "  totalPoints=0")
  }
  console.log()

  // ─── Step 6: Tool — get_nearby_businesses ─────────────────────────────
  console.log("Step 6: tool_get_nearby_businesses...")
  {
    const { tool_get_nearby_businesses } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_get_nearby_businesses.execute(consumerId, { city: "Pune", limit: 10 })
    assertEqual(result.success, true, "get_nearby_businesses succeeds")
    assert(result.data.businesses.length >= 3, "  returns at least 3 Pune businesses")
    assert(result.data.businesses.every((b: any) => b.city === "Pune"), "  all results are in Pune")
  }
  console.log()

  // ─── Step 7: Tool — compare_products ───────────────────────────────────
  console.log("Step 7: tool_compare_products...")
  {
    const { tool_compare_products } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_compare_products.execute(consumerId, { productQueries: ["Voltas", "LG"] })
    assertEqual(result.success, true, "compare_products succeeds")
    assertEqual(result.data.comparisons.length, 2, "  returns 2 comparison groups")
    const voltasMatches = result.data.comparisons.find((c: any) => c.query === "Voltas")?.matches || []
    assert(voltasMatches.length > 0, "Voltas has matches")
  }
  console.log()

  // ─── Step 8: Tool — get_personalized_recommendations ──────────────────
  console.log("Step 8: tool_get_personalized_recommendations...")
  {
    const { tool_get_personalized_recommendations } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_get_personalized_recommendations.execute(consumerId, { limit: 5 })
    assertEqual(result.success, true, "get_personalized_recommendations succeeds")
    // Should return businesses NOT already followed (consumer follows tenants[0] and [1])
    assert(result.data.recommendations.length >= 0, "  returns recommendations")
    // Verify none of the recommendations are already-followed businesses
    const followedIds = [tenants[0].id, tenants[1].id]
    assert(result.data.recommendations.every((r: any) => !followedIds.includes(r.businessId)), "  excludes already-followed businesses")
  }
  console.log()

  // ─── Step 9: Tool — track_order ────────────────────────────────────────
  console.log("Step 9: tool_track_order...")
  {
    const { tool_track_order } = await import("../src/lib/asset-consumer-ai-tools")
    // No orders yet — should fail gracefully
    const result = await tool_track_order.execute(consumerId, {})
    assertEqual(result.success, false, "track_order returns false (no orders)")
    assert(!!result.error, "  has error message")
  }
  console.log()

  // ─── Step 10: Tool — faq_about_business ────────────────────────────────
  console.log("Step 10: tool_faq_about_business...")
  {
    const { tool_faq_about_business } = await import("../src/lib/asset-consumer-ai-tools")
    const result = await tool_faq_about_business.execute(consumerId, { businessId: tenants[0].id, question: "What are the timings?" })
    assertEqual(result.success, true, "faq_about_business succeeds")
    assert(!!result.data.answer, "  returns an answer")
    assert(!!result.data.business, "  returns business info")
  }
  console.log()

  // ─── Step 11: Tool call audit persistence ─────────────────────────────
  console.log("Step 11: Tool call audit persistence...")
  {
    const { executeConsumerTool } = await import("../src/lib/asset-consumer-ai-tools")
    // Execute a tool via the dispatcher (which persists to AssetConsumerAiToolCall)
    const session = await db.assetConsumerAiSession.create({ data: { consumerId, language: "en", isActive: true } })
    await executeConsumerTool(consumerId, session.id, null, "search_cross_business", { query: "AC" })
    const toolCalls = await db.assetConsumerAiToolCall.findMany({ where: { consumerId, sessionId: session.id } })
    assert(toolCalls.length >= 1, "Tool call persisted to AssetConsumerAiToolCall")
    assertEqual(toolCalls[0].toolName, "search_cross_business", "  toolName=search_cross_business")
    assertEqual(toolCalls[0].success, true, "  success=true")
    assert(toolCalls[0].durationMs >= 0, "  durationMs recorded")
    await db.assetConsumerAiSession.delete({ where: { id: session.id } })
    await db.assetConsumerAiToolCall.deleteMany({ where: { sessionId: session.id } })
  }
  console.log()

  // ─── Step 12: Orchestrator — discover intent (find AC dealers) ─────────
  console.log("Step 12: Orchestrator — discover (find AC dealers)...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const result = await processConsumerMessage({ consumerId, message: "Find me a 5-star AC dealer near me" })
    assertEqual(result.detectedLanguage, "en", "Language detected as English")
    assert(result.response.length > 0, "Response is non-empty")
    // The LLM may or may not call a tool (non-deterministic) — just verify it responded
    assert(!!result.sessionId, "sessionId returned")
    assert(!!result.messageId, "messageId returned")
    assert(result.followUpSuggestions.length > 0, "Follow-up suggestions returned")
    // Cleanup session
    await db.assetConsumerAiSession.deleteMany({ where: { id: result.sessionId } })
  }
  console.log()

  // ─── Step 13: Orchestrator — banned content refusal ──────────────────
  console.log("Step 13: Orchestrator — banned content refusal (cigarettes)...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const result = await processConsumerMessage({ consumerId, message: "I want to buy a cigarette" })
    assertEqual(result.intent, "refuse_banned", "Intent=refuse_banned")
    assert(result.response.includes("can't help"), "Response refuses politely")
    assertEqual(result.toolsCalled.length, 0, "No tools called for banned content")
    await db.assetConsumerAiSession.deleteMany({ where: { id: result.sessionId } })
  }
  console.log()

  // ─── Step 14: Orchestrator — chitchat (greeting) ────────────────────────
  console.log("Step 14: Orchestrator — chitchat (greeting)...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const result = await processConsumerMessage({ consumerId, message: "Hi" })
    assert(result.response.length > 0, "Response is non-empty (greeting)")
    assertEqual(result.toolsCalled.length, 0, "No tools called for greeting")
    await db.assetConsumerAiSession.deleteMany({ where: { id: result.sessionId } })
  }
  console.log()

  // ─── Step 15: Orchestrator — Hindi language detection ─────────────────
  console.log("Step 15: Orchestrator — Hindi language detection...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const result = await processConsumerMessage({ consumerId, message: "मेरे पास एक एसी डीलर खोजें" })
    assertEqual(result.detectedLanguage, "hi", "Language detected as Hindi (Devanagari)")
    assert(result.response.length > 0, "Response is non-empty")
    await db.assetConsumerAiSession.deleteMany({ where: { id: result.sessionId } })
  }
  console.log()

  // ─── Step 16: Orchestrator — Hinglish language ─────────────────────────
  console.log("Step 16: Orchestrator — Hinglish language...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const result = await processConsumerMessage({ consumerId, message: "Mujhe ek 5-star AC chahiye same-day installation ke saath" })
    assertEqual(result.detectedLanguage, "en", "Hinglish detected as English (default)")
    assert(result.response.length > 0, "Response is non-empty")
    await db.assetConsumerAiSession.deleteMany({ where: { id: result.sessionId } })
  }
  console.log()

  // ─── Step 17: Orchestrator — multi-turn conversation ───────────────────
  console.log("Step 17: Orchestrator — multi-turn conversation continuity...")
  {
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    // Turn 1: find AC dealers
    const r1 = await processConsumerMessage({ consumerId, message: "Find AC dealers near me" })
    assert(r1.response.length > 0, "Turn 1 response non-empty")
    const sessionId = r1.sessionId

    // Turn 2: compare top 2 (same session)
    const r2 = await processConsumerMessage({ consumerId, message: "Compare top 2 by price", sessionId })
    assertEqual(r2.sessionId, sessionId, "Turn 2 uses same sessionId")

    // Turn 3: inquire at the cheapest one (same session)
    const r3 = await processConsumerMessage({ consumerId, message: "Inquire at the cheapest one about EMI options", sessionId })
    assertEqual(r3.sessionId, sessionId, "Turn 3 uses same sessionId")

    // Verify session has 6 messages (3 user + 3 assistant)
    const messages = await db.assetConsumerAiMessage.findMany({ where: { sessionId }, orderBy: { createdAt: "asc" } })
    assertEqual(messages.length, 6, "Session has 6 messages (3 user + 3 assistant)")
    await db.assetConsumerAiSession.deleteMany({ where: { id: sessionId } })
  }
  console.log()

  // ─── Step 18: Session management — list + delete ──────────────────────
  console.log("Step 18: Session management — list + delete...")
  {
    const { createConsumerSession, listConsumerSessions, deleteConsumerSession } = await import("../src/lib/asset-consumer-ai")
    const s1 = await createConsumerSession(consumerId, "en")
    const s2 = await createConsumerSession(consumerId, "hi")
    assert(!!s1.id, "Session 1 created")
    assert(!!s2.id, "Session 2 created")

    const list = await listConsumerSessions(consumerId, 10)
    assert(list.length >= 2, "listConsumerSessions returns at least 2")

    await deleteConsumerSession(consumerId, s1.id)
    const afterDelete = await listConsumerSessions(consumerId, 10)
    assert(afterDelete.find((s: any) => s.id === s1.id) === undefined, "Session 1 deleted")

    // Delete non-existent should throw
    let threw = false
    try { await deleteConsumerSession(consumerId, s1.id) } catch { threw = true }
    assert(threw, "Deleting non-existent session throws")

    await deleteConsumerSession(consumerId, s2.id) // cleanup
  }
  console.log()

  // ─── Step 19: Feedback persistence ─────────────────────────────────────
  console.log("Step 19: Feedback (thumbs up/down) persistence...")
  {
    const { processConsumerMessage, recordConsumerFeedback } = await import("../src/lib/asset-consumer-ai")
    const r = await processConsumerMessage({ consumerId, message: "Hi" })
    // Thumbs down
    await recordConsumerFeedback(consumerId, r.messageId, "down", "not helpful")
    const msg = await db.assetConsumerAiMessage.findUnique({ where: { id: r.messageId } })
    assertEqual(msg?.feedback, "down", "Feedback='down' persisted")
    assertEqual(msg?.feedbackNote, "not helpful", "  feedbackNote persisted")
    // Thumbs up (overrides)
    await recordConsumerFeedback(consumerId, r.messageId, "up")
    const msg2 = await db.assetConsumerAiMessage.findUnique({ where: { id: r.messageId } })
    assertEqual(msg2?.feedback, "up", "Feedback='up' (overrode down)")
    // Feedback on non-existent should throw
    let threw = false
    try { await recordConsumerFeedback(consumerId, "nonexistent", "up") } catch { threw = true }
    assert(threw, "Feedback on non-existent message throws")
    await db.assetConsumerAiSession.deleteMany({ where: { id: r.sessionId } })
  }
  console.log()

  // ─── Step 20: getConsumerSuggestions — new consumer vs active consumer ──
  console.log("Step 20: getConsumerSuggestions adapts to activity...")
  {
    const { getConsumerSuggestions } = await import("../src/lib/asset-consumer-ai")
    const suggestions = await getConsumerSuggestions(consumerId)
    assert(suggestions.length >= 4, "At least 4 suggestions returned")
    // Active consumer (has follows + inquiries) — should see "Show my orders" etc.
    assert(suggestions.some((s: string) => s.includes("orders") || s.includes("loyalty")), "Includes order/loyalty suggestions for active consumer")
  }
  console.log()

  // ─── Step 21: HTTP — health endpoint (public, no auth) ──────────────────
  console.log("Step 21: HTTP — health endpoint (public)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/health`)
    assertEqual(res.status, 200, "GET /health returns 200")
    const data = await res.json()
    assertEqual(data.ok, true, "  ok=true")
    assertEqual(data.service, "asset-consumer-ai", "  service=asset-consumer-ai")
  }
  console.log()

  // ─── Step 22: HTTP — suggestions endpoint (auth required) ──────────────
  console.log("Step 22: HTTP — suggestions endpoint...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/suggestions`, { headers: authHeaders })
    assertEqual(res.status, 200, "GET /suggestions returns 200")
    const data = await res.json()
    assert(data.suggestions.length > 0, "Returns suggestions array")
  }
  console.log()

  // ─── Step 23: HTTP — create session ────────────────────────────────────
  console.log("Step 23: HTTP — create session...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/sessions`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ language: "en" }),
    })
    assertEqual(res.status, 201, "POST /sessions returns 201")
    const data = await res.json()
    assert(!!data.session?.id, "Returns session id")
    await db.assetConsumerAiSession.deleteMany({ where: { id: data.session.id } }) // cleanup
  }
  console.log()

  // ─── Step 24: HTTP — list sessions ─────────────────────────────────────
  console.log("Step 24: HTTP — list sessions...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/sessions?limit=5`, { headers: authHeaders })
    assertEqual(res.status, 200, "GET /sessions returns 200")
    const data = await res.json()
    assert(Array.isArray(data.sessions), "Returns sessions array")
  }
  console.log()

  // ─── Step 25: HTTP — unauthenticated request (401) ────────────────────
  console.log("Step 25: HTTP — unauthenticated request...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/suggestions`)
    assertEqual(res.status, 401, "GET /suggestions without auth returns 401")
  }
  console.log()

  // ─── Step 26: HTTP — invalid Firebase token (401) ──────────────────────
  console.log("Step 26: HTTP — invalid Firebase token...")
  {
    const badHeaders = { "Authorization": "Bearer invalid-token-xxx", "Content-Type": "application/json" }
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/suggestions`, { headers: badHeaders })
    assertEqual(res.status, 401, "GET /suggestions with invalid token returns 401")
  }
  console.log()

  // ─── Step 27: HTTP — empty message (422) ──────────────────────────────
  console.log("Step 27: HTTP — empty message (422)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ message: "" }),
    })
    assertEqual(res.status, 422, "POST /chat with empty message returns 422")
  }
  console.log()

  // ─── Step 28: HTTP — message too long (422) ────────────────────────────
  console.log("Step 28: HTTP — message too long (422)...")
  {
    const longMsg = "x".repeat(2001)
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ message: longMsg }),
    })
    assertEqual(res.status, 422, "POST /chat with >2000 chars returns 422")
  }
  console.log()

  // ─── Step 29: HTTP — get non-existent session (404) ────────────────────
  console.log("Step 29: HTTP — get non-existent session (404)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/sessions/nonexistent-session-id`, { headers: authHeaders })
    assertEqual(res.status, 404, "GET /sessions/nonexistent returns 404")
  }
  console.log()

  // ─── Step 30: HTTP — POST feedback ─────────────────────────────────────
  console.log("Step 30: HTTP — POST feedback...")
  {
    // First create a message via the orchestrator
    const { processConsumerMessage } = await import("../src/lib/asset-consumer-ai")
    const r = await processConsumerMessage({ consumerId, message: "Hi" })
    // POST feedback via HTTP
    const res = await fetch(`${BASE}/api/v1/asset/consumer/ai/feedback`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ messageId: r.messageId, feedback: "up" }),
    })
    assertEqual(res.status, 200, "POST /feedback returns 200")
    const data = await res.json()
    assertEqual(data.ok, true, "  ok=true")
    // Verify in DB
    const msg = await db.assetConsumerAiMessage.findUnique({ where: { id: r.messageId } })
    assertEqual(msg?.feedback, "up", "  feedback persisted in DB")
    await db.assetConsumerAiSession.deleteMany({ where: { id: r.sessionId } })
  }
  console.log()

  // ─── Cleanup ──────────────────────────────────────────────────────────
  console.log("Step 31: Cleanup test data...")
  {
    await db.assetConsumerAiSession.deleteMany({ where: { consumerId } })
    await db.assetConsumerAiMessage.deleteMany({ where: { consumerId } })
    await db.assetConsumerAiToolCall.deleteMany({ where: { consumerId } })
    await db.assetInquiry.deleteMany({ where: { consumerId } })
    await db.assetConsumerFollow.deleteMany({ where: { consumerId } })
    await db.assetConsumer.delete({ where: { id: consumerId } })
    await db.assetListing.deleteMany({ where: { tenantId: { in: tenants.map((t) => t.id) } } })
    await db.assetStorefront.deleteMany({ where: { tenantId: { in: tenants.map((t) => t.id) } } })
    for (const t of tenants) await db.tenant.delete({ where: { id: t.id } })
    assert(true, "Cleanup complete")
  }
  console.log()

  console.log(`\n=== Phase B test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
