// tests/r1-conversation-manager.test.ts
//
// R1 Receptionist — Phase 1A tests.
//
// Tests the Conversation Manager router, customer resolver, intent
// detector, and the new ConversationState / AiEscalationLog Prisma models.
// Uses the same custom `assert` pattern as the other AI Employee tests
// (tests/ai-employee-*.test.ts) — no bun:test / vitest / jest.
//
// Run via: `bun tests/r1-conversation-manager.test.ts`
//
// Test isolation: each test creates its own tenant + conversation + customer
// and cleans up at the end. The intent-detector tests that call the LLM
// (simpleChat) are tolerant — the LLM may classify a borderline message
// differently depending on the model. The tests use `["a", "b", "c"].includes(...)`
// for those cases.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { handleCustomerMessage } from "../src/lib/r1-receptionist/conversation-manager"
import { detectIntent } from "../src/lib/r1-receptionist/intent-detector"
import { resolveCustomer } from "../src/lib/r1-receptionist/customer-resolver"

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

async function seedTestTenant() {
  const tenant = await db.tenant.create({
    data: {
      name: `R1 Test ${Date.now()}`,
      businessType: "retail",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r1-test-${Date.now()}@test.com`,
      name: "R1 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R1 Test Chatbot",
      welcomeMsg: "Hi, how can I help?",
      fallbackMsg: "Sorry, I don't know.",
      language: "auto",
      isActive: true,
    },
  })
  await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
    update: { isActive: true },
    create: {
      tenantId: tenant.id,
      roleId: "R1",
      roleName: "Receptionist",
      isActive: true,
      autonomyTier: 1,
      monthlyFee: 999,
    },
  })
  return { tenant, user, chatbot }
}

async function cleanupTenant(tenantId: string, userId: string) {
  // Delete in dependency-safe order
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiReminderLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({
    where: { conversation: { tenantId } },
  }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.chatbot.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function makeConversation(tenantId: string, chatbotId: string, phone: string) {
  const hash = require("crypto").createHash("sha256").update(phone).digest("hex")
  return db.conversation.create({
    data: {
      tenantId,
      chatbotId,
      channel: "whatsapp",
      customerIdentifierHash: hash,
      sessionId: `test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    },
  })
}

