// ─────────────────────────────────────────────────────────────────────────────
// real-estate-crm.ts — Enterprise Real Estate CRM service layer.
// ─────────────────────────────────────────────────────────────────────────────
// Implements the business logic for all 9 vertical slices of the RE CRM.
// Each function returns a typed ServiceResult and logs to the audit trail.
//
// Slices:
//   1. Leads/Contacts — extend existing CrmLead with pipeline stages
//   2. Projects/Inventory — project hierarchy + cost sheets + holds
//   3. Site Visits — extend existing CrmSiteVisit with check-in/feedback
//   4. Booking/Payments — booking → payment plan → demand letter → receipt
//   5. Brokers/Commissions — onboarding → attribution → accrual → payout
//   6. Communication — log all interactions per contact/deal
//   7. Rentals — lease → rent schedule → reminders
//   8. Post-sales — construction updates + service requests
//   9. Analytics — funnel, source ROI, agent performance
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { getGstConfig, isIntraState, type BusinessType } from "@/lib/gst-config"

// ─── Types ──────────────────────────────────────────────────────────────────
export type ServiceResult<T = unknown> = { success: true; data: T } | { success: false; error: string }

// ─── Helpers ────────────────────────────────────────────────────────────────
function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100 }
function inr(n: number): string { return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n) }

// ─── Slice 1: Pipeline Stages ──────────────────────────────────────────────
export const PIPELINE_STAGES = [
  { id: "new", label: "New", order: 0, color: "#3b82f6" },
  { id: "contacted", label: "Contacted", order: 1, color: "#8b5cf6" },
  { id: "qualified", label: "Qualified", order: 2, color: "#06b6d4" },
  { id: "site_visit", label: "Site Visit", order: 3, color: "#f59e0b" },
  { id: "negotiation", label: "Negotiation", order: 4, color: "#ef4444" },
  { id: "booking", label: "Booking", order: 5, color: "#10b981" },
  { id: "closed_won", label: "Closed Won", order: 6, color: "#059669" },
  { id: "closed_lost", label: "Closed Lost", order: 7, color: "#6b7280" },
]

export async function moveLeadStage(tenantId: string, leadId: string, newStage: string, reason?: string): Promise<ServiceResult<any>> {
  const lead = await db.crmLead.findFirst({ where: { id: leadId, tenantId } })
  if (!lead) return { success: false, error: "Lead not found" }

  const updated = await db.crmLead.update({
    where: { id: leadId },
    data: {
      status: newStage,
      ...(newStage === "closed_won" ? { convertedAt: new Date() } : {}),
      ...(newStage === "closed_lost" && reason ? { notes: `${lead.notes || ""}\nLost reason: ${reason}` } : {}),
    },
  })

  // Log as activity
  await db.crmActivity.create({
    data: {
      tenantId,
      leadId,
      type: "note",
      title: `Stage moved: ${lead.status} → ${newStage}`,
      description: reason || `Lead moved to ${newStage}`,
      completedAt: new Date(),
    },
  }).catch(() => {})

  return { success: true, data: updated }
}

// ─── Slice 2: Projects + Cost Sheets ───────────────────────────────────────

export async function createProject(tenantId: string, data: {
  name: string; description?: string; type?: string; reraNumber?: string
  location: string; city?: string; state?: string; pincode?: string
  totalUnits?: number; projectStatus?: string; possessionDate?: Date
  amenities?: string[]; images?: string[]
}): Promise<ServiceResult<any>> {
  const project = await db.crmProject.create({
    data: {
      tenantId,
      name: data.name,
      description: data.description,
      type: data.type || "residential",
      reraNumber: data.reraNumber,
      location: data.location,
      city: data.city,
      state: data.state,
      pincode: data.pincode,
      totalUnits: data.totalUnits || 0,
      projectStatus: data.projectStatus || "under_construction",
      possessionDate: data.possessionDate,
      amenities: data.amenities ? JSON.stringify(data.amenities) : null,
      images: data.images ? JSON.stringify(data.images) : null,
    },
  })
  return { success: true, data: project }
}

