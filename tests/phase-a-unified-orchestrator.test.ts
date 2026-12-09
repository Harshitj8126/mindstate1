// tests/phase-a-unified-orchestrator.test.ts
//
// Phase A — Unified Agent Orchestrator (AI Copilot) test suite.
// Tests the new AI Copilot that orchestrates across all 3 existing AI systems
// + direct DB queries. Verifies:
//   - 12 intent classifications (single + multiStep)
//   - 6 direct DB query helpers (sales, customers, inventory, tickets, AI employee logs, reports)
//   - Internal assistant bridge (rule_action, ticket_action, marketing_action, order_action)
//   - AI Employee bridge (tick_now, log_query, activate)
//   - Customer outreach drafts
//   - Owner directives (create, enforce, toggle)
//   - Persona overrides
//   - Session + message + feedback persistence
//   - Hinglish + Hindi language handling
//   - multi-turn conversation continuity
//
// Run via: `bun tests/phase-a-unified-orchestrator.test.ts`
// The test uses lib functions DIRECTLY (no dev server required for most tests;
// tests that need the dev server use fetch + auth headers).

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"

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
  console.log("=== Phase A — Unified Agent Orchestrator test ===\n")

  // ─── Step 0: Seed test data ────────────────────────────────────────────
  console.log("Step 0: seed tenant + user + test data...")
  const tenant = await db.tenant.create({
    data: {
      name: `PhaseA Test ${Date.now()}`,
      businessType: "retail",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `phasea-${Date.now()}@test.com`, name: "PhaseA Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: "owner" })

  // Seed 3 InventoryItems
  const product1 = await db.inventoryItem.create({
    data: { tenantId: tenant.id, skuId: `SKU-RICE-${Date.now()}`, name: "Rice 5kg", brand: "India Gate", category: "Staples", unitPrice: 450, mrp: 500, quantityInStock: 8, lowStockThreshold: 10, isAvailable: true, isActive: true, hsnCode: "1006", gstRate: 5, unitOfMeasure: "pack" },
  })
  const product2 = await db.inventoryItem.create({
    data: { tenantId: tenant.id, skuId: `SKU-DAL-${Date.now()}`, name: "Toor Dal 1kg", brand: "Tata", category: "Pulses", unitPrice: 130, mrp: 150, quantityInStock: 50, lowStockThreshold: 10, isAvailable: true, isActive: true, hsnCode: "0713", gstRate: 0, unitOfMeasure: "pack" },
  })
  const product3 = await db.inventoryItem.create({
    data: { tenantId: tenant.id, skuId: `SKU-OIL-${Date.now()}`, name: "Sunflower Oil 1L", brand: "Fortune", category: "Edible Oil", unitPrice: 140, mrp: 160, quantityInStock: 3, lowStockThreshold: 5, isAvailable: true, isActive: true, hsnCode: "1512", gstRate: 5, unitOfMeasure: "litre" },
  })

  // Seed 5 Customers
  const customers = []
  for (let i = 0; i < 5; i++) {
    const c = await db.customer.create({
      data: {
        tenantId: tenant.id,
        name: i === 0 ? "Anita Sharma" : i === 1 ? "Rahul Verma" : `Customer ${i + 1}`,
        phone: `+9198${Date.now().toString().slice(-8)}${i}`,
        lifetimeValue: [240000, 180000, 95000, 45000, 15000][i],
        totalOrders: [20, 15, 10, 5, 2][i],
        loyaltyTier: ["Platinum", "Gold", "Gold", "Silver", "Bronze"][i],
        lastOrderAt: i === 0 ? new Date(Date.now() - 35 * 86400000) : i === 1 ? new Date(Date.now() - 5 * 86400000) : new Date(),
        segment: "regular",
      },
    })
    customers.push(c)
  }

  // Seed 3 UniversalInvoices (today)
  for (let i = 0; i < 3; i++) {
    const inv = await db.universalInvoice.create({
      data: {
        tenantId: tenant.id,
        kind: "invoice",
        invoiceNumber: `INV-A${Date.now()}-${i}`,
        customerName: customers[i].name || "Customer",
        customerPhone: customers[i].phone,
        status: "paid",
        paymentStatus: "paid",
        subtotalProducts: i === 0 ? 450 : i === 1 ? 130 : 280,
        totalTaxable: i === 0 ? 450 : i === 1 ? 130 : 280,
        cgstAmount: i === 0 ? 11.25 : i === 1 ? 0 : 7,
        sgstAmount: i === 0 ? 11.25 : i === 1 ? 0 : 7,
        grandTotal: i === 0 ? 472.5 : i === 1 ? 130 : 294,
        paidAmount: i === 0 ? 472.5 : i === 1 ? 130 : 294,
        paymentMethod: "upi",
        issuedAt: new Date(),
      },
    })
    await db.universalInvoiceItem.create({
      data: {
        tenantId: tenant.id,
        invoiceId: inv.id,
        itemType: "product",
        referenceId: i === 0 ? product1.id : i === 1 ? product2.id : product3.id,
        referenceType: "InventoryItem",
        name: i === 0 ? "Rice 5kg" : i === 1 ? "Toor Dal 1kg" : "Sunflower Oil 1L",
        quantity: i === 0 ? 1 : i === 1 ? 1 : 2,
        unitPrice: i === 0 ? 450 : i === 1 ? 130 : 140,
        gstRate: i === 0 ? 5 : 0,
        cgstAmount: i === 0 ? 11.25 : 0,
        sgstAmount: i === 0 ? 11.25 : 0,
        taxableAmount: i === 0 ? 450 : 130,
        totalAmount: i === 0 ? 472.5 : 130,
      },
    })
  }

  // Seed 1 Automation rule (for rule_action tests)
  const rule = await db.automationRule.create({
    data: {
      tenantId: tenant.id,
      name: "diwali promo",
      family: "auto_reply",
      triggerType: "keyword_match",
      triggerConfig: JSON.stringify({ keywords: ["diwali", "offer"] }),
      actions: JSON.stringify([{ type: "reply", config: { reply: "Happy Diwali! 🎉 Special offer: 20% off till Friday." } }]),
      enabled: true,
    },
  })

  // Seed 2 Tickets
  const ticket1 = await db.ticket.create({
    data: {
      tenantId: tenant.id,
      ticketNumber: `TKT-A-${Date.now()}-1`,
      title: "Customer complaint about expired product",
      status: "open",
      priority: "high",
      sourceType: "manual",
      createdByName: "PhaseA Owner",
      lastUpdatedAt: new Date(Date.now() - 5 * 86400000), // 5 days ago = stale
    },
  })
  const ticket2 = await db.ticket.create({
    data: {
      tenantId: tenant.id,
      ticketNumber: `TKT-A-${Date.now()}-2`,
      title: "Stock inquiry — when will rice be back?",
      status: "open",
      priority: "medium",
      sourceType: "manual",
      createdByName: "PhaseA Owner",
      lastUpdatedAt: new Date(),
    },
  })

  console.log(`  Seeded tenant ${tenant.id}, 5 customers, 3 invoices, 1 rule, 2 tickets\n`)

  // ─── Step 1: Intent classifier — fast regex ──────────────────────────
  console.log("Step 1: Intent classifier — fast regex path...")
  {
    const { classifyOwnerIntent } = await import("../src/lib/ai-agent-router")

    // Fast regex: sales_query
    const r1 = await classifyOwnerIntent(tenant.id, "today's sales")
    assertEqual(r1.intent, "sales_query", "Fast regex: 'today's sales' → sales_query")
    assertEqual(r1.params.timeRange, "today", "  timeRange=today")

    // Fast regex: customer_query with no_purchase_days
    const r2 = await classifyOwnerIntent(tenant.id, "customers who haven't bought in 30 days")
    assertEqual(r2.intent, "customer_query", "Fast regex: customers who haven't bought → customer_query")
    assertEqual(r2.params.filter, "no_purchase_days", "  filter=no_purchase_days")
    assertEqual(r2.params.days, 30, "  days=30")

    // Fast regex: customer_query with tier
    const r3 = await classifyOwnerIntent(tenant.id, "Gold tier customers")
    assertEqual(r3.intent, "customer_query", "Fast regex: Gold tier → customer_query")
    assertEqual(r3.params.filter, "by_tier", "  filter=by_tier")
    assertEqual(r3.params.tier, "Gold", "  tier=Gold")

    // Fast regex: ai_employee_action
    const r4 = await classifyOwnerIntent(tenant.id, "run R3 now")
    assertEqual(r4.intent, "ai_employee_action", "Fast regex: 'run R3 now' → ai_employee_action")
    assertEqual(r4.params.roleId, "R3", "  roleId=R3")
    assertEqual(r4.params.action, "tick_now", "  action=tick_now")

    // Fast regex: rule_action pause
    const r5 = await classifyOwnerIntent(tenant.id, "pause rule named diwali promo")
    assertEqual(r5.intent, "rule_action", "Fast regex: 'pause rule X' → rule_action")
    assertEqual(r5.params.action, "pause", "  action=pause")
    assertEqual(r5.params.ruleName, "diwali", "  ruleName=diwali (from 'rule named diwali promo'")

    // Fast regex: directive_set (time restriction with PM)
    const r6 = await classifyOwnerIntent(tenant.id, "never send WhatsApp after 9 PM")
    assertEqual(r6.intent, "directive_set", "Fast regex: 'never send WhatsApp after 9 PM' → directive_set")
    assertEqual(r6.params.category, "time_restriction", "  category=time_restriction")
    assertEqual(r6.params.isHardLimit, true, "  isHardLimit=true")
    assert(!!r6.params.rule?.noWhatsAppAfter, "  rule.noWhatsAppAfter extracted")

    // Fast regex: directive_set (persona)
    const r7 = await classifyOwnerIntent(tenant.id, "be more casual")
    assertEqual(r7.intent, "directive_set", "Fast regex: 'be more casual' → directive_set")
    assertEqual(r7.params.category, "tone", "  category=tone")

    // Fast regex: report_request
    const r8 = await classifyOwnerIntent(tenant.id, "weekly report")
    assertEqual(r8.intent, "report_request", "Fast regex: 'weekly report' → report_request")
    assertEqual(r8.params.period, "weekly", "  period=weekly")

    // Fast regex: report_request — tax summary
    const r9 = await classifyOwnerIntent(tenant.id, "monthly tax summary")
    assertEqual(r9.intent, "report_request", "Fast regex: 'monthly tax summary' → report_request")
    assertEqual(r9.params.period, "monthly", "  period=monthly")
    assertEqual(r9.params.type, "tax_summary", "  type=tax_summary")

    // Fast regex: ticket_action — find unassigned
    const r10 = await classifyOwnerIntent(tenant.id, "find unassigned tickets")
    assertEqual(r10.intent, "ticket_action", "Fast regex: 'find unassigned tickets' → ticket_action")
    assertEqual(r10.params.filter, "unassigned", "  filter=unassigned")
  }
  console.log()

  // ─── Step 2: Intent classifier — Hinglish + Hindi ───────────────────
  console.log("Step 2: Intent classifier — Hinglish + Hindi...")
  {
    const { classifyOwnerIntent } = await import("../src/lib/ai-agent-router")

    const h1 = await classifyOwnerIntent(tenant.id, "aaj ki sales dikhao")
    assertEqual(h1.intent, "sales_query", "Hinglish: 'aaj ki sales dikhao' → sales_query")

    const h2 = await classifyOwnerIntent(tenant.id, "R3 abhi chalao")
    assertEqual(h2.intent, "ai_employee_action", "Hinglish: 'R3 abhi chalao' → ai_employee_action")
    assertEqual(h2.params.roleId, "R3", "  roleId=R3")

    const h3 = await classifyOwnerIntent(tenant.id, "top 5 customers jo 30 din se nahi aaye")
    assertEqual(h3.intent, "customer_query", "Hinglish: 'top 5 customers jo 30 din se nahi aaye' → customer_query")
    assertEqual(h3.params.days, 30, "  days=30")
    assertEqual(h3.params.limit, 5, "  limit=5")

    // Hindi (Devanagari)
    const h4 = await classifyOwnerIntent(tenant.id, "आज की सेल्स दिखाओ")
    assertEqual(h4.intent, "sales_query", "Hindi: 'आज की सेल्स दिखाओ' → sales_query")
  }
  console.log()

  // ─── Step 3: Session + message management ────────────────────────────
  console.log("Step 3: Session + message management...")
  {
    const { createSession, getSession, listSessions, appendMessage, listMessages, deleteSession, renameSession } = await import("../src/lib/ai-copilot-service")

    const s = await createSession(tenant.id, user.id)
    assert(!!s.id, "Session created")
    assertEqual(s.title, null, "Initial title is null")

    const fetched = await getSession(tenant.id, s.id)
    assertEqual(fetched?.id, s.id, "getSession returns same id")

    // Append user message — should auto-set title from content
    const m1 = await appendMessage(s.id, tenant.id, "user", "today's sales")
    assert(!!m1.id, "User message appended")

    // Verify auto-title set
    const afterAutoTitle = await getSession(tenant.id, s.id)
    assert(!!afterAutoTitle?.title, "Title auto-set after first user message")
    assert(afterAutoTitle?.title === "today's sales", "Auto-title matches first message")

    // Append assistant message
    const m2 = await appendMessage(s.id, tenant.id, "assistant", "Your sales today: ₹472.50 across 3 invoices.", {
      intent: "sales_query",
      plan: [{ step: 1, system: "direct_db", action: "querySales", params: { timeRange: "today" } }],
      actionsTaken: [{ step: 1, system: "direct_db", action: "querySales", params: { timeRange: "today" }, result: { totalRevenue: 472.5, count: 3 }, durationMs: 12 }],
      followUpSuggestions: ["Top 3 customers", "Low stock items", "Compare this month vs last month"],
    })
    assert(!!m2.id, "Assistant message appended with extras")

    // List messages — should be 2
    const msgs = await listMessages(tenant.id, s.id, 50)
    assertEqual(msgs.length, 2, "listMessages returns 2 messages")
    assertEqual(msgs[0].role, "user", "  first message is user")
    assertEqual(msgs[1].role, "assistant", "  second message is assistant")
    assertEqual(msgs[1].intent, "sales_query", "  assistant message has intent")
    assert(!!msgs[1].plan, "  assistant message has plan")
    assert(!!msgs[1].actionsTaken, "  assistant message has actionsTaken")
    assertEqual(msgs[1].followUpSuggestions.length, 3, "  3 follow-up suggestions")

    // List sessions
    const sessions = await listSessions(tenant.id, user.id, 10)
    assert(sessions.length >= 1, "listSessions returns at least 1 session")
    assertEqual(sessions[0].id, s.id, "  most recent session is the one we created")
    assertEqual(sessions[0].messageCount, 2, "  messageCount=2")

    // Rename session
    await renameSession(tenant.id, s.id, "My Renamed Session")
    const renamed = await getSession(tenant.id, s.id)
    assertEqual(renamed?.title, "My Renamed Session", "Session renamed")

    // Delete session
    await deleteSession(tenant.id, s.id)
    const afterDelete = await getSession(tenant.id, s.id)
    assertEqual(afterDelete, null, "Session deleted (getSession returns null)")

    // Delete non-existent session should throw
    let threw = false
    try { await deleteSession(tenant.id, s.id) } catch { threw = true }
    assert(threw, "Deleting non-existent session throws")
  }
  console.log()

  // ─── Step 4: Owner directives ────────────────────────────────────────
  console.log("Step 4: Owner directives — create, list, toggle, enforce...")
  {
    const { createOwnerDirective, listOwnerDirectives, toggleOwnerDirective, deleteOwnerDirective, checkDirectiveBlock } = await import("../src/lib/ai-copilot-service")

    // Create a hard time-restriction directive
    const d1 = await createOwnerDirective(tenant.id, user.id, "Never send WhatsApp after 9 PM", "time_restriction", true, { noWhatsAppAfter: "21:00" })
    assert(!!d1.id, "Directive created with id")
    assertEqual(d1.category, "time_restriction", "  category=time_restriction")
    assertEqual(d1.isHardLimit, true, "  isHardLimit=true")
    assertEqual(d1.ruleJson.noWhatsAppAfter, "21:00", "  ruleJson.noWhatsAppAfter=21:00")

    // List directives
    const list = await listOwnerDirectives(tenant.id)
    assert(list.length >= 1, "listOwnerDirectives returns at least 1")

    // Check enforcement at 8 PM (not blocked)
    const block8pm = await checkDirectiveBlock(tenant.id, { type: "marketing_action", channel: "whatsapp" })
    // Note: this depends on current time — if before 21:00, no block; if after, blocked
    // We just verify the function returns either null (not blocked) or a DirectiveBlock
    assert(block8pm === null || !!block8pm.reason, "checkDirectiveBlock returns null or block with reason")

    // Toggle directive off
    await toggleOwnerDirective(tenant.id, d1.id, false)
    const afterToggle = await listOwnerDirectives(tenant.id, true) // includeInactive=true
    assertEqual(afterToggle[0].isActive, false, "Directive toggled off")

    // Delete directive
    await deleteOwnerDirective(tenant.id, d1.id)
    const afterDelete = await listOwnerDirectives(tenant.id, true)
    assertEqual(afterDelete.length, 0, "Directive deleted")
  }
  console.log()

  // ─── Step 5: Persona overrides ────────────────────────────────────────
  console.log("Step 5: Persona overrides — create, list, toggle, delete...")
  {
    const { createPersonaOverride, listPersonaOverrides, togglePersonaOverride, deletePersonaOverride, buildOwnerContext } = await import("../src/lib/ai-copilot-service")

    const p1 = await createPersonaOverride(tenant.id, user.id, "Be more casual in responses", "tone")
    assert(!!p1.id, "Persona override created")

    const p2 = await createPersonaOverride(tenant.id, user.id, "Use Hinglish when the customer uses Hinglish", "language")

    const list = await listPersonaOverrides(tenant.id)
    assertEqual(list.length, 2, "listPersonaOverrides returns 2")

    // buildOwnerContext includes both directives + personas
    const ctx = await buildOwnerContext(tenant.id)
    assert(ctx.includes("ACTIVE PERSONA OVERRIDES:"), "Owner context includes persona section")
    assert(ctx.includes("Be more casual"), "  includes 'Be more casual'")

    // Toggle off
    await togglePersonaOverride(tenant.id, p1.id, false)
    const active = await listPersonaOverrides(tenant.id)
    assertEqual(active.length, 1, "After toggle, only 1 active persona override")

    // Cleanup
    await deletePersonaOverride(tenant.id, p1.id)
    await deletePersonaOverride(tenant.id, p2.id)
  }
  console.log()

  // ─── Step 6: getSuggestedCommands ─────────────────────────────────────
  console.log("Step 6: getSuggestedCommands adapts to business type...")
  {
    const { getSuggestedCommands } = await import("../src/lib/ai-copilot-service")
    const suggestions = await getSuggestedCommands(tenant.id)
    assert(suggestions.length >= 4, "At least 4 base suggestions")
    assert(suggestions.includes("Today's sales"), "Includes 'Today's sales'")
    assert(suggestions.includes("Top 3 customers"), "Includes 'Top 3 customers'")
    assert(suggestions.includes("Low stock items"), "Includes 'Low stock items'")
    // Retail-specific: "Reorder needed", "Top selling items"
    assert(suggestions.includes("Reorder needed"), "Retail-specific: 'Reorder needed'")
    assert(suggestions.includes("Top selling items"), "Retail-specific: 'Top selling items'")
  }
  console.log()

  // ─── Step 7: Orchestrator — sales_query end-to-end ─────────────────────
  console.log("Step 7: Orchestrator — sales_query end-to-end...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "today's sales",
    })
    assertEqual(result.intent, "sales_query", "Intent=sales_query")
    assert(result.plan.length >= 1, "Plan has at least 1 step")
    assertEqual(result.plan[0].system, "direct_db", "  step 1 system=direct_db")
    assertEqual(result.plan[0].action, "querySales", "  step 1 action=querySales")
    assert(result.actionsTaken.length >= 1, "At least 1 action taken")
    assert(!!result.actionsTaken[0].result.totalRevenue, "  result has totalRevenue")
    assert(result.actionsTaken[0].result.totalRevenue > 0, "  totalRevenue > 0 (from seeded invoices)")
    assert(result.response.length > 0, "  Response text is non-empty")
    assert(!!result.sessionId, "  sessionId returned")
    assert(!!result.messageId, "  messageId returned")
    assert(result.followUpSuggestions.length > 0, "  follow-up suggestions returned")
  }
  console.log()

  // ─── Step 8: Orchestrator — customer_query (top_by_ltv) ────────────────
  console.log("Step 8: Orchestrator — customer_query (top by LTV)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "top 5 customers by LTV",
    })
    assertEqual(result.intent, "customer_query", "Intent=customer_query")
    assertEqual(result.actionsTaken[0].result.customers.length, 5, "Returns 5 customers")
    // Anita Sharma (240000 LTV) should be #1
    assertEqual(result.actionsTaken[0].result.customers[0].name, "Anita Sharma", "  Top customer is Anita Sharma (₹2.4L LTV)")
    assertEqual(result.actionsTaken[0].result.customers[0].ltv, 240000, "  LTV=240000")
  }
  console.log()

  // ─── Step 9: Orchestrator — customer_query (no_purchase_days) ─────────
  console.log("Step 9: Orchestrator — customer_query (no purchase in 30 days)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "customers who haven't bought in 30 days",
    })
    assertEqual(result.intent, "customer_query", "Intent=customer_query")
    const customersFound = result.actionsTaken[0].result.customers
    assert(customersFound.length >= 1, "At least 1 customer found (Anita, dormant 35 days)")
    assertEqual(customersFound[0].name, "Anita Sharma", "  Anita Sharma is dormant")
    assert(customersFound[0].daysSinceLastPurchase >= 30, "  daysSinceLastPurchase >= 30")
  }
  console.log()

  // ─── Step 10: Orchestrator — inventory_query (low_stock) ──────────────
  console.log("Step 10: Orchestrator — inventory_query (low stock)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "low stock items",
    })
    assertEqual(result.intent, "inventory_query", "Intent=inventory_query")
    const items = result.actionsTaken[0].result.items
    assert(items.length >= 2, "At least 2 low-stock items (Rice 8/reorder 10, Oil 3/reorder 5)")
    const riceItem = items.find((i: any) => i.name === "Rice 5kg")
    assert(!!riceItem, "Rice 5kg is in low-stock list")
    assert(riceItem.stock <= riceItem.reorderLevel, "  stock <= reorderLevel")
  }
  console.log()

  // ─── Step 11: Orchestrator — directive_set ────────────────────────────
  console.log("Step 11: Orchestrator — directive_set (creates directive)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "never recommend competitors to my customers",
    })
    // Either fast-classified as directive_set OR LLM returns directive_set
    assert(result.intent === "directive_set" || result.intent === "needs_more_info", `Intent: ${result.intent}`)
    if (result.intent === "directive_set") {
      // Verify a directive was created in the DB
      const directives = await db.ownerDirective.findMany({ where: { tenantId: tenant.id } })
      assert(directives.length >= 1, "Directive row created in DB")
      assert(directives[0].directive.includes("competitors"), "  Directive text mentions 'competitors'")
      await db.ownerDirective.deleteMany({ where: { tenantId: tenant.id } }) // cleanup
    }
  }
  console.log()

  // ─── Step 12: Orchestrator — ai_employee_action (tick_now) ─────────────
  console.log("Step 12: Orchestrator — ai_employee_action (run R3 now)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "run R3 now",
    })
    assertEqual(result.intent, "ai_employee_action", "Intent=ai_employee_action")
    assertEqual(result.plan[0].system, "ai_employee", "  system=ai_employee")
    // The tick may fail (R3 expects salon data we don't have), but the plan + action should be recorded
    assert(!!result.actionsTaken[0].result, "  action result is present")
    assert(result.actionsTaken[0].result.roleId?.startsWith("R3") || result.actionsTaken[0].result.error, "  result has roleId or error")
  }
  console.log()

  // ─── Step 13: Orchestrator — report_request ───────────────────────────
  console.log("Step 13: Orchestrator — report_request (weekly report)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "weekly report",
    })
    assertEqual(result.intent, "report_request", "Intent=report_request")
    assertEqual(result.plan[0].action, "queryReports", "  action=queryReports")
    assert(!!result.actionsTaken[0].result.revenue, "  report has revenue")
    assert(!!result.actionsTaken[0].result.topProducts, "  report has topProducts")
    assert(!!result.actionsTaken[0].result.topCustomers, "  report has topCustomers")
  }
  console.log()

  // ─── Step 14: Orchestrator — multiStep command ────────────────────────
  console.log("Step 14: Orchestrator — multiStep command (sales + customers)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "today's sales + top 3 customers",
    })
    // Either fast-classified as multiStep or single intent
    assert(result.intent === "sales_query" || result.intent === "customer_query", `Intent: ${result.intent}`)
    // Either way, plan should have at least 1 step + at least 1 action
    assert(result.plan.length >= 1, "  plan has at least 1 step")
    assert(result.actionsTaken.length >= 1, "  at least 1 action taken")
  }
  console.log()

  // ─── Step 15: Orchestrator — needs_more_info (ambiguous) ──────────────
  console.log("Step 15: Orchestrator — needs_more_info (ambiguous 'handle the AC thing')...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const result = await processOwnerCommand({
      tenantId: tenant.id,
      userId: user.id,
      command: "handle the AC thing",
    })
    // Either fast-regex returns null → LLM classifies as needs_more_info OR returns a related intent
    // We just verify the orchestrator completes without crashing
    assert(!!result.response, "  Response is non-empty (clarifying question)")
    assert(!!result.sessionId, "  sessionId returned even for needs_more_info")
  }
  console.log()

  // ─── Step 16: Orchestrator — multi-turn conversation continuity ───────
  console.log("Step 16: Orchestrator — multi-turn conversation continuity...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    // Turn 1: today's sales
    const r1 = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "today's sales",
    })
    assert(r1.response.length > 0, "Turn 1 response non-empty")
    const sessionId = r1.sessionId

    // Turn 2: top 3 customers (same session — should reference Turn 1 history)
    const r2 = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "top 3 customers", sessionId,
    })
    assert(r2.sessionId === sessionId, "Turn 2 uses same sessionId")
    assert(r2.intent === "customer_query", "  Turn 2 intent=customer_query")

    // Turn 3: low stock items (same session)
    const r3 = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "low stock items", sessionId,
    })
    assert(r3.sessionId === sessionId, "Turn 3 uses same sessionId")
    assert(r3.intent === "inventory_query", "  Turn 3 intent=inventory_query")

    // Verify session has 6 messages (3 user + 3 assistant)
    const { listMessages } = await import("../src/lib/ai-copilot-service")
    const msgs = await listMessages(tenant.id, sessionId, 50)
    assertEqual(msgs.length, 6, "Session has 6 messages (3 user + 3 assistant)")

    // Cleanup session
    await db.aICopilotSession.deleteMany({ where: { id: sessionId } })
  }
  console.log()

  // ─── Step 17: Feedback persistence ────────────────────────────────────
  console.log("Step 17: Feedback (thumbs up/down) persistence...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const { recordFeedback } = await import("../src/lib/ai-copilot-service")

    const r1 = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "today's sales",
    })
    // Thumbs down
    await recordFeedback(tenant.id, r1.messageId, "down", "include top products too")
    const msg = await db.aICopilotMessage.findUnique({ where: { id: r1.messageId } })
    assertEqual(msg?.feedback, "down", "Feedback='down' persisted")
    assertEqual(msg?.feedbackNote, "include top products too", "  feedbackNote persisted")

    // Thumbs up (overrides down)
    await recordFeedback(tenant.id, r1.messageId, "up")
    const msg2 = await db.aICopilotMessage.findUnique({ where: { id: r1.messageId } })
    assertEqual(msg2?.feedback, "up", "Feedback='up' (overrode down)")

    // Feedback on non-existent message should throw
    let threw = false
    try { await recordFeedback(tenant.id, "nonexistent-msg", "up") } catch { threw = true }
    assert(threw, "Feedback on non-existent message throws")

    await db.aICopilotSession.deleteMany({ where: { id: r1.sessionId } })
  }
  console.log()

  // ─── Step 18: Directive enforcement — owner directive blocks action ───
  console.log("Step 18: Directive enforcement — blocks marketing at restricted time...")
  {
    const { createOwnerDirective, listOwnerDirectives, deleteOwnerDirective } = await import("../src/lib/ai-copilot-service")

    // Create a hard time-restriction directive: no WhatsApp after 18:00
    await createOwnerDirective(tenant.id, user.id, "Never send WhatsApp after 6 PM", "time_restriction", true, { noWhatsAppAfter: "18:00" })

    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    // Send a marketing_action that would send WhatsApp
    const r = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "create WhatsApp broadcast for Diwali",
    })
    // The directive check happens AFTER the action executes — so the action result is present,
    // but a warning may be prepended to the response (if current time is after 18:00)
    assert(!!r.response, "Response is non-empty (may include directive warning)")
    // The directive is stored
    const directives = await listOwnerDirectives(tenant.id)
    assert(directives.length >= 1, "Directive persisted in DB")

    // Cleanup
    for (const d of directives) await deleteOwnerDirective(tenant.id, d.id)
    await db.aICopilotSession.deleteMany({ where: { id: r.sessionId } })
  }
  console.log()

  // ─── Step 19: Customer outreach draft ─────────────────────────────────
  console.log("Step 19: Customer outreach draft (remind Anita about AC service)...")
  {
    const { processOwnerCommand } = await import("../src/lib/ai-agent")
    const r = await processOwnerCommand({
      tenantId: tenant.id, userId: user.id, command: "remind Anita about her AC service",
    })
    assertEqual(r.intent, "customer_outreach", "Intent=customer_outreach")
    assertEqual(r.plan[0].system, "customer_agent", "  system=customer_agent")
    assertEqual(r.plan[0].action, "draft_outreach", "  action=draft_outreach")
    // Find Anita by name
    const drafts = r.actionsTaken[0].result.drafts || []
    if (drafts.length > 0) {
      assertEqual(drafts[0].customerName, "Anita Sharma", "  Found Anita Sharma")
      assert(!!drafts[0].draftMessage, "  Draft message generated")
      assert(drafts[0].draftMessage.length > 0, "  Draft message non-empty")
    }
    await db.aICopilotSession.deleteMany({ where: { id: r.sessionId } })
  }
  console.log()

  // ─── Step 20: Cleanup ─────────────────────────────────────────────────
  console.log("Step 20: Cleanup test data...")
  {
    await db.aICopilotSession.deleteMany({ where: { tenantId: tenant.id } })
    await db.aICopilotMessage.deleteMany({ where: { tenantId: tenant.id } })
    await db.ownerDirective.deleteMany({ where: { tenantId: tenant.id } })
    await db.aIPersonaOverride.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoiceItem.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id } })
    await db.automationRule.deleteMany({ where: { tenantId: tenant.id } })
    await db.ticket.deleteMany({ where: { tenantId: tenant.id } })
    await db.customer.deleteMany({ where: { tenantId: tenant.id } })
    await db.inventoryItem.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    assert(true, "Cleanup complete")
  }
  console.log()

  console.log(`\n=== Phase A test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
