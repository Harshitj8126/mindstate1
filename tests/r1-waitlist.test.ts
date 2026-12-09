// tests/r1-waitlist.test.ts
//
// R1 Receptionist — Phase 4 tests.
// Tests the waitlist rule engine, proactive tick executor, and the
// salon.list_upcoming_appointments Copilot tool.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { handleWaitlist, notifyWaitlistPersonOfOpenSlot } from "../src/lib/r1-receptionist/waitlist-rule"
import { processTickProposals, handleProposalApprovalReply } from "../src/lib/r1-receptionist/proactive-tick-executor"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedSalonTenant() {
  const tenant = await db.tenant.create({
    data: { name: `R1 4 Test ${Date.now()}`, businessType: "salon", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r1-4-${Date.now()}@test.com`, name: "R1 4 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R1 4 Chatbot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  const service = await db.salonService.create({
    data: { tenantId: tenant.id, name: "Haircut", category: "Hair", duration: 30, price: 300, isAvailable: true },
  })
  const stylist = await db.salonStylist.create({
    data: { tenantId: tenant.id, name: "Priya", isActive: true, rating: 4.5, workingDays: JSON.stringify(["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]), workingHours: "09:00-21:00" },
  })
  await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: tenant.id, roleId: "R1" } },
    update: { isActive: true },
    create: { tenantId: tenant.id, roleId: "R1", roleName: "Receptionist", isActive: true, autonomyTier: 1, monthlyFee: 999 },
  })
  return { tenant, user, chatbot, service, stylist }
}

async function cleanupTenant(tenantId: string, userId: string) {
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiReminderLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.salonWaitlist.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.salonAppointment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.salonService.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.salonStylist.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.salonCustomer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.chatbot.deleteMany({ where: { tenantId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function makeConversation(tenantId: string, chatbotId: string, phone: string) {
  const crypto = require("crypto") as typeof import("crypto")
  const hash = crypto.createHash("sha256").update(phone).digest("hex")
  return db.conversation.create({
    data: { tenantId, chatbotId, channel: "whatsapp", customerIdentifierHash: hash, sessionId: `test_4_${Date.now()}_${Math.random().toString(36).slice(2,8)}` },
  })
}

async function run() {
  console.log("\n=== R1 Phase 4 Tests — Waitlist + Proactive ===\n")
  console.log("Setting up salon test tenant...")
  const { tenant, user, chatbot, service, stylist } = await seedSalonTenant()
  console.log(`  tenant: ${tenant.id}, service: ${service.name}, stylist: ${stylist.name}`)
  console.log()

  try {
    // 1. handleWaitlist adds customer to the waitlist + returns position
    console.log("1. handleWaitlist adds customer to the waitlist + returns position...")
    {
      const conv = await makeConversation(tenant.id, chatbot.id, "+919999900701")
      await db.message.create({ data: { conversationId: conv.id, role: "user", content: "any slots tomorrow for a haircut?" } })
      const result = await handleWaitlist(
        { conversationId: conv.id, tenantId: tenant.id, customerPhone: "+919999900701", recentMessages: [], activeFlow: null, flowData: null, cartItems: null, lastIntent: null, businessType: "salon", businessName: tenant.name },
        { tenantId: tenant.id, conversationId: conv.id, customerPhone: "+919999900701", message: "any slots tomorrow for a haircut?", channel: "whatsapp" },
        { intent: "waitlist", confidence: 0.9, reasoning: "Customer asking for slots", extractedEntities: { requestedService: "haircut", requestedDate: "tomorrow" } },
      )
      assert(result.updatedFlow === "waitlist", "updatedFlow is 'waitlist'")
      const flowData = result.updatedFlowData as any
      assert(flowData?.step === "on_waitlist", `step is 'on_waitlist' (got: ${flowData?.step})`)
      assert(typeof flowData?.position === "number" && flowData.position > 0, `position > 0 (got: ${flowData?.position})`)
      assert(flowData?.serviceId === service.id, "serviceId matches the created service")

      const entry = await db.salonWaitlist.findFirst({ where: { tenantId: tenant.id, customerPhone: "+919999900701" }, orderBy: { createdAt: "desc" } })
      assert(entry !== null, "SalonWaitlist row created")
      assert(entry!.status === "waiting", "waitlist status is 'waiting'")
    }
    console.log()

    // 2. handleWaitlist NO reply passes the slot to the next person
    console.log("2. handleWaitlist NO reply passes the slot to the next person...")
    {
      const result = await handleWaitlist(
        { conversationId: "test", tenantId: tenant.id, customerPhone: "+919999900702", recentMessages: [], activeFlow: "waitlist", flowData: { step: "notified_awaiting_response", waitlistId: "test-no-id", serviceName: "Haircut" } as any, cartItems: null, lastIntent: "waitlist", businessType: "salon", businessName: tenant.name },
        { tenantId: tenant.id, conversationId: "test", customerPhone: "+919999900702", message: "no", channel: "whatsapp" },
        { intent: "waitlist", confidence: 0.9, reasoning: "Declining slot" },
      )
      assert(result.updatedFlow === null, "updatedFlow is null (waitlist ended)")
      assert((result.updatedFlowData as any)?.step === "expired", `step is 'expired' (got: ${(result.updatedFlowData as any)?.step})`)
    }
    console.log()

    // 3. handleWaitlist CANCEL removes from the waitlist
    console.log("3. handleWaitlist CANCEL removes from the waitlist...")
    {
      const entry = await db.salonWaitlist.create({
        data: { tenantId: tenant.id, customerName: "Test", customerPhone: "+919999900703", serviceId: service.id, preferredDate: new Date(), status: "waiting" },
      })
      const result = await handleWaitlist(
        { conversationId: "test", tenantId: tenant.id, customerPhone: "+919999900703", recentMessages: [], activeFlow: "waitlist", flowData: { step: "on_waitlist", waitlistId: entry.id, serviceName: "Haircut" } as any, cartItems: null, lastIntent: "waitlist", businessType: "salon", businessName: tenant.name },
        { tenantId: tenant.id, conversationId: "test", customerPhone: "+919999900703", message: "cancel", channel: "whatsapp" },
        { intent: "waitlist", confidence: 0.9, reasoning: "Cancelling" },
      )
      assert(result.updatedFlow === null, "updatedFlow is null")
      const updated = await db.salonWaitlist.findUnique({ where: { id: entry.id } })
      assert(updated!.status === "cancelled", `waitlist status is 'cancelled' (got: ${updated!.status})`)
    }
    console.log()

    // 4. notifyWaitlistPersonOfOpenSlot updates the waitlist entry + sends WhatsApp
    console.log("4. notifyWaitlistPersonOfOpenSlot updates the waitlist entry + sends WhatsApp...")
    {
      const entry = await db.salonWaitlist.create({
        data: { tenantId: tenant.id, customerName: "Test", customerPhone: "+919999900704", serviceId: service.id, preferredDate: new Date(), status: "waiting" },
      })
      const slotStart = new Date(Date.now() + 24 * 60 * 60 * 1000)
      const result = await notifyWaitlistPersonOfOpenSlot({
        tenantId: tenant.id, waitlistId: entry.id, customerPhone: "+919999900704", serviceName: "Haircut", slotStart, slotEnd: new Date(slotStart.getTime() + 30 * 60 * 1000),
      })
      assert(result.notified === true, "notified is true")
      const updated = await db.salonWaitlist.findUnique({ where: { id: entry.id } })
      assert(updated!.status === "notified", `waitlist status is 'notified' (got: ${updated!.status})`)
      assert(updated!.notifiedAt !== null, "notifiedAt is set")
      assert(updated!.notifiedSlotStart !== null, "notifiedSlotStart is set")

      // Verify AiReminderLog was created
      const log = await db.aiReminderLog.findFirst({ where: { tenantId: tenant.id, customerPhone: "+919999900704", reminderType: "waitlist_slot_open" } })
      assert(log !== null, "AiReminderLog row created for waitlist notification")
    }
    console.log()

    // 5. processTickProposals auto-executes autonomyTier=0 proposals
    console.log("5. processTickProposals auto-executes autonomyTier=0 proposals...")
    {
      const proposal = await db.aiActionProposal.create({
        data: { tenantId: tenant.id, roleId: "R1", proposalType: "reminder", title: "Send reminder", description: "Test reminder", actionData: JSON.stringify({ customerPhone: "+919999900705", message: "Test reminder" }), status: "pending", autonomyTier: 0, behaviorMode: "predictive", priority: "medium" },
      })
      const result = await processTickProposals({ tenantId: tenant.id, roleId: "R1", proposals: [proposal] })
      assert(result.executed === 1, `executed is 1 (got: ${result.executed})`)
      const updated = await db.aiActionProposal.findUnique({ where: { id: proposal.id } })
      assert(updated!.status === "executed", `proposal status is 'executed' (got: ${updated!.status})`)
    }
    console.log()

    // 6. processTickProposals notifies owner of autonomyTier=1 proposals
    console.log("6. processTickProposals notifies owner of autonomyTier=1 proposals...")
    {
      const proposal = await db.aiActionProposal.create({
        data: { tenantId: tenant.id, roleId: "R1", proposalType: "insight", title: "Churn risk insight", description: "Ramesh churn risk", actionData: JSON.stringify({ insight: "churn_risk", customer: "Ramesh" }), status: "pending", autonomyTier: 1, behaviorMode: "predictive", priority: "low" },
      })
      const result = await processTickProposals({ tenantId: tenant.id, roleId: "R1", proposals: [proposal] })
      assert(result.notified === 1, `notified is 1 (got: ${result.notified})`)
      const updated = await db.aiActionProposal.findUnique({ where: { id: proposal.id } })
      assert(updated!.status === "approved", `proposal status is 'approved' (got: ${updated!.status})`)
    }
    console.log()

    // 7. processTickProposals requests approval for autonomyTier=2 proposals
    console.log("7. processTickProposals requests approval for autonomyTier=2 proposals...")
    {
      const proposal = await db.aiActionProposal.create({
        data: { tenantId: tenant.id, roleId: "R1", proposalType: "broadcast", title: "Diwali broadcast", description: "Send to 200 customers", actionData: JSON.stringify({ customerPhones: [], message: "Test" }), status: "pending", autonomyTier: 2, behaviorMode: "predictive", priority: "high" },
      })
      const result = await processTickProposals({ tenantId: tenant.id, roleId: "R1", proposals: [proposal] })
      assert(result.approvalRequested === 1, `approvalRequested is 1 (got: ${result.approvalRequested})`)
    }
    console.log()

    // 8. handleProposalApprovalReply handles approve_proposal: button
    console.log("8. handleProposalApprovalReply handles approve_proposal: button...")
    {
      const proposal = await db.aiActionProposal.create({
        data: { tenantId: tenant.id, roleId: "R1", proposalType: "reminder", title: "Test approval", description: "Test", actionData: JSON.stringify({ customerPhone: "+919999900706", message: "Test" }), status: "pending", autonomyTier: 2, behaviorMode: "predictive", priority: "medium" },
      })
      const result = await handleProposalApprovalReply({ tenantId: tenant.id, replyId: `approve_proposal:${proposal.id}` })
      assert(result.handled === true, "handled is true")
      assert(result.action === "approved", `action is 'approved' (got: ${result.action})`)
    }
    console.log()

    // 9. handleProposalApprovalReply handles reject_proposal: button
    console.log("9. handleProposalApprovalReply handles reject_proposal: button...")
    {
      const proposal = await db.aiActionProposal.create({
        data: { tenantId: tenant.id, roleId: "R1", proposalType: "reminder", title: "Test rejection", description: "Test", actionData: JSON.stringify({ customerPhone: "+919999900709", message: "Test" }), status: "pending", autonomyTier: 2, behaviorMode: "predictive", priority: "medium" },
      })
      const result = await handleProposalApprovalReply({ tenantId: tenant.id, replyId: `reject_proposal:${proposal.id}` })
      assert(result.handled === true, "handled is true")
      assert(result.action === "rejected", `action is 'rejected' (got: ${result.action})`)
    }
    console.log()

    // 10. salon.list_upcoming_appointments Copilot tool is registered
    console.log("10. salon.list_upcoming_appointments Copilot tool is registered...")
    {
      const { listWiredHandlerRefs } = require("../src/lib/copilot/tool-handlers")
      const refs = listWiredHandlerRefs()
      assert(refs.includes("service:salon/list_upcoming_appointments"), "handler is registered")
    }
    console.log()

    // 11. salon.list_upcoming_appointments returns upcoming appointments
    console.log("11. salon.list_upcoming_appointments returns upcoming appointments...")
    {
      const appt = await db.salonAppointment.create({
        data: { tenantId: tenant.id, customerName: "Test", customerPhone: "+919999900707", serviceId: service.id, stylistId: stylist.id, scheduledAt: new Date(Date.now() + 24 * 60 * 60 * 1000), duration: 30, status: "confirmed", identifier: `APT-4-${Date.now()}`, price: 300, source: "ai_whatsapp", confirmedAt: new Date() },
      })
      const { getToolHandler } = require("../src/lib/copilot/tool-handlers")
      const handler = getToolHandler("service:salon/list_upcoming_appointments")
      assert(handler !== undefined, "handler is not undefined")
      const result = await handler(tenant.id, { hours: 48 }, { tenantId: tenant.id, userId: "test", sessionId: "test" })
      assert(result.success === true, "result.success is true")
      assert(result.data.appointments.length > 0, `appointments array is non-empty (got: ${result.data.appointments.length})`)
      assert("noShowRisk" in result.data.appointments[0], "appointments have noShowRisk field")
      await db.salonAppointment.delete({ where: { id: appt.id } })
    }
    console.log()

    // 12. booking.cancelled event bus subscription is wired
    console.log("12. booking.cancelled event bus subscription is wired...")
    {
      const { eventBus, initializeCrossRoleSubscriptions } = require("../src/lib/ai-employee-event-bus")
      initializeCrossRoleSubscriptions()
      const subscribers = eventBus.getSubscriberCount("booking.cancelled")
      assert(subscribers > 0, `subscribers > 0 (got: ${subscribers})`)
    }
    console.log()
  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id)
  }

  console.log(`\n=== R1 Phase 4 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
