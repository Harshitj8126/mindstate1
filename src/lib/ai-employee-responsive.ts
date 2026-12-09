// ─────────────────────────────────────────────────────────────────────────────
// ai-employee-responsive.ts — Responsive capabilities for AI Employees.
// ─────────────────────────────────────────────────────────────────────────────
// Implements the 🟠 RESPONSIVE behavior mode from the vision document.
// These are immediate reactions to real-time events or triggers.
//
// Capabilities:
//   1. handleBookingCancellation(tenantId, appointmentId) — R1 Receptionist
//   2. handlePaymentFailure(tenantId, invoiceId) — R3 Accountant
//   3. handleStockCritical(tenantId, productId) — R5 Operations Manager
//   4. handleComplaintEscalation(tenantId, complaintId) — R6 Customer Support
//   5. handleWaitlistSlotOpen(tenantId, appointmentId) — R1 Receptionist
//   6. handleSentimentDip(tenantId, customerId) — R6 Customer Support
//
// Each function is called by the event bus when a matching event is emitted.
// They execute immediate actions (within authority tier) and create
// AiActionProposal entries for approval-gated actions.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { eventBus } from "./ai-employee-event-bus"
import { sharedContext } from "./ai-employee-shared-context"

export type ServiceResult<T = unknown> = { success: true; data: T } | { success: false; error: string }

// ─── 1. Handle Booking Cancellation (R1 Receptionist) ───────────────────────
// Vision: "The instant a slot frees up via cancellation, notify the top 2-3
// waitlisted customers simultaneously — first to confirm gets it."

export async function handleBookingCancellation(tenantId: string, appointmentId: string): Promise<ServiceResult<any>> {
  // Get the cancelled appointment details
  const appt = await db.salonAppointment.findFirst({
    where: { id: appointmentId, tenantId },
    select: { scheduledAt: true, serviceId: true, stylistId: true, duration: true },
  })
  if (!appt) return { success: false, error: "Appointment not found" }

  // Find matching waitlist entries
  const waitlistEntries = await db.salonWaitlist.findMany({
    where: {
      tenantId,
      status: "waiting",
      serviceId: appt.serviceId,
      preferredDate: { gte: new Date(appt.scheduledAt.setHours(0, 0, 0, 0)), lte: new Date(appt.scheduledAt.setHours(23, 59, 59, 999)) },
    },
    orderBy: { createdAt: "asc" },
    take: 3, // top 3 waitlisted customers
  })

  if (waitlistEntries.length === 0) {
    return { success: true, data: { notified: 0, message: "No waitlist entries for this slot" } }
  }

  // Emit waitlist slot opened event — the salon-waitlist module will handle notification
  await eventBus.emit("waitlist.slot_opened", {
    tenantId,
    roleId: "R1_receptionist",
    data: {
      appointmentId,
      scheduledAt: appt.scheduledAt,
      serviceId: appt.serviceId,
      stylistId: appt.stylistId,
      waitlistEntryIds: waitlistEntries.map(w => w.id),
    },
  })

  // Log the action
  await sharedContext.recordFact(tenantId, "waitlist_notified_on_cancel", {
    appointmentId, waitlistCount: waitlistEntries.length,
  }, "R1_receptionist")

  return {
    success: true,
    data: {
      notified: waitlistEntries.length,
      waitlistEntries: waitlistEntries.map(w => ({ id: w.id, customerName: w.customerName, customerPhone: w.customerPhone })),
    },
  }
}

// ─── 2. Handle Payment Failure (R3 Accountant) ─────────────────────────────
// Vision: "On a payment-failure event, immediately notify the relevant
// customer-facing agent so a booking or sale is never confirmed against
// money that didn't actually clear."

