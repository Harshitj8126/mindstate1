// tests/r1-escalation.test.ts
//
// R1 Receptionist — Phase 1B tests.
//
// Tests the escalation service (createEscalation, routeOwnerResponse,
// listOpenEscalations) and the catalog RAG (searchCatalog,
// formatProductCardAsRichResponse, formatProductCarouselAsRichResponse).
// Uses the same custom `assert(cond, label)` pattern as the other R1
// tests + the existing ai-employee-*.test.ts suite.
//
// Run via: `bun tests/r1-escalation.test.ts`
//
// Test isolation: each test creates its own tenant + conversation +
// chatbot (so the escalation rows don't collide with other tests). The
// cleanupTenant helper deletes everything at the end.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  createEscalation,
  routeOwnerResponse,
  listOpenEscalations,
  ESCALATION_THRESHOLD,
} from "../src/lib/r1-receptionist/escalation-service"
import {
  searchCatalog,
  formatProductCardAsRichResponse,
  formatProductCarouselAsRichResponse,
  type CatalogMatch,
} from "../src/lib/r1-receptionist/catalog-rag"
import { ragQuery } from "../src/lib/ai"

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
      name: `R1 1B Test ${Date.now()}`,
      businessType: "retail",
      planTier: "growth",
      status: "active",
      profileComplete: true,
      whatsappNumber: "919999900000", // the business WhatsApp number (owner manages it)
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r1-1b-${Date.now()}@test.com`,
      name: "R1 1B Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R1 1B Test Chatbot",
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
  await db.ticketEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.ticket.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({
    where: { conversation: { tenantId } },
  }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.assetListing.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.chatbot.deleteMany({ where: { tenantId } }).catch(() => {})
  if (userId) {
    await db.user.delete({ where: { id: userId } }).catch(() => {})
  }
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function makeConversation(tenantId: string, chatbotId: string, phone: string) {
  const crypto = require("crypto") as typeof import("crypto")
  const hash = crypto.createHash("sha256").update(phone).digest("hex")
  return db.conversation.create({
    data: {
      tenantId,
      chatbotId,
      channel: "whatsapp",
      customerIdentifierHash: hash,
      sessionId: `test_1b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    },
  })
}