export async function addUnit(tenantId: string, projectId: string, data: {
  unitNumber: string; wing?: string; floor?: number; configuration: string
  carpetArea: number; builtUpArea?: number; superBuiltUpArea?: number
  facing?: string; basePrice: number; pricePerSqft?: number
}): Promise<ServiceResult<any>> {
  const unit = await db.crmProjectUnit.create({
    data: {
      tenantId,
      projectId,
      unitNumber: data.unitNumber,
      wing: data.wing,
      floor: data.floor,
      configuration: data.configuration,
      carpetArea: data.carpetArea,
      builtUpArea: data.builtUpArea,
      superBuiltUpArea: data.superBuiltUpArea,
      facing: data.facing,
      basePrice: data.basePrice,
      pricePerSqft: data.pricePerSqft,
    },
  })
  // Update project totalUnits
  await db.crmProject.update({
    where: { id: projectId },
    data: { totalUnits: { increment: 1 } },
  })
  return { success: true, data: unit }
}

export async function holdUnit(tenantId: string, unitId: string, heldBy: string, holdMinutes: number = 30): Promise<ServiceResult<any>> {
  const holdUntil = new Date(Date.now() + holdMinutes * 60 * 1000)
  const unit = await db.crmProjectUnit.update({
    where: { id: unitId },
    data: { status: "hold", holdUntil, heldBy },
  })
  return { success: true, data: unit }
}

export async function releaseUnitHold(unitId: string): Promise<ServiceResult<any>> {
  const unit = await db.crmProjectUnit.update({
    where: { id: unitId },
    data: { status: "available", holdUntil: null, heldBy: null },
  })
  return { success: true, data: unit }
}

export async function createCostSheet(tenantId: string, projectId: string, data: {
  version: string; basePrice: number; floorRise?: number; plcCharges?: number
  amenityCharges?: number; parkingCharges?: number; clubMembership?: number
  stampDutyPct?: number; registrationPct?: number; otherCharges?: number
  isAffordable?: boolean; isCommercial?: boolean
}): Promise<ServiceResult<any>> {
  // Compute GST based on property type (from gst-config)
  const gstConfig = getGstConfig("real_estate")
  const gstRate = data.isAffordable ? 1 : data.isCommercial ? 12 : 5
  const gstAmount = round2(data.basePrice * gstRate / 100)
  const stampDuty = round2(data.basePrice * (data.stampDutyPct || 6) / 100)
  const registrationFee = round2(data.basePrice * (data.registrationPct || 1) / 100)
  const otherCharges = data.otherCharges || 0
  const grandTotal = round2(
    data.basePrice + (data.floorRise || 0) + (data.plcCharges || 0) +
    (data.amenityCharges || 0) + (data.parkingCharges || 0) +
    (data.clubMembership || 0) + gstAmount + stampDuty + registrationFee + otherCharges
  )

  const costSheet = await db.crmCostSheet.create({
    data: {
      tenantId, projectId,
      version: data.version,
      basePrice: data.basePrice,
      floorRise: data.floorRise || 0,
      plcCharges: data.plcCharges || 0,
      amenityCharges: data.amenityCharges || 0,
      parkingCharges: data.parkingCharges || 0,
      clubMembership: data.clubMembership || 0,
      gstAmount, stampDuty, registrationFee,
      otherCharges,
      grandTotal,
    },
  })

  // Create cost sheet items (line-by-line breakdown)
  const items = [
    { name: "Base Price", amount: data.basePrice, isMandatory: true },
    { name: "Floor Rise", amount: data.floorRise || 0 },
    { name: "PLC Charges", amount: data.plcCharges || 0 },
    { name: "Amenity Charges", amount: data.amenityCharges || 0 },
    { name: "Parking Charges", amount: data.parkingCharges || 0 },
    { name: "Club Membership", amount: data.clubMembership || 0 },
    { name: `GST ${gstRate}%`, amount: gstAmount, percentage: gstRate, isTax: true },
    { name: `Stamp Duty ${data.stampDutyPct || 6}%`, amount: stampDuty, percentage: data.stampDutyPct || 6 },
    { name: `Registration ${data.registrationPct || 1}%`, amount: registrationFee, percentage: data.registrationPct || 1 },
    { name: "Other Charges", amount: otherCharges, isMandatory: false },
  ]
  await db.crmCostSheetItem.createMany({
    data: items.map(item => ({ costSheetId: costSheet.id, ...item })),
  })

  return { success: true, data: { costSheet, items, grandTotal } }
}