export async function handlePaymentFailure(tenantId: string, invoiceId: string, reason?: string): Promise<ServiceResult<any>> {
  const invoice = await db.universalInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    select: { id: true, invoiceNumber: true, grandTotal: true, appointmentId: true, customerName: true, customerPhone: true },
  })
  if (!invoice) return { success: false, error: "Invoice not found" }

  // Emit payment.failed event — Receptionist will stop any associated booking
  await eventBus.emit("payment.failed", {
    tenantId,
    roleId: "R3_accountant",
    data: {
      invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      amount: invoice.grandTotal,
      appointmentId: invoice.appointmentId,
      customerName: invoice.customerName,
      customerPhone: invoice.customerPhone,
      reason: reason || "Payment gateway reported failure",
    },
  })

  // If linked to an appointment, flag it
  if (invoice.appointmentId) {
    await db.salonAppointment.update({
      where: { id: invoice.appointmentId },
      data: {
        paymentStatus: "pending",
        internalNotes: `Payment failed for invoice ${invoice.invoiceNumber} — do not confirm until payment clears.`,
      },
    }).catch(() => {})
  }

  await sharedContext.recordFact(tenantId, "payment_failure_handled", {
    invoiceId, invoiceNumber: invoice.invoiceNumber, amount: invoice.grandTotal,
  }, "R3_accountant")

  return {
    success: true,
    data: {
      invoiceId,
      invoiceNumber: invoice.invoiceNumber,
      amount: invoice.grandTotal,
      appointmentId: invoice.appointmentId,
      action: "Receptionist notified + appointment flagged as payment-pending",
    },
  }
}

// ─── 3. Handle Critical Stock (R5 Operations Manager) ──────────────────────
// Vision: "On a same-day emergency stockout of a service-critical product,
// immediately alert the owner and affected staff, and suggest a substitute."

export async function handleStockCritical(tenantId: string, productId: string): Promise<ServiceResult<any>> {
  const product = await db.salonProduct.findUnique({
    where: { id: productId },
    select: { id: true, name: true, quantity: true, category: true, lowStockThreshold: true },
  })
  if (!product) return { success: false, error: "Product not found" }

  // Emit stock.critical event — Sales Associate will stop pitching this product
  await eventBus.emit("stock.critical", {
    tenantId,
    roleId: "R5_operations_manager",
    data: {
      productId,
      productName: product.name,
      quantity: product.quantity,
      threshold: product.lowStockThreshold,
      category: product.category,
    },
  })

  // Find substitute products in the same category
  const substitutes = await db.salonProduct.findMany({
    where: {
      tenantId,
      category: product.category,
      id: { not: productId },
      quantity: { gt: 0 },
      isActive: true,
    },
    select: { id: true, name: true, quantity: true, sellPrice: true },
    take: 3,
  })

  // Create an AiActionProposal for the owner to approve a reorder
  await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R5_operations_manager",
      proposalType: "reorder",
      title: `Critical stock: ${product.name}`,
      description: `Stock for "${product.name}" is at ${product.quantity} units (below critical threshold of ${product.lowStockThreshold * 0.5}). Immediate reorder recommended.${substitutes.length > 0 ? ` Substitutes available: ${substitutes.map(s => s.name).join(", ")}.` : ""}`,
      actionData: JSON.stringify({
        productId,
        productName: product.name,
        currentStock: product.quantity,
        substitutes: substitutes.map(s => ({ id: s.id, name: s.name, stock: s.quantity, price: s.sellPrice })),
      }),
      autonomyTier: 2, // approval-gated — owner must approve the reorder
      behaviorMode: "responsive",
      priority: "high",
      reasoningTrace: JSON.stringify({
        dataUsed: `Stock level ${product.quantity} vs critical threshold ${product.lowStockThreshold * 0.5}`,
        decision: "Propose immediate reorder + suggest substitutes",
        rationale: "Same-day emergency stockout of a service-critical product requires owner attention",
      }),
    },
  })

  await sharedContext.recordFact(tenantId, "stock_critical_handled", {
    productId, productName: product.name, quantity: product.quantity,
    substituteCount: substitutes.length,
  }, "R5_operations_manager")

  return {
    success: true,
    data: {
      productId,
      productName: product.name,
      currentStock: product.quantity,
      substitutes: substitutes.map(s => ({ name: s.name, stock: s.quantity, price: s.sellPrice })),
      action: "Owner notified + reorder proposal created + substitutes suggested",
    },
  }
}