async function run() {
  console.log("\n=== R1 Phase 1B Tests — Escalation + Catalog RAG ===\n")

  // Seed a shared tenant for the tests
  console.log("Setting up test tenant...")
  const { tenant, user, chatbot } = await seedTestTenant()
  console.log(`  tenant: ${tenant.id} (${tenant.businessType}, whatsappNumber: ${tenant.whatsappNumber})`)
  console.log()

  try {
    // ─── 1. createEscalation creates a Ticket + AiEscalationLog + notifies owner ──
    console.log("1. createEscalation creates a Ticket + AiEscalationLog + notifies owner...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900101")
      const escalationId = await createEscalation({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900101",
        customerMessage: "What's your return policy for electronics?",
        aiConfidence: 0.4,
        triggerReason: "low_confidence",
      })

      const escalation = await db.aiEscalationLog.findUnique({
        where: { id: escalationId },
      })
      assert(escalation !== null, "AiEscalationLog row created")
      assert(escalation!.aiConfidence === 0.4, "aiConfidence persisted (0.4)")
      assert(escalation!.triggerReason === "low_confidence", "triggerReason is low_confidence")
      assert(escalation!.ticketId !== null, "ticketId set (linked to Ticket)")
      assert(escalation!.ownerNotifiedAt !== null, "ownerNotifiedAt set (WhatsApp sent in dev mode)")
      assert(escalation!.status === "owner_notified", "status is owner_notified")
      assert(escalation!.customerMessage === "What's your return policy for electronics?", "customerMessage persisted")

      const ticket = await db.ticket.findUnique({ where: { id: escalation!.ticketId! } })
      assert(ticket !== null, "Ticket row created")
      assert(ticket!.sourceType === "ai_agent", "Ticket sourceType is ai_agent")
      assert(ticket!.status === "open", "Ticket status is open")
      // tags is a JSON string in the DB
      const tags = ticket!.tags ? JSON.parse(ticket!.tags) : []
      assert(Array.isArray(tags) && tags.includes("ai_escalation"), "Ticket tags include ai_escalation")
      assert(Array.isArray(tags) && tags.includes("low_confidence"), "Ticket tags include low_confidence (the triggerReason)")
      assert(ticket!.ticketNumber.match(/^TKT-\d{4}-\d{4}$/) !== null, `Ticket number format TKT-YYYY-NNNN (got: ${ticket!.ticketNumber})`)
      assert(ticket!.createdByName === "R1 Receptionist", "Ticket createdByName is R1 Receptionist")
      assert(ticket!.conversationId === conv.id, "Ticket linked to the conversation")
    }
    console.log()

    // ─── 2. routeOwnerResponse forwards the owner's reply to the customer ──
    console.log("2. routeOwnerResponse forwards the owner's reply to the customer...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900102")
      const escalationId = await createEscalation({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900102",
        customerMessage: "Do you have organic vegetables?",
        aiConfidence: 0.3,
        triggerReason: "low_confidence",
      })

      const result = await routeOwnerResponse({
        tenantId: tenant.id,
        ownerPhone: tenant.whatsappNumber!, // the business number
        ownerResponse: "Yes, we have organic vegetables in stock. Come visit us today!",
      })

      assert(result.routed === true, "routed is true (escalation was found + forwarded)")
      assert(result.escalationId === escalationId, "escalationId matches the one we just created")

      const escalation = await db.aiEscalationLog.findUnique({
        where: { id: escalationId },
      })
      assert(escalation!.ownerResponse?.includes("organic vegetables"), "ownerResponse persisted with the reply text")
      assert(escalation!.status === "resolved", "status is resolved (single exchange auto-resolve)")
      assert(escalation!.ownerRespondedAt !== null, "ownerRespondedAt set")
      assert(escalation!.resolvedAt !== null, "resolvedAt set")

      // The linked ticket should be resolved too
      const ticket = await db.ticket.findUnique({ where: { id: escalation!.ticketId! } })
      assert(ticket!.status === "resolved", "linked Ticket status is resolved")
      assert(ticket!.resolvedAt !== null, "linked Ticket resolvedAt set")
      assert(ticket!.firstResponseAt !== null, "linked Ticket firstResponseAt set (owner replied)")
    }
    console.log()

    // ─── 3. routeOwnerResponse returns routed=false when no open escalation exists ──
    console.log("3. routeOwnerResponse returns routed=false when no open escalation exists...")
    {
      // Use a fresh tenant-like context — first ensure no open escalations exist for this conversation
      // (the previous tests resolved their escalations)
      // We'll create a new conversation + ensure no open escalation is associated with the tenant's
      // recent escalations by waiting/using a different tenant. Simpler: just call routeOwnerResponse
      // right after a cleanup that deletes all open escalations.
      await db.aiEscalationLog.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      const result = await routeOwnerResponse({
        tenantId: tenant.id,
        ownerPhone: tenant.whatsappNumber!,
        ownerResponse: "Hello, this is a test message with no escalation to route to.",
      })
      assert(result.routed === false, "routed is false (no open escalation found)")
      assert(result.escalationId === undefined, "escalationId is undefined")
    }
    console.log()

    // ─── 4. listOpenEscalations returns only non-resolved escalations ──────────
    console.log("4. listOpenEscalations returns only non-resolved escalations...")
    {
      await db.aiEscalationLog.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})

      // Create an open escalation (will be auto-notified since tenant.whatsappNumber is set)
      const conv1 = await makeConversation(tenant.id, chatbot.id, "+919999900103")
      const openId = await createEscalation({
        tenantId: tenant.id,
        conversationId: conv1.id,
        customerPhone: "+919999900103",
        customerMessage: "Open question 1",
        aiConfidence: 0.3,
        triggerReason: "low_confidence",
      })

      // Create a second escalation + immediately resolve it
      const conv2 = await makeConversation(tenant.id, chatbot.id, "+919999900104")
      const resolvedId = await createEscalation({
        tenantId: tenant.id,
        conversationId: conv2.id,
        customerPhone: "+919999900104",
        customerMessage: "Resolved question",
        aiConfidence: 0.3,
        triggerReason: "low_confidence",
      })
      await routeOwnerResponse({
        tenantId: tenant.id,
        ownerPhone: tenant.whatsappNumber!,
        ownerResponse: "Resolved answer",
      })

      const open = await listOpenEscalations(tenant.id)
      assert(open.length >= 1, "listOpenEscalations returns at least 1 (the open one)")
      assert(open.find((e) => e.id === openId) !== undefined, "the open escalation is in the list")
      assert(open.find((e) => e.id === resolvedId) === undefined, "the resolved escalation is NOT in the list")
    }
    console.log()

    // ─── 5. searchCatalog finds products by title match ────────────────────────
    console.log("5. searchCatalog finds products by title match...")
    {
      const listing = await db.assetListing.create({
        data: {
          tenantId: tenant.id,
          title: "India Gate Jeera Rice 1kg",
          price: 300,
          sellingPrice: 280,
          mrp: 300,
          discountPct: 6.67,
          unit: "kg",
          isPublished: true,
          quantityInStock: 50,
          tags: JSON.stringify(["rice", "jeera", "staple"]),
        },
      })

      const matches = await searchCatalog({
        tenantId: tenant.id,
        query: "jeera rice",
      })
      assert(matches.length > 0, "searchCatalog returns at least 1 match")
      assert(matches[0].title.includes("Jeera Rice"), "match title contains 'Jeera Rice'")
      assert(matches[0].matchScore > 0.5, "matchScore is > 0.5 (high-confidence match)")
      assert(matches[0].price === 280, "price is the sellingPrice (280), not the MRP (300)")
      assert(matches[0].mrp === 300, "mrp is 300 (for strikethrough)")
      assert(matches[0].inStock === true, "inStock is true (quantityInStock > 0)")
      assert(matches[0].quantityInStock === 50, "quantityInStock is 50")
      assert(matches[0].unit === "kg", "unit is kg")

      // Cleanup
      await db.assetListing.delete({ where: { id: listing.id } })
    }
    console.log()

    // ─── 6. searchCatalog returns empty for no matches ──────────────────────────
    console.log("6. searchCatalog returns empty for no matches...")
    {
      const matches = await searchCatalog({
        tenantId: tenant.id,
        query: "xyzzynomatchxyz",
      })
      assert(Array.isArray(matches), "searchCatalog returns an array")
      assert(matches.length === 0, "searchCatalog returns [] for no matches")
    }
    console.log()

    // ─── 7. searchCatalog skips unpublished listings by default ─────────────────
    console.log("7. searchCatalog skips unpublished listings by default...")
    {
      const listing = await db.assetListing.create({
        data: {
          tenantId: tenant.id,
          title: "Unpublished Test Product 12345",
          price: 100,
          isPublished: false, // unpublished
          tags: JSON.stringify(["test"]),
        },
      })
      const matches = await searchCatalog({
        tenantId: tenant.id,
        query: "Unpublished Test Product 12345",
      })
      assert(matches.length === 0, "searchCatalog skips unpublished listings by default")

      // Verify includeUnpublished: true returns it
      const matchesAll = await searchCatalog({
        tenantId: tenant.id,
        query: "Unpublished Test Product 12345",
        includeUnpublished: true,
      })
      assert(matchesAll.length > 0, "searchCatalog returns unpublished listings when includeUnpublished: true")

      await db.assetListing.delete({ where: { id: listing.id } })
    }
    console.log()

    // ─── 8. formatProductCardAsRichResponse includes the Add to Cart CTA ──────
    console.log("8. formatProductCardAsRichResponse includes the Add to Cart CTA...")
    {
      const match: CatalogMatch = {
        listingId: "test-listing-1",
        title: "Test Product",
        price: 100,
        mrp: 120,
        discountPct: 16.67,
        unit: "kg",
        inStock: true,
        quantityInStock: 10,
        matchScore: 1.0,
      }
      const rich = formatProductCardAsRichResponse(match, "Test Business")
      assert(rich.text.includes("Test Product"), "text contains the product title")
      assert(rich.text.includes("₹100"), "text contains the price (₹100)")
      assert(rich.text.includes("was ₹120"), "text contains the MRP strikethrough (was ₹120)")
      assert(rich.text.includes("In stock") || rich.text.includes("10 in stock"), "text contains the stock status")
      assert(rich.rich && rich.rich.length > 0, "rich array is non-empty")
      assert(rich.rich![0].type === "product_card", "first rich block is product_card")
      assert((rich.rich![0] as any).name === "Test Product", "product_card.name is set")
      assert((rich.rich![0] as any).price === "₹100", "product_card.price is a string (per RichResponse schema)")
      assert(rich.cta?.label === "Add to Cart", "cta.label is 'Add to Cart'")
      assert(rich.cta?.action === "add_to_cart:test-listing-1", "cta.action is 'add_to_cart:<listingId>' (wired in Phase 3)")
    }
    console.log()

    // ─── 9. formatProductCarouselAsRichResponse returns a carousel block ──────
    console.log("9. formatProductCarouselAsRichResponse returns a carousel block...")
    {
      const matches: CatalogMatch[] = [
        {
          listingId: "test-listing-a",
          title: "Product A",
          price: 100,
          unit: "kg",
          inStock: true,
          matchScore: 0.9,
        },
        {
          listingId: "test-listing-b",
          title: "Product B",
          price: 200,
          unit: "piece",
          inStock: false,
          matchScore: 0.8,
        },
      ]
      const rich = formatProductCarouselAsRichResponse(matches, "Test Business")
      assert(rich.text.includes("2 products"), "text mentions '2 products'")
      assert(rich.rich && rich.rich[0].type === "carousel", "first rich block is carousel")
      const carousel = rich.rich![0] as any
      assert(carousel.items.length === 2, "carousel has 2 items")
      assert(carousel.items[0].title === "Product A", "first carousel item title is Product A")
      assert(carousel.items[0].subtitle.includes("₹100"), "first item subtitle includes price")
      assert(carousel.items[0].subtitle.includes("In stock"), "first item subtitle includes stock status")
      assert(carousel.items[1].subtitle.includes("Out of stock"), "second item subtitle includes out-of-stock")
      assert(carousel.items[0].button?.label === "Add to Cart", "first item has Add to Cart button")
      assert(carousel.items[0].button?.action === "add_to_cart:test-listing-a", "first item button action is add_to_cart:test-listing-a")
    }
    console.log()

    // ─── 10. ragQuery conversationContext param is accepted (smoke test) ──────
    console.log("10. ragQuery conversationContext param is accepted (smoke test)...")
    {
      // This test verifies the ragQuery signature accepts conversationContext
      // without error. The actual LLM call may or may not work in the test
      // environment (depends on ZAI API keys). We just want to verify the
      // param doesn't crash the function on validation/parsing.
      try {
        const result = await ragQuery({
          chatbot,
          tenantId: tenant.id,
          message: "test message",
          plan: { queryLimit: 10000, tier: "growth" } as any,
          history: [],
          conversationContext: {
            customer: { name: "Test Customer", segment: "regular" },
            activeFlow: null,
            cartItems: [
              { listingId: "1", title: "Test Product", quantity: 2, unitPrice: 100 },
            ],
          },
          activeEmployeeRoles: ["R1"],
        })
        // If we got here, the param was accepted. The response shape may vary.
        assert(result !== null && result !== undefined, "ragQuery returned a result (no throw on param validation)")
        assert(typeof result.response === "string", "ragQuery result.response is a string")
      } catch (e: any) {
        // If the LLM call failed (no API keys, network error), that's OK — we
        // just verified the param was accepted. The error should mention api/
        // key/network/fetch, not "conversationContext is not a valid param".
        const msg = String(e?.message || e || "")
        const isParamError = /conversationContext|activeEmployeeRoles|param/i.test(msg)
        assert(!isParamError, `ragQuery did NOT reject the param (error was: ${msg.slice(0, 80)})`)
      }
    }
    console.log()

    // ─── 11. ESCALATION_THRESHOLD is exported + is 0.6 ─────────────────────────
    console.log("11. ESCALATION_THRESHOLD is exported + is 0.6...")
    {
      assert(typeof ESCALATION_THRESHOLD === "number", "ESCALATION_THRESHOLD is a number")
      assert(ESCALATION_THRESHOLD === 0.6, `ESCALATION_THRESHOLD is 0.6 (got: ${ESCALATION_THRESHOLD})`)
    }
    console.log()

    // ─── 12. createEscalation handles missing whatsappNumber gracefully ────────
    console.log("12. createEscalation handles missing whatsappNumber gracefully...")
    {
      // Create a tenant WITHOUT a whatsappNumber
      const noPhoneTenant = await db.tenant.create({
        data: {
          name: `R1 1B NoPhone ${Date.now()}`,
          businessType: "retail",
          planTier: "growth",
          status: "active",
          profileComplete: true,
          // whatsappNumber intentionally not set
        },
      })
      const noPhoneUser = await db.user.create({
        data: {
          tenantId: noPhoneTenant.id,
          email: `r1-1b-nophone-${Date.now()}@test.com`,
          name: "R1 1B NoPhone Owner",
          role: "owner",
          hashedPassword: hashPassword("test"),
        },
      })
      const noPhoneChatbot = await db.chatbot.create({
        data: {
          tenantId: noPhoneTenant.id,
          name: "NoPhone Chatbot",
          welcomeMsg: "Hi",
          fallbackMsg: "Sorry",
          language: "auto",
          isActive: true,
        },
      })
      try {
        const conv = await makeConversation(noPhoneTenant.id, noPhoneChatbot.id, "+919999900200")
        const escalationId = await createEscalation({
          tenantId: noPhoneTenant.id,
          conversationId: conv.id,
          customerPhone: "+919999900200",
          customerMessage: "Test with no owner phone",
          aiConfidence: 0.3,
          triggerReason: "low_confidence",
        })
        const escalation = await db.aiEscalationLog.findUnique({
          where: { id: escalationId },
        })
        assert(escalation !== null, "AiEscalationLog row created even without whatsappNumber")
        assert(escalation!.status === "open", "status is 'open' (NOT owner_notified — no WhatsApp send)")
        assert(escalation!.ownerNotifiedAt === null, "ownerNotifiedAt is null (no notification sent)")
        assert(escalation!.ticketId !== null, "ticketId is still set (Ticket is created regardless)")
      } finally {
        await cleanupTenant(noPhoneTenant.id, noPhoneUser.id)
      }
    }
    console.log()

    // ─── 13. createEscalation truncates long customer messages in the owner ──
    // notification (the full message is preserved in the Ticket + log)
    console.log("13. createEscalation handles long customer messages...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900300")
      const longMessage = "This is a very long customer question. ".repeat(80) // ~3120 chars
      const escalationId = await createEscalation({
        tenantId: tenant.id,
        conversationId: conv.id,
        customerPhone: "+919999900300",
        customerMessage: longMessage,
        aiConfidence: 0.3,
        triggerReason: "low_confidence",
      })
      const escalation = await db.aiEscalationLog.findUnique({
        where: { id: escalationId },
      })
      // The full message is preserved in the AiEscalationLog
      assert(escalation!.customerMessage === longMessage, "full customer message preserved in AiEscalationLog")
      assert(escalation!.customerMessage.length > 2000, `customer message is > 2000 chars (got ${escalation!.customerMessage.length})`)

      // The Ticket description also gets the full message
      const ticket = await db.ticket.findUnique({ where: { id: escalation!.ticketId! } })
      assert(ticket!.description === longMessage, "full customer message preserved in Ticket.description")
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 1B Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test suite failed:", err)
  process.exit(1)
})