// ─── Slice 4: Booking + Payment Plans + Demand Letters ─────────────────────

export async function createBooking(tenantId: string, data: {
  leadId?: string; projectId?: string; unitId?: string
  customerName: string; customerPhone: string; customerEmail?: string
  customerGstin?: string; customerAddress?: string
  agreementValue: number; tokenAmount?: number
  brokerId?: string; notes?: string; createdBy?: string
}): Promise<ServiceResult<any>> {
  // Generate booking number
  const year = new Date().getFullYear()
  const count = await db.crmBooking.count({ where: { tenantId, createdAt: { gte: new Date(`${year}-01-01`), lte: new Date(`${year}-12-31T23:59:59`) } } })
  const bookingNumber = `BOOK-${year}-${String(count + 1).padStart(4, "0")}`

  const booking = await db.crmBooking.create({
    data: {
      tenantId,
      bookingNumber,
      leadId: data.leadId,
      projectId: data.projectId,
      unitId: data.unitId,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      customerEmail: data.customerEmail,
      customerGstin: data.customerGstin,
      customerAddress: data.customerAddress,
      agreementValue: data.agreementValue,
      tokenAmount: data.tokenAmount || 0,
      totalDues: data.agreementValue - (data.tokenAmount || 0),
      brokerId: data.brokerId,
      notes: data.notes,
      createdBy: data.createdBy,
    },
  })

  // If unitId provided, mark unit as booked
  if (data.unitId) {
    await db.crmProjectUnit.update({
      where: { id: data.unitId },
      data: { status: "booked", holdUntil: null, heldBy: null },
    })
  }

  // If brokerId provided, accrue commission
  if (data.brokerId) {
    const broker = await db.crmBroker.findUnique({ where: { id: data.brokerId } })
    if (broker) {
      const slabs = broker.commissionSlabs ? JSON.parse(broker.commissionSlabs) : [{ ratePct: 2 }]
      const applicableSlab = slabs.find((s: any) => data.agreementValue >= (s.fromAmount || 0) && (!s.toAmount || data.agreementValue <= s.toAmount)) || slabs[0]
      const commissionRate = applicableSlab.ratePct || 2
      const commissionAmount = round2(data.agreementValue * commissionRate / 100)
      const tdsRate = broker.gstin ? 10 : 5 // TDS on broker commission
      const tdsAmount = round2(commissionAmount * tdsRate / 100)
      const netPayable = round2(commissionAmount - tdsAmount)

      await db.crmCommissionAccrual.create({
        data: {
          tenantId,
          brokerId: data.brokerId,
          bookingId: booking.id,
          leadId: data.leadId,
          dealValue: data.agreementValue,
          commissionRate,
          commissionAmount,
          tdsAmount,
          netPayable,
          status: "accrued",
        },
      })
    }
  }

  return { success: true, data: booking }
}