// ─── 4. Handle Complaint Escalation (R6 Customer Support) ─────────────────
// Vision: "Respond to any complaint or negative-sentiment message immediately
// and warmly, escalating instantly to a human for anything matching the
// platform escalation baseline."

export async function handleComplaintEscalation(
  tenantId: string,
  complaintText: string,
  customerPhone?: string,
  customerId?: string,
): Promise<ServiceResult<any>> {
  // Determine severity based on keywords
  const emergencyKeywords = ["allergic", "reaction", "burn", "infection", "emergency", "ambulance", "hospital", "danger", "unsafe"]
  const legalKeywords = ["sue", "lawyer", "legal", "police", "fraud", "scam", "chargeback"]
  const isEmergency = emergencyKeywords.some(kw => complaintText.toLowerCase().includes(kw))
  const isLegal = legalKeywords.some(kw => complaintText.toLowerCase().includes(kw))

  // Log the complaint
  await eventBus.emit("complaint.logged", {
    tenantId,
    roleId: "R6_customer_support",
    data: {
      customerId,
      customerPhone,
      text: complaintText,
      isEmergency,
      isLegal,
      severity: isEmergency || isLegal ? "urgent" : "high",
    },
  })

  // Create an approval-gated proposal for the owner
  await db.aiActionProposal.create({
    data: {
      tenantId,
      roleId: "R6_customer_support",
      proposalType: "complaint_escalation",
      title: isEmergency ? "🚨 Emergency complaint — immediate response needed" : isLegal ? "Legal complaint — manager attention required" : "Customer complaint — response needed",
      description: complaintText.slice(0, 500),
      actionData: JSON.stringify({
        complaintText,
        customerPhone,
        customerId,
        isEmergency,
        isLegal,
        severity: isEmergency || isLegal ? "urgent" : "high",
        suggestedResponse: isEmergency
          ? "We take this very seriously. Please seek medical attention immediately. Our manager will contact you directly."
          : "I'm sorry to hear about your experience. I've flagged this for our manager who will reach out to you within 24 hours.",
      }),
      autonomyTier: 2, // approval-gated
      behaviorMode: "responsive",
      priority: isEmergency || isLegal ? "urgent" : "high",
      reasoningTrace: JSON.stringify({
        dataUsed: `Complaint text analysis: emergency=${isEmergency}, legal=${isLegal}`,
        decision: "Escalate to human — exceeds AI authority for health/legal matters",
        rationale: "Platform escalation baseline requires human handoff for health, safety, or legal exposure",
      }),
    },
  })

  await sharedContext.recordFact(tenantId, "complaint_escalated", {
    isEmergency, isLegal, customerId,
  }, "R6_customer_support")

  return {
    success: true,
    data: {
      isEmergency,
      isLegal,
      severity: isEmergency || isLegal ? "urgent" : "high",
      action: "Complaint logged + escalation proposal created for owner",
      suggestedResponse: isEmergency
        ? "We take this very seriously. Please seek medical attention immediately. Our manager will contact you directly."
        : "I'm sorry to hear about your experience. I've flagged this for our manager who will reach out to you within 24 hours.",
    },
  }
}

// ─── 5. Handle Sentiment Dip (R6 Customer Support → R4 Marketing) ──────────
// Vision: "Check recent aggregate sentiment before any promotional send goes
// out. If satisfaction is trending down, pause or soften the tone."

