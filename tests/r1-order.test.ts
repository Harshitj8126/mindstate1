// tests/r1-order.test.ts
//
// R1 Receptionist — Phase 3 tests.
//
// Tests the order rule engine (handleOrder, initiateOrder, cart building,
// UPI payment, COD OTP via WhatsApp, order cancellation), the order status
// lookup, the consumer resolver, and the NL item extractor.
//
// Uses the same custom `assert(cond, label)` pattern as the other R1 tests.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { handleOrder, handleOrderStatusLookup } from "../src/lib/r1-receptionist/order-rule"
import { resolveConsumer } from "../src/lib/r1-receptionist/consumer-resolver"
import { extractRequestedItems } from "../src/lib/r1-receptionist/order-extractor"
import { sendOtpViaWhatsApp, verifyOtpFromWhatsAppReply } from "../src/lib/r1-receptionist/cod-otp-whatsapp"
import { generateUPILink, formatINR, validateUpiVpa } from "../src/lib/kirana-upi"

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
      name: `R1 3 Test ${Date.now()}`,
      businessType: "retail",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r1-3-${Date.now()}@test.com`,
      name: "R1 3 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R1 3 Test Chatbot",
      welcomeMsg: "Hi",
      fallbackMsg: "Sorry",
      language: "auto",
      isActive: true,
    },
  })
  // Create a storefront (AssetStorefront.tenantId is @unique)
  const storefront = await db.assetStorefront.create({
    data: {
      tenantId: tenant.id,
      slug: `r1-3-test-${Date.now()}`,
      name: "R1 3 Test Store",
      isPublished: true,
      publishedAt: new Date(),
    },
  })
  // Create test listings
  const listing1 = await db.assetListing.create({
    data: {
      tenantId: tenant.id,
      storefrontId: storefront.id,
      title: "India Gate Jeera Rice 1kg",
      price: 300,
      sellingPrice: 280,
      mrp: 300,
      unit: "kg",
      isPublished: true,
      quantityInStock: 50,
      tags: JSON.stringify(["rice", "jeera", "staple"]),
    },
  })
  const listing2 = await db.assetListing.create({
    data: {
      tenantId: tenant.id,
      storefrontId: storefront.id,
      title: "Tata Sampann Toor Dal 1kg",
      price: 120,
      sellingPrice: 110,
      unit: "kg",
      isPublished: true,
      quantityInStock: 30,
      tags: JSON.stringify(["dal", "toor", "staple"]),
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
  return { tenant, user, chatbot, storefront, listing1, listing2 }
}

async function cleanupTenant(tenantId: string, userId: string) {
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiReminderLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.scheduledJob.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.ticketEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.ticket.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.codOtpVerification.deleteMany({
    where: { orderId: { contains: tenantId } },
  }).catch(() => {})
  await db.marketplaceOrder.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.cart.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.assetListing.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.assetStorefront.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.assetConsumer.deleteMany({ where: { phone: { startsWith: "+9199999" } } }).catch(() => {})
  await db.message.deleteMany({
    where: { conversation: { tenantId } },
  }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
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
      sessionId: `test_3_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    },
  })
}