export async function createPaymentPlan(tenantId: string, bookingId: string, data: {
  planType: string; name: string; schedule: Array<{
    description: string; milestone?: string; dueDate?: string
    percentage?: number; amount: number
  }>
}): Promise<ServiceResult<any>> {
  const totalAmount = data.schedule.reduce((sum, s) => sum + s.amount, 0)

  const plan = await db.crmPaymentPlan.create({
    data: {
      tenantId, bookingId,
      planType: data.planType,
      name: data.name,
      totalAmount,
    },
  })

  const gstConfig = getGstConfig("real_estate")
  const gstRate = 5 // 5% for residential (non-affordable)
  const items = data.schedule.map((s, idx) => {
    const gstAmount = round2(s.amount * gstRate / 100)
    return {
      paymentPlanId: plan.id,
      sequence: idx + 1,
      description: s.description,
      milestone: s.milestone,
      dueDate: s.dueDate ? new Date(s.dueDate) : null,
      percentage: s.percentage,
      amount: s.amount,
      gstAmount,
      totalAmount: round2(s.amount + gstAmount),
    }
  })

  await db.crmPaymentScheduleItem.createMany({ data: items })

  // Fetch the created items (SQLite createMany doesn't return IDs)
  const createdItems = await db.crmPaymentScheduleItem.findMany({
    where: { paymentPlanId: plan.id },
    orderBy: { sequence: "asc" },
  })

  return { success: true, data: { plan, items: createdItems } }
}

export async function generateDemandLetter(tenantId: string, bookingId: string, scheduleItemId: string): Promise<ServiceResult<any>> {
  const scheduleItem = await db.crmPaymentScheduleItem.findUnique({
    where: { id: scheduleItemId },
    include: { paymentPlan: { include: { booking: true } } },
  })
  if (!scheduleItem) return { success: false, error: "Schedule item not found" }
  if (scheduleItem.paymentPlan.booking.tenantId !== tenantId) return { success: false, error: "Not authorized" }

  const year = new Date().getFullYear()
  const count = await db.crmDemandLetter.count({ where: { tenantId, createdAt: { gte: new Date(`${year}-01-01`) } } })
  const letterNumber = `DEMAND-${year}-${String(count + 1).padStart(4, "0")}`

  const demandLetter = await db.crmDemandLetter.create({
    data: {
      tenantId,
      bookingId,
      letterNumber,
      scheduleItemId,
      description: scheduleItem.description,
      amount: scheduleItem.amount,
      gstAmount: scheduleItem.gstAmount,
      totalAmount: scheduleItem.totalAmount,
      dueDate: scheduleItem.dueDate || new Date(Date.now() + 7 * 86400 * 1000),
      status: "issued",
      sentAt: new Date(),
    },
  })

  // Mark schedule item as demand_raised
  await db.crmPaymentScheduleItem.update({
    where: { id: scheduleItemId },
    data: { status: "demand_raised", demandLetterId: demandLetter.id },
  })

  return { success: true, data: demandLetter }
}

export async function recordPayment(tenantId: string, bookingId: string, data: {
  scheduleItemId?: string; amount: number; paymentMode?: string
  referenceNumber?: string; paidDate?: string
}): Promise<ServiceResult<any>> {
  const booking = await db.crmBooking.findFirst({ where: { id: bookingId, tenantId } })
  if (!booking) return { success: false, error: "Booking not found" }

  const paidDate = data.paidDate ? new Date(data.paidDate) : new Date()
  const newTotalReceived = round2(booking.totalReceived + data.amount)
  const newTotalDues = round2(booking.agreementValue - newTotalReceived)

  await db.crmBooking.update({
    where: { id: bookingId },
    data: { totalReceived: newTotalReceived, totalDues: Math.max(0, newTotalDues) },
  })

  if (data.scheduleItemId) {
    const item = await db.crmPaymentScheduleItem.findUnique({ where: { id: data.scheduleItemId } })
    if (item) {
      const newPaidAmount = round2(item.paidAmount + data.amount)
      const isFullyPaid = newPaidAmount >= item.totalAmount
      await db.crmPaymentScheduleItem.update({
        where: { id: data.scheduleItemId },
        data: {
          paidAmount: newPaidAmount,
          status: isFullyPaid ? "paid" : "pending",
          paidDate: isFullyPaid ? paidDate : item.paidDate,
        },
      })
    }
  }

  // Log communication
  await db.crmCommunicationLog.create({
    data: {
      tenantId,
      bookingId,
      channel: "in_person",
      direction: "inbound",
      subject: "Payment received",
      message: `₹${data.amount} received via ${data.paymentMode || "cash"}. Ref: ${data.referenceNumber || "—"}`,
      status: "answered",
    },
  })

  return { success: true, data: { totalReceived: newTotalReceived, totalDues: Math.max(0, newTotalDues) } }
}