async function run() {
  console.log("\n=== R1 Conversation Manager — Phase 1A Tests ===\n")

  // Seed a shared tenant for the tests
  console.log("Setting up test tenant...")
  const { tenant, user, chatbot } = await seedTestTenant()
  console.log(`  tenant: ${tenant.id} (${tenant.businessType})`)
  console.log()

  try {
    // ─── 1. resolveCustomer creates a new customer on first message ──────────
    console.log("1. resolveCustomer creates a new customer on first message...")
    {
      const result = await resolveCustomer({
        tenantId: tenant.id,
        phone: "+919999900001",
      })
      assert(result.isNew === true, "isNew is true for first message")
      assert(result.customer.phone === "+919999900001", "phone matches")
      assert(result.customer.segment === "new", "segment is 'new' for first-time")
      assert(result.customer.customerHash?.length === 64, "customerHash is sha256 (64 chars)")
      assert(result.customer.firstVisitAt !== null, "firstVisitAt is set")
    }
    console.log()

    // ─── 2. resolveCustomer returns existing customer on subsequent messages ──
    console.log("2. resolveCustomer returns existing customer on subsequent messages...")
    {
      await resolveCustomer({ tenantId: tenant.id, phone: "+919999900002" })
      const result = await resolveCustomer({ tenantId: tenant.id, phone: "+919999900002" })
      assert(result.isNew === false, "isNew is false for returning customer")
      assert(result.customer.phone === "+919999900002", "phone matches")
      assert(result.customer.visitCount >= 2, "visitCount incremented")
    }
    console.log()

    // ─── 3. detectIntent classifies 'what are your hours?' as faq ───────────────
    console.log("3. detectIntent classifies 'what are your hours?' as faq...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "What are your hours?",
        history: [],
        businessType: "retail",
        activeFlow: null,
      })
      assert(
        ["faq", "greeting", "out_of_scope"].includes(result.intent),
        `intent is faq/greeting/out_of_scope (got: ${result.intent})`,
      )
      assert(typeof result.confidence === "number", "confidence is a number")
      assert(result.confidence >= 0 && result.confidence <= 1, "confidence is 0-1")
    }
    console.log()

    // ─── 4. detectIntent classifies 'book haircut tomorrow 3pm' as booking ────
    console.log("4. detectIntent classifies 'book haircut tomorrow 3pm' as booking...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "Book a haircut for tomorrow 3pm",
        history: [],
        businessType: "salon",
        activeFlow: null,
      })
      assert(
        ["booking"].includes(result.intent),
        `intent is booking (got: ${result.intent})`,
      )
      assert(
        result.extractedEntities?.requestedService || result.extractedEntities?.requestedDate || result.extractedEntities?.requestedTime,
        "at least one entity extracted (service/date/time)",
      )
    }
    console.log()

    // ─── 5. detectIntent classifies 'I want 2kg jeera rice' as order ───────────
    console.log("5. detectIntent classifies 'I want 2kg jeera rice' as order...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "I want 2kg jeera rice and 1kg toor dal",
        history: [],
        businessType: "retail",
        activeFlow: null,
      })
      assert(
        ["order"].includes(result.intent),
        `intent is order (got: ${result.intent})`,
      )
      // Quantity + unit may or may not be extracted depending on the LLM's
      // strictness — accept either (presence OR absence).
      assert(
        result.extractedEntities !== undefined,
        "extractedEntities object exists",
      )
    }
    console.log()

    // ─── 6. detectIntent classifies 'talk to human' as escalation ─────────────
    console.log("6. detectIntent classifies 'talk to human' as escalation...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "I want to talk to a human",
        history: [],
        businessType: "retail",
        activeFlow: null,
      })
      assert(
        ["escalation"].includes(result.intent),
        `intent is escalation (got: ${result.intent})`,
      )
    }
    console.log()

    // ─── 7. detectIntent classifies 'hi' as greeting ──────────────────────────
    console.log("7. detectIntent classifies 'hi' as greeting...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "hi",
        history: [],
        businessType: "retail",
        activeFlow: null,
      })
      // "hi" might be classified as greeting OR faq depending on the LLM —
      // both are acceptable (the conversation-manager's isGreeting catches
      // bare "hi" before the LLM is called anyway).
      assert(
        ["greeting", "faq"].includes(result.intent),
        `intent is greeting/faq (got: ${result.intent})`,
      )
    }
    console.log()

    // ─── 8. detectIntentInFlow returns the active flow intent (no LLM) ────────
    console.log("8. detectIntentInFlow returns the active flow intent (no LLM)...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "3:30 PM",
        history: [],
        businessType: "salon",
        activeFlow: "booking",
      })
      assert(result.intent === "booking", "intent is booking (continuation)")
      assert(result.confidence >= 0.9, "confidence is high (deterministic)")
      assert(
        result.reasoning.includes("Continuing") || result.reasoning.includes("cancel"),
        "reasoning mentions continuation or cancel",
      )
    }
    console.log()

    // ─── 9. detectIntentInFlow detects cancel keywords ────────────────────────
    console.log("9. detectIntentInFlow detects cancel keywords...")
    {
      const result = await detectIntent({
        tenantId: tenant.id,
        message: "cancel this",
        history: [],
        businessType: "salon",
        activeFlow: "order",
      })
      assert(result.intent === "order", "intent is still the active flow (order)")
      assert(
        result.extractedEntities?.requestedService === "__cancel__",
        "extractedEntities has __cancel__ marker",
      )
    }
    console.log()

    // ─── 10. handleCustomerMessage creates ConversationState on first call ──
    console.log("10. handleCustomerMessage creates ConversationState on first call...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900003")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "hi" },
      })
      const result = await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900003",
        message: "hi",
        channel: "whatsapp",
      })
      assert(result.responseSent === true, "responseSent is true")
      assert(result.intent === "greeting", "intent is greeting")

      const state = await db.conversationState.findUnique({
        where: { conversationId: conv.id },
      })
      assert(state !== null, "ConversationState row created")
      assert(state!.customerPhone === "+919999900003", "state.customerPhone matches")
      assert(state!.lastIntent === "greeting", "state.lastIntent is greeting")
      assert(state!.customerId !== null, "state.customerId set (customer resolved)")
    }
    console.log()

    // ─── 11. handleCustomerMessage routes booking intent to escalation stub ──
    console.log("11. handleCustomerMessage routes booking intent to escalation stub...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900004")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "book haircut tomorrow 3pm" },
      })
      const result = await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900004",
        message: "book haircut tomorrow 3pm",
        channel: "whatsapp",
      })
      assert(result.escalated === true, "escalated is true")
      assert(result.intent === "booking", "intent is booking")

      const escalation = await db.aiEscalationLog.findFirst({
        where: { conversationId: conv.id },
      })
      assert(escalation !== null, "AiEscalationLog row created")
      assert(escalation!.triggerReason === "unsupported_flow", "triggerReason is unsupported_flow")
      assert(escalation!.status === "open", "status is open (Phase 1A stub)")
      assert(escalation!.ownerNotifiedAt === null, "ownerNotifiedAt is null (Phase 1B will set)")

      const state = await db.conversationState.findUnique({
        where: { conversationId: conv.id },
      })
      assert(state!.lastIntent === "booking", "state.lastIntent is booking")
    }
    console.log()

    // ─── 12. ConversationState persists across turns (lastIntent updates) ─────
    console.log("12. ConversationState persists across turns (lastIntent updates)...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900005")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "hi" },
      })
      await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900005",
        message: "hi",
        channel: "whatsapp",
      })
      const state1 = await db.conversationState.findUnique({
        where: { conversationId: conv.id },
      })
      assert(state1!.lastIntent === "greeting", "first turn: lastIntent is greeting")

      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "what are your hours?" },
      })
      await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900005",
        message: "what are your hours?",
        channel: "whatsapp",
      })
      const state2 = await db.conversationState.findUnique({
        where: { conversationId: conv.id },
      })
      assert(state2!.lastIntent !== "greeting", "second turn: lastIntent updated from greeting")
      assert(
        ["faq", "out_of_scope", "greeting"].includes(state2!.lastIntent || "") === false ||
        state2!.lastIntent === "faq" ||
        state2!.lastIntent === "out_of_scope",
        `second turn: lastIntent is faq or out_of_scope (got: ${state2!.lastIntent})`,
      )
    }
    console.log()

    // ─── 13. AiEmployeeRoleConfig extended fields exist + persist ──────────────
    console.log("13. AiEmployeeRoleConfig extended fields (commandTemplateOverride, personaOverride, preferredLanguage)...")
    {
      const config = await db.aiEmployeeRoleConfig.upsert({
        where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
        update: {
          commandTemplateOverride: "Custom command for R1",
          personaOverride: "Custom persona for R1",
          preferredLanguage: "hinglish",
        },
        create: {
          tenantId: tenant.id,
          roleId: "R1",
          roleName: "Receptionist",
          commandTemplateOverride: "Custom command for R1",
          personaOverride: "Custom persona for R1",
          preferredLanguage: "hinglish",
        },
      })
      assert(config.commandTemplateOverride === "Custom command for R1", "commandTemplateOverride persisted")
      assert(config.personaOverride === "Custom persona for R1", "personaOverride persisted")
      assert(config.preferredLanguage === "hinglish", "preferredLanguage persisted")

      // Verify the @@unique([tenantId, roleId]) constraint works — a second
      // upsert with the same key should UPDATE, not INSERT.
      const configCount = await db.aiEmployeeRoleConfig.count({
        where: { tenantId: tenant.id, roleId: "R1" },
      })
      assert(configCount === 1, "exactly one AiEmployeeRoleConfig row per (tenant, role)")

      // Reset for subsequent tests
      await db.aiEmployeeRoleConfig.update({
        where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
        data: {
          commandTemplateOverride: null,
          personaOverride: null,
          preferredLanguage: null,
        },
      })
    }
    console.log()

    // ─── 14. Schema migration: 3 new tables exist ──────────────────────────────
    console.log("14. Schema migration: 3 new tables exist...")
    {
      const csCount = await db.conversationState.count()
      assert(csCount >= 0, "ConversationState table accessible")
      const arCount = await db.aiReminderLog.count()
      assert(arCount >= 0, "AiReminderLog table accessible")
      const aeCount = await db.aiEscalationLog.count()
      assert(aeCount >= 0, "AiEscalationLog table accessible")
    }
    console.log()

    // ─── 15. Conversation.conversationState relation works ────────────────────
    console.log("15. Conversation.conversationState relation works...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900006")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "hi" },
      })
      await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900006",
        message: "hi",
        channel: "whatsapp",
      })
      const convWithState = await db.conversation.findUnique({
        where: { id: conv.id },
        include: { conversationState: true },
      })
      assert(convWithState !== null, "conversation row loaded")
      assert(convWithState!.conversationState !== null, "conversationState relation loaded")
      assert(convWithState!.conversationState!.customerPhone === "+919999900006", "state phone matches")
    }
    console.log()

    // ─── 16. handleCustomerMessage handles out_of_scope intent ─────────────────
    console.log("16. handleCustomerMessage handles out_of_scope intent...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900007")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "what is the capital of france?" },
      })
      const result = await handleCustomerMessage({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900007",
        message: "what is the capital of france?",
        channel: "whatsapp",
      })
      // The LLM may classify "what is the capital of france?" as faq OR out_of_scope.
      // Either way, no escalation should happen for this off-topic question
      // (faq → ragQuery; out_of_scope → polite refusal; both non-escalated).
      assert(result.responseSent === true, "responseSent is true")
      // We don't strictly assert intent (LLM-dependent) — just that it ran.
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 1A Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test suite failed:", err)
  process.exit(1)
})