async function run() {
  console.log("\n=== R1 Phase 3 Tests — Order Flow ===\n")

  console.log("Setting up test tenant + storefront + listings...")
  const { tenant, user, chatbot, storefront, listing1, listing2 } = await seedTestTenant()
  console.log(`  tenant: ${tenant.id} (retail), storefront: ${storefront.slug}, listings: ${listing1.title}, ${listing2.title}`)
  console.log()

  try {
    // ─── 1. extractRequestedItems parses a multi-item order ──────────────────
    console.log("1. extractRequestedItems parses 'I want 2kg jeera rice and 1kg toor dal'...")
    {
      const items = await extractRequestedItems("I want 2kg jeera rice and 1kg toor dal")
      assert(items.length === 2, `extracted 2 items (got: ${items.length})`)
      if (items.length >= 1) {
        assert(
          items[0].productName.toLowerCase().includes("jeera"),
          `first item is jeera-related (got: ${items[0].productName})`,
        )
        assert(items[0].quantity === 2, `first item quantity is 2 (got: ${items[0].quantity})`)
        assert(items[0].unit === "kg", `first item unit is kg (got: ${items[0].unit})`)
      }
      if (items.length >= 2) {
        assert(
          items[1].productName.toLowerCase().includes("toor"),
          `second item is toor-related (got: ${items[1].productName})`,
        )
        assert(items[1].quantity === 1, `second item quantity is 1 (got: ${items[1].quantity})`)
      }
    }
    console.log()

    // ─── 2. extractRequestedItems returns empty for non-order messages ────────
    console.log("2. extractRequestedItems returns empty for non-order messages...")
    {
      const items = await extractRequestedItems("What are your hours?")
      assert(items.length === 0, `returns 0 items for a question (got: ${items.length})`)
    }
    console.log()

    // ─── 3. resolveConsumer creates an AssetConsumer on first call ───────────
    console.log("3. resolveConsumer creates an AssetConsumer on first call...")
    {
      const result = await resolveConsumer({
        tenantId: tenant.id,
        phone: "+919999900401",
      })
      assert(result.isNew === true, "isNew is true for first call")
      assert(result.consumer.phone === "+919999900401", "phone matches")
      assert(result.consumer.firebaseUid?.startsWith("r1-"), "firebaseUid starts with 'r1-' (synthetic)")
      assert(result.storefrontId === storefront.id, "storefrontId matches the tenant's storefront")

      // Second call should return the existing consumer
      const result2 = await resolveConsumer({
        tenantId: tenant.id,
        phone: "+919999900401",
      })
      assert(result2.isNew === false, "isNew is false for second call")
      assert(result2.consumer.id === result.consumer.id, "same consumer ID")
    }
    console.log()

    // ─── 4. handleOrder initiates the order flow ─────────────────────────────
    console.log("4. handleOrder initiates the order flow with 'I want 2kg jeera rice'...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900301")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "I want 2kg jeera rice and 1kg toor dal" },
      })
      const result = await handleOrder(
        {
          conversationId: conv.id,
          tenantId: tenant.id,
          customerPhone: "+919999900301",
          recentMessages: [],
          activeFlow: null,
          flowData: null,
          cartItems: null,
          lastIntent: null,
          businessType: "retail",
          businessName: tenant.name,
        },
        {
          tenantId: tenant.id,
          conversationId: conv.id,
          customerPhone: "+919999900301",
          message: "I want 2kg jeera rice and 1kg toor dal",
          channel: "whatsapp",
        },
        { intent: "order", confidence: 0.95, reasoning: "Customer wants to order" },
      )
      assert(result.updatedFlow === "order", `updatedFlow is 'order' (got: ${result.updatedFlow})`)
      assert(result.updatedFlowData !== null, "updatedFlowData is set")
      const flowData = result.updatedFlowData as any
      assert(
        flowData.step === "awaiting_cart_confirmation",
        `step is 'awaiting_cart_confirmation' (got: ${flowData.step})`,
      )
      assert(
        Array.isArray(flowData.matchedItems) && flowData.matchedItems.length === 2,
        `matchedItems has 2 items (got: ${flowData.matchedItems?.length})`,
      )
      assert(
        flowData.matchedItems[0]?.listing?.title?.includes("Jeera Rice"),
        `first match is Jeera Rice (got: ${flowData.matchedItems[0]?.listing?.title})`,
      )
      assert(flowData.consumerId !== undefined, "consumerId is set")
      assert(flowData.storefrontId !== undefined, "storefrontId is set")
      assert(flowData.cartId !== undefined, "cartId is set")
      assert(flowData.cartTotals !== undefined, "cartTotals is set")
      assert(
        typeof flowData.cartTotals?.grandTotalPaise === "number",
        "cartTotals.grandTotalPaise is a number",
      )
    }
    console.log()

    // ─── 5. handleOrder with no storefront escalates ─────────────────────────
    console.log("5. handleOrder with no storefront (non-ASSET vertical) escalates...")
    {
      // Create a salon tenant (no storefront)
      const salonTenant = await db.tenant.create({
        data: {
          name: `R1 3 NoStore ${Date.now()}`,
          businessType: "salon",
          planTier: "growth",
          status: "active",
          profileComplete: true,
        },
      })
      const salonUser = await db.user.create({
        data: {
          tenantId: salonTenant.id,
          email: `r1-3-salon-${Date.now()}@test.com`,
          name: "Salon Owner",
          role: "owner",
          hashedPassword: hashPassword("test"),
        },
      })
      const salonChatbot = await db.chatbot.create({
        data: {
          tenantId: salonTenant.id,
          name: "Salon Chatbot",
          welcomeMsg: "Hi",
          fallbackMsg: "Sorry",
          language: "auto",
          isActive: true,
        },
      })
      const conv = await makeConversation(salonTenant.id, salonChatbot.id, "+919999900399")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "I want 2kg rice" },
      })
      const result = await handleOrder(
        {
          conversationId: conv.id,
          tenantId: salonTenant.id,
          customerPhone: "+919999900399",
          recentMessages: [],
          activeFlow: null,
          flowData: null,
          cartItems: null,
          lastIntent: null,
          businessType: "salon",
          businessName: salonTenant.name,
        },
        {
          tenantId: salonTenant.id,
          conversationId: conv.id,
          customerPhone: "+919999900399",
          message: "I want 2kg rice",
          channel: "whatsapp",
        },
        { intent: "order", confidence: 0.95, reasoning: "Customer wants to order" },
      )
      // Salon doesn't support ordering via ASSET → should escalate
      assert(result.escalated === true, "escalated is true (salon doesn't support ordering)")
      assert(result.escalationId !== undefined, "escalationId is set")

      // Cleanup
      await cleanupTenant(salonTenant.id, salonUser.id)
    }
    console.log()

    // ─── 6. handleOrderStatusLookup returns 'no orders' for new customers ──────
    console.log("6. handleOrderStatusLookup returns 'no orders' for new customers...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900999")
      const result = await handleOrderStatusLookup(
        {
          conversationId: conv.id,
          tenantId: tenant.id,
          customerPhone: "+919999900999",
          recentMessages: [],
          activeFlow: null,
          flowData: null,
          cartItems: null,
          lastIntent: null,
          businessType: "retail",
          businessName: tenant.name,
        },
        {
          tenantId: tenant.id,
          conversationId: conv.id,
          customerPhone: "+919999900999",
          message: "where is my order?",
          channel: "whatsapp",
        },
        { intent: "status_check", confidence: 0.9, reasoning: "Status check" },
      )
      assert(
        result.response?.includes("couldn't find") || result.response?.includes("no orders"),
        `response says 'no orders' (got: ${result.response?.slice(0, 60)})`,
      )
    }
    console.log()

    // ─── 7. handleOrderStatusLookup returns the most recent order status ──────
    console.log("7. handleOrderStatusLookup returns the most recent order status...")
    {
      // Create an AssetConsumer + MarketplaceOrder for the test customer
      const consumer = await db.assetConsumer.create({
        data: {
          firebaseUid: `r1-test-status-${Date.now()}`,
          phone: "+919999900501",
          displayName: "Status Test",
        },
      })
      const order = await db.marketplaceOrder.create({
        data: {
          tenantId: tenant.id,
          storefrontId: storefront.id,
          consumerId: consumer.id,
          orderNumber: `ORD-TEST-${Date.now()}`,
          orderState: "out_for_delivery",
          paymentStatus: "captured",
          fulfillmentStatus: "in_transit",
          placedAt: new Date(),
          subtotalPaise: 72000,
          grandTotalPaise: 78600,
          customerSnapshotJson: JSON.stringify({ name: "Status Test", phone: "+919999900501" }),
          itemsSnapshotJson: JSON.stringify([]),
          idempotencyKey: `test-status-${Date.now()}`,
          deliveryOtp: "1234",
        },
      })

      const result = await handleOrderStatusLookup(
        {
          conversationId: "test-conv",
          tenantId: tenant.id,
          customerPhone: "+919999900501",
          recentMessages: [],
          activeFlow: null,
          flowData: null,
          cartItems: null,
          lastIntent: null,
          businessType: "retail",
          businessName: tenant.name,
        },
        {
          tenantId: tenant.id,
          conversationId: "test-conv",
          customerPhone: "+919999900501",
          message: "where is my order?",
          channel: "whatsapp",
        },
        { intent: "status_check", confidence: 0.9, reasoning: "Status check" },
      )
      assert(
        result.response?.includes(order.orderNumber),
        `response contains the order number (got: ${result.response?.slice(0, 80)})`,
      )
      assert(
        result.response?.includes("Out for delivery"),
        `response says 'Out for delivery' (got: ${result.response?.slice(0, 80)})`,
      )

      // Cleanup
      await db.marketplaceOrder.delete({ where: { id: order.id } }).catch(() => {})
      await db.assetConsumer.delete({ where: { id: consumer.id } }).catch(() => {})
    }
    console.log()

    // ─── 8. WhatsApp-based COD OTP service sends an OTP ────────────────────────
    console.log("8. WhatsApp-based COD OTP service sends an OTP...")
    {
      // Create a temp order for the OTP
      const order = await db.marketplaceOrder.create({
        data: {
          tenantId: tenant.id,
          storefrontId: storefront.id,
          orderNumber: `ORD-OTP-${Date.now()}`,
          orderState: "placed",
          paymentStatus: "cod_pending",
          placedAt: new Date(),
          subtotalPaise: 5000,
          grandTotalPaise: 10000,
          customerSnapshotJson: JSON.stringify({ name: "OTP Test", phone: "+919999900601" }),
          itemsSnapshotJson: JSON.stringify([]),
          idempotencyKey: `test-otp-${Date.now()}`,
        },
      })

      const sendResult = await sendOtpViaWhatsApp({
        tenantId: tenant.id,
        customerPhone: "+919999900601",
        orderId: order.id,
        orderNumber: order.orderNumber,
        amount: 100,
      })
      assert(sendResult.success === true, "sendOtpViaWhatsApp returns success: true")
      assert(sendResult.reference !== undefined, "reference is set (the orderId)")

      // Verify the CodOtpVerification row was created
      const otpRow = await db.codOtpVerification.findUnique({
        where: { orderId: order.id },
      })
      assert(otpRow !== null, "CodOtpVerification row created")
      assert(otpRow!.phone === "+919999900601", "OTP row phone matches")
      assert(otpRow!.otpHash !== undefined, "OTP hash is set")
      assert(otpRow!.expiresAt > new Date(), "OTP expires in the future")

      // Cleanup
      await db.codOtpVerification.delete({ where: { orderId: order.id } }).catch(() => {})
      await db.marketplaceOrder.delete({ where: { id: order.id } }).catch(() => {})
    }
    console.log()

    // ─── 9. formatINR formats amounts in the Indian numbering system ───────────
    console.log("9. formatINR formats amounts in the Indian numbering system...")
    {
      assert(formatINR(786) === "₹786.00", `formatINR(786) = ₹786.00 (got: ${formatINR(786)})`)
      assert(formatINR(123456) === "₹1,23,456.00", `formatINR(123456) = ₹1,23,456.00 (got: ${formatINR(123456)})`)
      assert(formatINR(0) === "₹0.00", `formatINR(0) = ₹0.00 (got: ${formatINR(0)})`)
    }
    console.log()

    // ─── 10. generateUPILink creates a valid UPI deep link ────────────────────
    console.log("10. generateUPILink creates a valid UPI deep link...")
    {
      const link = generateUPILink({
        vpa: "sharmakirana@upi",
        name: "Sharma Kirana",
        amount: 786,
        description: "Test order",
      })
      assert(link.includes("upi://pay?"), "link starts with upi://pay?")
      assert(link.includes("pa=sharmakirana"), "link contains the VPA (pa=sharmakirana)")
      assert(link.includes("am=786.00"), "link contains the amount (am=786.00)")
      assert(link.includes("pn=Sharma"), "link contains the payee name (pn=)")
      assert(validateUpiVpa("sharmakirana@upi") === true, "validateUpiVpa returns true for a valid VPA")
      assert(validateUpiVpa("invalid-vpa") === false, "validateUpiVpa returns false for an invalid VPA")
    }
    console.log()

    // ─── 11. resolveConsumer throws for a tenant with no storefront ──────────
    console.log("11. resolveConsumer throws for a tenant with no storefront...")
    {
      // Create a tenant with no published storefront
      const noStoreTenant = await db.tenant.create({
        data: {
          name: `R1 3 NoStore ${Date.now()}`,
          businessType: "retail",
          planTier: "growth",
          status: "active",
          profileComplete: true,
        },
      })
      const noStoreUser = await db.user.create({
        data: {
          tenantId: noStoreTenant.id,
          email: `r1-3-nostore-${Date.now()}@test.com`,
          name: "NoStore Owner",
          role: "owner",
          hashedPassword: hashPassword("test"),
        },
      })
      try {
        await resolveConsumer({
          tenantId: noStoreTenant.id,
          phone: "+919999900701",
        })
        assert(false, "resolveConsumer should have thrown")
      } catch (e: any) {
        assert(
          String(e?.message || e).includes("No published storefront"),
          "throws 'No published storefront' error",
        )
      }
      await cleanupTenant(noStoreTenant.id, noStoreUser.id)
    }
    console.log()

    // ─── 12. handleOrder with non-ordering vertical escalates ─────────────────
    console.log("12. handleOrder with non-ordering vertical escalates...")
    {
      // Create an agency tenant (no ordering support)
      const agencyTenant = await db.tenant.create({
        data: {
          name: `R1 3 Agency ${Date.now()}`,
          businessType: "agency",
          planTier: "growth",
          status: "active",
          profileComplete: true,
        },
      })
      const agencyUser = await db.user.create({
        data: {
          tenantId: agencyTenant.id,
          email: `r1-3-agency-${Date.now()}@test.com`,
          name: "Agency Owner",
          role: "owner",
          hashedPassword: hashPassword("test"),
        },
      })
      const agencyChatbot = await db.chatbot.create({
        data: {
          tenantId: agencyTenant.id,
          name: "Agency Chatbot",
          welcomeMsg: "Hi",
          fallbackMsg: "Sorry",
          language: "auto",
          isActive: true,
        },
      })
      const conv = await makeConversation(agencyTenant.id, agencyChatbot.id, "+919999900801")
      await db.message.create({
        data: { conversationId: conv.id, role: "user", content: "I want to order 2 marketing packages" },
      })
      const result = await handleOrder(
        {
          conversationId: conv.id,
          tenantId: agencyTenant.id,
          customerPhone: "+919999900801",
          recentMessages: [],
          activeFlow: null,
          flowData: null,
          cartItems: null,
          lastIntent: null,
          businessType: "agency",
          businessName: agencyTenant.name,
        },
        {
          tenantId: agencyTenant.id,
          conversationId: conv.id,
          customerPhone: "+919999900801",
          message: "I want to order 2 marketing packages",
          channel: "whatsapp",
        },
        { intent: "order", confidence: 0.9, reasoning: "Customer wants to order" },
      )
      // Agency doesn't support ordering → should escalate
      assert(result.escalated === true, "escalated is true (agency doesn't support ordering)")

      await cleanupTenant(agencyTenant.id, agencyUser.id)
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 3 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test suite failed:", err)
  process.exit(1)
})