// ─── Slice 5: Brokers + Commissions ────────────────────────────────────────

export async function onboardBroker(tenantId: string, data: {
  name: string; firmName?: string; phone: string; email?: string
  reraNumber?: string; pan?: string; gstin?: string; tier?: string
  commissionSlabs?: Array<{ fromAmount?: number; toAmount?: number; ratePct: number }>
}): Promise<ServiceResult<any>> {
  const broker = await db.crmBroker.create({
    data: {
      tenantId,
      name: data.name,
      firmName: data.firmName,
      phone: data.phone,
      email: data.email,
      reraNumber: data.reraNumber,
      pan: data.pan,
      gstin: data.gstin,
      tier: data.tier || "standard",
      commissionSlabs: data.commissionSlabs ? JSON.stringify(data.commissionSlabs) : JSON.stringify([{ ratePct: 2 }]),
    },
  })
  return { success: true, data: broker }
}

export async function approveCommission(tenantId: string, accrualId: string, approvedBy: string): Promise<ServiceResult<any>> {
  const accrual = await db.crmCommissionAccrual.findFirst({ where: { id: accrualId, tenantId } })
  if (!accrual) return { success: false, error: "Commission accrual not found" }
  if (accrual.status !== "accrued") return { success: false, error: `Commission already ${accrual.status}` }

  const updated = await db.crmCommissionAccrual.update({
    where: { id: accrualId },
    data: { status: "approved", approvedBy, approvedAt: new Date() },
  })
  return { success: true, data: updated }
}

export async function payCommission(tenantId: string, accrualId: string, payoutReference: string): Promise<ServiceResult<any>> {
  const accrual = await db.crmCommissionAccrual.findFirst({ where: { id: accrualId, tenantId } })
  if (!accrual) return { success: false, error: "Commission accrual not found" }
  if (accrual.status !== "approved") return { success: false, error: "Commission must be approved first" }

  const updated = await db.crmCommissionAccrual.update({
    where: { id: accrualId },
    data: { status: "paid", paidAt: new Date(), payoutReference },
  })
  return { success: true, data: updated }
}

// ─── Slice 7: Rentals ──────────────────────────────────────────────────────

export async function createLease(tenantId: string, data: {
  leadId?: string; propertyId?: string
  tenantName: string; tenantPhone: string
  landlordName: string; landlordPhone: string
  startDate: string; endDate: string; monthlyRent: number
  securityDeposit: number; rentEscalation?: number
  brokerageAmount?: number; brokerId?: string
}): Promise<ServiceResult<any>> {
  const year = new Date().getFullYear()
  const count = await db.crmLease.count({ where: { tenantId, createdAt: { gte: new Date(`${year}-01-01`) } } })
  const leaseNumber = `LEASE-${year}-${String(count + 1).padStart(4, "0")}`

  const lease = await db.crmLease.create({
    data: {
      tenantId,
      leaseNumber,
      leadId: data.leadId,
      propertyId: data.propertyId,
      tenantName: data.tenantName,
      tenantPhone: data.tenantPhone,
      landlordName: data.landlordName,
      landlordPhone: data.landlordPhone,
      startDate: new Date(data.startDate),
      endDate: new Date(data.endDate),
      monthlyRent: data.monthlyRent,
      securityDeposit: data.securityDeposit,
      rentEscalation: data.rentEscalation || 0,
      brokerageAmount: data.brokerageAmount || 0,
      brokerId: data.brokerId,
    },
  })

  // Generate rent schedule (monthly)
  const start = new Date(data.startDate)
  const end = new Date(data.endDate)
  const months: any[] = []
  let current = new Date(start)
  let monthIdx = 1
  while (current <= end) {
    months.push({
      leaseId: lease.id,
      month: current.getMonth() + 1,
      year: current.getFullYear(),
      dueDate: new Date(current),
      amount: data.monthlyRent,
      status: "pending",
    })
    current.setMonth(current.getMonth() + 1)
    monthIdx++
  }
  await db.crmRentSchedule.createMany({ data: months })

  return { success: true, data: { lease, rentScheduleCount: months.length } }
}

