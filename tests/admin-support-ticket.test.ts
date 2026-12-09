import { db } from "../src/lib/db"
import { createTicket, addMessage, assignTicket, resolveTicket, escalateTicket, slaCheck, listTickets, ticketAnalytics, getCannedResponses, createCannedResponse } from "../src/lib/admin/support-ticket-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Support Ticket Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-support-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Support", role: "support_agent" } })
  const tenant = await db.tenant.create({ data: { name: "Support Test Tenant", businessType: "coaching", planTier: "growth" } })
  const adminCtx = { adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. createTicket
    console.log("1. createTicket...")
    {
      const ticket = await createTicket({ tenantId: tenant.id, subject: "My dashboard is broken", body: "I can't see my dashboard — it shows a 500 error", source: "in_app" }, adminCtx)
      assert(!!ticket.id, "Ticket created")
      assert(ticket.category === "technical", "Auto-classified as technical")
      assert(ticket.priority === "high", "Auto-prioritized as high (broken/error)")
      assert(!!ticket.slaResponseBy, "SLA response time set")
      assert(!!ticket.slaResolveBy, "SLA resolve time set")
      assert(ticket.status === "new", "Status is new")
      const auditLogs = await db.adminAuditLog.findMany({ where: { actionType: "ticket_create", targetId: ticket.id } })
      assert(auditLogs.length >= 1, "Audit log created")
      var ticketId = ticket.id
    }
    console.log()

    // 2. addMessage (first admin message sets firstResponseAt)
    console.log("2. addMessage...")
    {
      const msg = await addMessage(ticketId, { fromAdminId: adminUser.id, body: "I'm looking into this issue" }, adminCtx)
      assert(!!msg.id, "Message created")
      assert(msg.isInternal === false, "Not internal by default")
      const ticket = await db.supportTicket.findUnique({ where: { id: ticketId } })
      assert(!!ticket?.firstResponseAt, "firstResponseAt set on first admin message")
      assert(ticket?.status === "open", "Status changed to open")
    }
    console.log()

    // 3. assignTicket
    console.log("3. assignTicket...")
    {
      await assignTicket(ticketId, adminUser.id, adminCtx)
      const ticket = await db.supportTicket.findUnique({ where: { id: ticketId } })
      assert(ticket?.assignedToId === adminUser.id, "Ticket assigned")
    }
    console.log()

    // 4. resolveTicket
    console.log("4. resolveTicket...")
    {
      await resolveTicket(ticketId, adminCtx)
      const ticket = await db.supportTicket.findUnique({ where: { id: ticketId } })
      assert(ticket?.status === "resolved", "Status is resolved")
      assert(!!ticket?.resolvedAt, "resolvedAt set")
    }
    console.log()

    // 5. escalateTicket (create a new ticket for escalation)
    console.log("5. escalateTicket...")
    {
      const escTicket = await createTicket({ tenantId: tenant.id, subject: "Need engineering help", body: "This is a bug that needs engineering", source: "in_app" }, adminCtx)
      await escalateTicket(escTicket.id, adminCtx)
      const ticket = await db.supportTicket.findUnique({ where: { id: escTicket.id } })
      assert(ticket?.status === "pending", "Status is pending after escalation")
    }
    console.log()

    // 6. slaCheck
    console.log("6. slaCheck...")
    {
      const result = await slaCheck()
      assert(!!result.breached, "slaCheck returns breached array")
    }
    console.log()

    // 7. listTickets
    console.log("7. listTickets...")
    {
      const result = await listTickets({ status: "resolved" }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 resolved ticket")
      const all = await listTickets({}, { limit: 10, offset: 0 })
      assert(all.total >= 2, "Returns ≥2 tickets total")
    }
    console.log()

    // 8. cannedResponses
    console.log("8. cannedResponses...")
    {
      const cr = await createCannedResponse({ title: "Welcome", body: "Hi {name}, welcome to MindStack AI!", category: "onboarding" }, adminCtx)
      assert(!!cr.id, "Canned response created")
      const list = await getCannedResponses({ category: "onboarding" })
      assert(list.length >= 1, "Listed by category")
    }
    console.log()

    // 9. ticketAnalytics
    console.log("9. ticketAnalytics...")
    {
      const analytics = await ticketAnalytics({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(analytics.totalTickets >= 2, "Total tickets ≥2")
      assert(typeof analytics.avgResponseTimeMin === "number", "Avg response time is number")
      assert(typeof analytics.avgResolutionTimeMin === "number", "Avg resolution time is number")
      assert(typeof analytics.csat === "number", "CSAT is number")
      assert(!!analytics.byCategory, "byCategory exists")
    }
    console.log()

  } finally {
    await db.supportTicketMessage.deleteMany({ where: { ticket: { tenantId: tenant.id } } }).catch(() => {})
    await db.supportTicket.deleteMany({ where: { tenantId: tenant.id } })
    await db.systemAlert.deleteMany({ where: { metadata: { contains: tenant.id } } }).catch(() => {})
    await db.cannedResponse.deleteMany({ where: { createdById: adminUser.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Support Ticket: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