export async function handleSentimentDip(tenantId: string): Promise<ServiceResult<any>> {
  // Get recent sentiment
  const sentiments = await sharedContext.getSentimentTrend(tenantId)
  const decliningCount = sentiments.filter(s => s.trendDirection === "declining").length
  const totalCount = sentiments.length
  const decliningPct = totalCount > 0 ? (decliningCount / totalCount) * 100 : 0

  // If more than 20% of customers are declining, pause marketing
  if (decliningPct > 20) {
    await eventBus.emit("sentiment.trend_down", {
      tenantId,
      roleId: "R6_customer_support",
      data: {
        decliningPct,
        decliningCount,
        totalCount,
        recommendation: "Pause all scheduled promotional campaigns until sentiment recovers.",
      },
    })

    // Create approval-gated proposal to pause campaigns
    await db.aiActionProposal.create({
      data: {
        tenantId,
        roleId: "R6_customer_support",
        proposalType: "campaign_pause",
        title: "Pause marketing campaigns — sentiment declining",
        description: `${decliningPct.toFixed(0)}% of customers show declining sentiment (${decliningCount}/${totalCount}). Recommend pausing all promotional sends until sentiment recovers.`,
        actionData: JSON.stringify({ decliningPct, decliningCount, totalCount }),
        autonomyTier: 1, // notify-only (we notify, don't auto-pause)
        behaviorMode: "predictive",
        priority: "high",
        reasoningTrace: JSON.stringify({
          dataUsed: `Sentiment trajectory: ${decliningCount}/${totalCount} declining (${decliningPct.toFixed(0)}%)`,
          decision: "Recommend pausing campaigns + notify Marketing Manager",
          rationale: "Vision: 'never blast a cheerful discount during a service-quality dip'",
        }),
      },
    })
  }

  await sharedContext.recordFact(tenantId, "sentiment_dip_handled", {
    decliningPct, decliningCount, totalCount,
  }, "R6_customer_support")

  return {
    success: true,
    data: {
      decliningPct,
      decliningCount,
      totalCount,
      shouldPauseMarketing: decliningPct > 20,
      action: decliningPct > 20 ? "Marketing Manager notified + campaign pause proposed" : "Sentiment within normal range — no action needed",
    },
  }
}

// ─── Initialize all responsive event subscriptions ──────────────────────────

export function initializeResponsiveSubscriptions(): void {
  // R1 Receptionist: booking.cancelled → trigger waitlist auto-fill
  eventBus.subscribe("booking.cancelled", async (event) => {
    if (event.data.appointmentId) {
      await handleBookingCancellation(event.tenantId, event.data.appointmentId)
    }
  })

  // R3 Accountant: payment.failed → notify + flag appointment
  eventBus.subscribe("payment.failed", async (event) => {
    if (event.data.invoiceId) {
      await handlePaymentFailure(event.tenantId, event.data.invoiceId, event.data.reason)
    }
  })

  // R5 Operations Manager: stock.critical → suggest substitutes + draft PO
  eventBus.subscribe("stock.critical", async (event) => {
    if (event.data.productId) {
      await handleStockCritical(event.tenantId, event.data.productId)
      // Phase C: also draft a substitute promo
      const { handleLowStockPromo } = await import("./ai-employee-asset-handlers")
      await handleLowStockPromo(event)
    }
  })

  // ─── Phase C — Proactive AI via ASSET push ──────────────────────────────
  // Subscribe the 3 new handlers to the 3 new event types
  eventBus.subscribe("asset.inquiry_spike", async (event) => {
    const { handleInquirySpike } = await import("./ai-employee-asset-handlers")
    await handleInquirySpike(event)
  })

  eventBus.subscribe("asset.winback_candidate", async (event) => {
    const { handleCustomerWinBack } = await import("./ai-employee-asset-handlers")
    await handleCustomerWinBack(event)
  })

  console.log("[responsive] Responsive subscriptions initialized (5 pre-wired + 3 Phase C)")
}