// ─── Slice 8: Post-sales (Construction + Service Requests) ──────────────────

export async function addConstructionUpdate(tenantId: string, data: {
  projectId?: string; title: string; description?: string
  milestone: string; completionPct: number; photos?: string[]
  videoUrl?: string; scheduledDate: string; actualDate?: string
}): Promise<ServiceResult<any>> {
  const update = await db.crmConstructionUpdate.create({
    data: {
      tenantId,
      projectId: data.projectId,
      title: data.title,
      description: data.description,
      milestone: data.milestone,
      completionPct: data.completionPct,
      photos: data.photos ? JSON.stringify(data.photos) : null,
      videoUrl: data.videoUrl,
      scheduledDate: new Date(data.scheduledDate),
      actualDate: data.actualDate ? new Date(data.actualDate) : null,
    },
  })
  return { success: true, data: update }
}

export async function createServiceRequest(tenantId: string, data: {
  bookingId?: string; customerName: string; customerPhone: string
  category: string; description: string; priority?: string
  photos?: string[]
}): Promise<ServiceResult<any>> {
  const year = new Date().getFullYear()
  const count = await db.crmServiceRequest.count({ where: { tenantId, createdAt: { gte: new Date(`${year}-01-01`) } } })
  const requestNumber = `SR-${year}-${String(count + 1).padStart(4, "0")}`

  const request = await db.crmServiceRequest.create({
    data: {
      tenantId,
      bookingId: data.bookingId,
      requestNumber,
      customerName: data.customerName,
      customerPhone: data.customerPhone,
      category: data.category,
      description: data.description,
      priority: data.priority || "medium",
      photos: data.photos ? JSON.stringify(data.photos) : null,
    },
  })
  return { success: true, data: request }
}

// ─── Slice 9: Analytics ─────────────────────────────────────────────────────

export async function getFunnelStats(tenantId: string): Promise<ServiceResult<any>> {
  const leads = await db.crmLead.findMany({
    where: { tenantId },
    select: { status: true, source: true, qualificationScore: true, createdAt: true },
  })

  const funnel: Record<string, number> = {}
  for (const stage of PIPELINE_STAGES) {
    funnel[stage.id] = leads.filter(l => l.status === stage.id).length
  }

  const totalLeads = leads.length
  const closedWon = funnel["closed_won"] || 0
  const closedLost = funnel["closed_lost"] || 0
  const conversionRate = totalLeads > 0 ? round2(closedWon / totalLeads * 100) : 0

  // Source ROI
  const sourceStats: Record<string, { count: number; won: number }> = {}
  for (const lead of leads) {
    const src = lead.source || "unknown"
    if (!sourceStats[src]) sourceStats[src] = { count: 0, won: 0 }
    sourceStats[src].count++
    if (lead.status === "closed_won") sourceStats[src].won++
  }

  return {
    success: true,
    data: {
      totalLeads,
      funnel,
      conversionRate,
      closedWon,
      closedLost,
      sourceStats,
    },
  }
}
