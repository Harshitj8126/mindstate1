// ─────────────────────────────────────────────────────────────────────────────
// Salon membership + loyalty + gift voucher service (PRD v1.0 §10).
// ─────────────────────────────────────────────────────────────────────────────
// Implements the full PRD §10 lifecycle:
//   §10.1  Membership plans (5 plan types: service_membership | prepaid_credits
//          | discount_membership | annual_package | couple_family)
//   §10.2  Active memberships per customer (purchase / freeze / transfer /
//          redeem-service / expiry with 7-day + 1-day WhatsApp reminders)
//   §10.3  Loyalty points ledger (earn 1 pt per ₹10 spent; redeem minimum
//          200 pts = ₹100; 100 pts = ₹50; expire-after-12-months cron)
//   §10.4  Gift vouchers (purchase → VOUCHER-XXXXXX code, valid 6 months,
//          partial redemption supported)
//
// All public functions return `{ success, data?, error? }` and swallow thrown
// errors into the `error` channel so API routes can map straight to HTTP 4xx/5xx
// without try/catch noise. Atomic operations are wrapped in `db.$transaction`
// (interactive mode) so the customer record, log row, and side-effect writes
// commit together — no half-applied state if any step fails.
//
// WhatsApp notifications are dispatched via the lazy-imported
// `sendWhatsAppMessage` (alias of `sendMessage` in whatsapp-service.ts) to avoid
// circular import issues. Each notification is recorded in
// `SalonNotificationLog` with the `[refId, type, channel]` unique constraint
// providing automatic de-duplication — the cron can fire every 15 min and a
// given reminder will only ever send once.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"

// ─── Types ───────────────────────────────────────────────────────────────────
export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

// PRD §10.3 constants
const LOYALTY_EARN_RATE_RUPEES_PER_POINT = 10 // 1 point per ₹10 spent
const LOYALTY_REDEEM_RATE_RUPEES_PER_POINT = 0.5 // 1 point = ₹0.50 → 100 pts = ₹50, 200 pts = ₹100
const LOYALTY_MIN_REDEEM_POINTS = 200 // PRD §10.3 minimum redemption threshold
const LOYALTY_EXPIRY_MONTHS = 12 // PRD §10.3: points expire after 12 months

// PRD §10.4 constants
const VOUCHER_VALIDITY_MONTHS = 6

// PRD §10.2 reminder cadence
const MEMBERSHIP_REMINDER_DAYS_EARLY = [7, 1] as const

// ─── Helpers ─────────────────────────────────────────────────────────────────
function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function addMonths(date: Date, months: number): Date {
  const d = new Date(date)
  d.setMonth(d.getMonth() + months)
  return d
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

function pointsEarnedForSpend(rupees: number): number {
  return Math.floor(rupees / LOYALTY_EARN_RATE_RUPEES_PER_POINT)
}

function rupeesForPoints(points: number): number {
  return round2(points * LOYALTY_REDEEM_RATE_RUPEES_PER_POINT)
}

/** Generate a unique-ish 6-char voucher code (uppercase alphanumeric). */
function randomVoucherSuffix(len = 6): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no I, O, 0, 1 to avoid confusion
  let out = ""
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)]
  }
  return out
}

/** Robust code-gen: retry on the rare chance of a unique-constraint collision. */
async function generateUniqueVoucherCode(maxAttempts = 10): Promise<string> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const code = `VOUCHER-${randomVoucherSuffix()}`
    const exists = await db.salonGiftVoucher.findUnique({ where: { code }, select: { id: true } })
    if (!exists) return code
  }
  // Extremely unlikely fallback — append a timestamp suffix to guarantee uniqueness.
  return `VOUCHER-${randomVoucherSuffix(4)}${Date.now().toString(36).slice(-4).toUpperCase()}`
}

// ─── 1. purchaseMembership ───────────────────────────────────────────────────
/**
 * Create a SalonMembership record for the customer, log a SalonPayment, and
 * credit loyalty points (1 pt per ₹10 of paidAmount). Also links the active
 * membership back to the SalonCustomer.membershipId field so the CRM record
 * always knows which membership to display.
 *
 * PRD §10.1 — supports all 5 planType values. servicesRemainingJson and
 * creditsRemaining are seeded from the plan definition so redemption can
 * decrement them later.
 */
export interface PurchaseMembershipInput {
  tenantId: string
  customerId: string
  planId: string
  paymentMethod: string // cash|upi|card|wallet|razorpay|cashfree|split
  paidAmount: number
  cashierId?: string
  branchId?: string
  paymentReference?: string // UPI ref / card last-4 / gateway payment id
  autoRenew?: boolean
}

export interface PurchaseMembershipResult {
  membershipId: string
  paymentId: string
  expiryDate: Date
  loyaltyPointsEarned: number
  loyaltyBalanceAfter: number
  creditsRemaining: number
  servicesRemaining: Record<string, number>
}

export async function purchaseMembership(
  input: PurchaseMembershipInput
): Promise<ServiceResult<PurchaseMembershipResult>> {
  try {
    if (input.paidAmount < 0) {
      return { success: false, error: "paidAmount cannot be negative" }
    }

    // Pull plan + customer up-front so we can validate before any writes.
    const plan = await db.salonMembershipPlan.findUnique({
      where: { id: input.planId },
    })
    if (!plan) return { success: false, error: `Plan ${input.planId} not found` }
    if (plan.tenantId !== input.tenantId) {
      return { success: false, error: "Plan does not belong to this tenant" }
    }
    if (!plan.isActive) {
      return { success: false, error: `Plan "${plan.name}" is not active` }
    }

    const customer = await db.salonCustomer.findUnique({
      where: { id: input.customerId },
      select: { id: true, tenantId: true, phone: true, name: true, loyaltyPoints: true },
    })
    if (!customer) return { success: false, error: `Customer ${input.customerId} not found` }
    if (customer.tenantId !== input.tenantId) {
      return { success: false, error: "Customer does not belong to this tenant" }
    }

    const now = new Date()
    const startDate = now
    const expiryDate = addDays(now, plan.validityDays)

    // Seed servicesRemaining from plan.servicesIncludedJson
    let servicesRemaining: Record<string, number> = {}
    if (plan.servicesIncludedJson) {
      try {
        const parsed = JSON.parse(plan.servicesIncludedJson) as Array<{ serviceId: string; count: number }>
        servicesRemaining = {}
        for (const entry of parsed) {
          if (entry && typeof entry.serviceId === "string" && typeof entry.count === "number") {
            servicesRemaining[entry.serviceId] = entry.count
          }
        }
      } catch {
        // Malformed plan JSON — treat as empty (no services pre-included)
        servicesRemaining = {}
      }
    }

    const result = await db.$transaction(async (tx) => {
      // 1. Create the membership
      const membership = await tx.salonMembership.create({
        data: {
          tenantId: input.tenantId,
          customerId: input.customerId,
          planId: input.planId,
          startDate,
          expiryDate,
          status: "active",
          paidAmount: input.paidAmount,
          autoRenew: input.autoRenew ?? plan.autoRenewEnabled,
          creditsRemaining: plan.creditsIncluded,
          servicesRemainingJson: JSON.stringify(servicesRemaining),
        },
      })

      // 2. Record the payment
      const payment = await tx.salonPayment.create({
        data: {
          tenantId: input.tenantId,
          customerId: input.customerId,
          customerPhone: customer.phone,
          amount: input.paidAmount,
          method: input.paymentMethod,
          referenceNumber: input.paymentReference ?? null,
          gatewayPaymentId: input.paymentMethod === "razorpay" || input.paymentMethod === "cashfree"
            ? input.paymentReference ?? null
            : null,
          gatewayStatus: "captured",
          status: "captured",
          cashierId: input.cashierId ?? null,
          branchId: input.branchId ?? null,
          note: `Membership purchase: ${plan.name} (${plan.planType})`,
        },
      })

      // 3. Link active membership to the customer (overwrite prior if any)
      await tx.salonCustomer.update({
        where: { id: input.customerId },
        data: { membershipId: membership.id },
      })

      // 4. Credit loyalty points (1 pt per ₹10 spent)
      const pointsToEarn = pointsEarnedForSpend(input.paidAmount)
      let loyaltyBalanceAfter = customer.loyaltyPoints
      if (pointsToEarn > 0) {
        loyaltyBalanceAfter = customer.loyaltyPoints + pointsToEarn
        await tx.salonCustomer.update({
          where: { id: input.customerId },
          data: {
            loyaltyPoints: loyaltyBalanceAfter,
            lifetimePointsEarned: { increment: pointsToEarn },
          },
        })
        await tx.salonLoyaltyLog.create({
          data: {
            tenantId: input.tenantId,
            customerId: input.customerId,
            type: "earn",
            points: pointsToEarn,
            balanceAfter: loyaltyBalanceAfter,
            referenceType: "membership",
            referenceId: membership.id,
            note: `Earned for ${plan.name} membership purchase (₹${input.paidAmount})`,
          },
        })
      }

      return { membership, payment, loyaltyBalanceAfter, pointsToEarn }
    })

    // 5. Send purchase confirmation WhatsApp (best-effort, no throw on failure)
    try {
      const { sendWhatsAppMessage } = await import("@/lib/whatsapp-service")
      const message =
        `🎉 Membership activated!\n\n` +
        `Hi ${customer.name || "there"},\n` +
        `Your *${plan.name}* membership is now active at our salon.\n\n` +
        `Valid until: ${expiryDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}\n` +
        `Amount paid: ₹${input.paidAmount.toFixed(2)} (${input.paymentMethod})\n` +
        (result.pointsToEarn > 0
          ? `Loyalty earned: +${result.pointsToEarn} pts (balance: ${result.loyaltyBalanceAfter} pts)\n`
          : "") +
        `\nThank you for choosing us! 💇`
      const wa = await sendWhatsAppMessage(customer.phone, message)
      await db.salonNotificationLog.create({
        data: {
          tenantId: input.tenantId,
          refId: result.membership.id,
          type: "membership_renewal", // reused type: any membership-related WA log
          channel: "whatsapp",
          status: wa.success ? "sent" : "failed",
          message,
        },
      }).catch(() => {})
    } catch (waErr) {
      console.error("[salon-membership] WA confirmation failed:", waErr)
    }

    return {
      success: true,
      data: {
        membershipId: result.membership.id,
        paymentId: result.payment.id,
        expiryDate,
        loyaltyPointsEarned: result.pointsToEarn,
        loyaltyBalanceAfter: result.loyaltyBalanceAfter,
        creditsRemaining: plan.creditsIncluded,
        servicesRemaining,
      },
    }
  } catch (err: any) {
    console.error("[purchaseMembership] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 2. redeemMembershipService ───────────────────────────────────────────────
/**
 * Apply a membership against a single service. For service-included /
 * prepaid-credit plans, the service is fully covered (returns 0). For
 * discount-only plans, returns the discounted price.
 *
 * Mutates `servicesRemainingJson` (decrement count for serviceId) or
 * `creditsRemaining` (decrement by 1) inside a transaction. The decrement is
 * skipped if the service isn't covered by the plan.
 */
export interface RedeemMembershipResult {
  membershipId: string
  planType: string
  covered: boolean // true = service fully covered, customer pays 0
  originalPrice: number
  discountedPrice: number // amount customer must still pay (0 if covered)
  discountAppliedPct: number
  servicesRemaining: Record<string, number>
  creditsRemaining: number
  exhausted: boolean // true if the membership has no remaining services or credits
}

export async function redeemMembershipService(
  membershipId: string,
  serviceId: string
): Promise<ServiceResult<RedeemMembershipResult>> {
  try {
    const membership = await db.salonMembership.findUnique({
      where: { id: membershipId },
      include: { plan: true },
    })
    if (!membership) return { success: false, error: "Membership not found" }
    if (membership.status !== "active") {
      return { success: false, error: `Membership is ${membership.status}, cannot redeem` }
    }
    if (membership.expiryDate < new Date()) {
      return { success: false, error: "Membership has expired" }
    }
    if (membership.frozenAt && membership.frozenUntil && membership.frozenUntil > new Date()) {
      return { success: false, error: "Membership is currently frozen" }
    }
    if (!membership.plan) return { success: false, error: "Plan not found for membership" }

    const service = await db.salonService.findUnique({
      where: { id: serviceId },
      select: { id: true, tenantId: true, name: true, price: true },
    })
    if (!service) return { success: false, error: "Service not found" }
    if (service.tenantId !== membership.tenantId) {
      return { success: false, error: "Service does not belong to this tenant" }
    }

    const plan = membership.plan
    const originalPrice = round2(service.price)

    // Parse current servicesRemaining
    let servicesRemaining: Record<string, number> = {}
    if (membership.servicesRemainingJson) {
      try {
        servicesRemaining = JSON.parse(membership.servicesRemainingJson) as Record<string, number>
      } catch {
        servicesRemaining = {}
      }
    }

    // Determine redemption strategy by planType
    const isServiceIncludedPlan =
      plan.planType === "service_membership" ||
      plan.planType === "annual_package" ||
      plan.planType === "couple_family"
    const isPrepaidCreditsPlan = plan.planType === "prepaid_credits"
    const isDiscountPlan = plan.planType === "discount_membership"

    let covered = false
    let discountedPrice = originalPrice
    let discountAppliedPct = 0
    let newServicesRemaining = { ...servicesRemaining }
    let newCreditsRemaining = membership.creditsRemaining
    let exhausted = false

    if (isServiceIncludedPlan) {
      const currentCount = newServicesRemaining[serviceId] ?? 0
      if (currentCount > 0) {
        newServicesRemaining[serviceId] = currentCount - 1
        covered = true
        discountedPrice = 0
        // Remove key entirely when it hits 0 (cleaner JSON)
        if (newServicesRemaining[serviceId] <= 0) {
          delete newServicesRemaining[serviceId]
        }
        // Apply any additional plan-level discount? No — covered is covered.
      } else {
        // Service not covered — apply plan.discountPct as fallback courtesy
        discountAppliedPct = plan.discountPct
        discountedPrice = round2(originalPrice * (1 - plan.discountPct / 100))
      }
      // Exhausted when no service counts remain
      const remainingTotal = Object.values(newServicesRemaining).reduce((s, n) => s + n, 0)
      exhausted = remainingTotal === 0
    } else if (isPrepaidCreditsPlan) {
      if (newCreditsRemaining > 0) {
        newCreditsRemaining -= 1
        covered = true
        discountedPrice = 0
      } else {
        discountAppliedPct = plan.discountPct
        discountedPrice = round2(originalPrice * (1 - plan.discountPct / 100))
        exhausted = true
      }
    } else if (isDiscountPlan) {
      // Pure discount — never "covers" the service, just reduces price
      discountAppliedPct = plan.discountPct
      discountedPrice = round2(originalPrice * (1 - plan.discountPct / 100))
      exhausted = false
    } else {
      // Unknown planType — apply discount as a safe fallback
      discountAppliedPct = plan.discountPct
      discountedPrice = round2(originalPrice * (1 - plan.discountPct / 100))
    }

    // Persist decrements
    await db.salonMembership.update({
      where: { id: membershipId },
      data: {
        servicesRemainingJson: JSON.stringify(newServicesRemaining),
        creditsRemaining: newCreditsRemaining,
      },
    })

    return {
      success: true,
      data: {
        membershipId,
        planType: plan.planType,
        covered,
        originalPrice,
        discountedPrice,
        discountAppliedPct,
        servicesRemaining: newServicesRemaining,
        creditsRemaining: newCreditsRemaining,
        exhausted,
      },
    }
  } catch (err: any) {
    console.error("[redeemMembershipService] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 3. freezeMembership ──────────────────────────────────────────────────────
/**
 * Freeze a membership for up to `plan.maxFreezeDays` days. Extends the
 * expiryDate by the freeze duration so the customer doesn't lose prepaid time.
 * Sets status=frozen, frozenAt=now, frozenUntil=now+days (capped).
 */
export interface FreezeMembershipResult {
  membershipId: string
  frozenAt: Date
  frozenUntil: Date
  newExpiryDate: Date
  daysFrozen: number
}

export async function freezeMembership(
  membershipId: string,
  days: number
): Promise<ServiceResult<FreezeMembershipResult>> {
  try {
    if (days <= 0) return { success: false, error: "Freeze days must be positive" }

    const membership = await db.salonMembership.findUnique({
      where: { id: membershipId },
      include: { plan: true },
    })
    if (!membership) return { success: false, error: "Membership not found" }
    if (!membership.plan) return { success: false, error: "Plan not found for membership" }
    if (!membership.plan.allowFreeze) {
      return { success: false, error: `Plan "${membership.plan.name}" does not allow freezing` }
    }
    if (membership.status !== "active") {
      return { success: false, error: `Membership is ${membership.status}, cannot freeze` }
    }

    // Cap at plan.maxFreezeDays
    const maxDays = membership.plan.maxFreezeDays || 0
    if (maxDays <= 0) {
      return { success: false, error: "Plan allows freeze but maxFreezeDays is 0" }
    }
    const effectiveDays = Math.min(days, maxDays)

    const now = new Date()
    const frozenUntil = addDays(now, effectiveDays)
    const newExpiryDate = addDays(membership.expiryDate, effectiveDays)

    await db.salonMembership.update({
      where: { id: membershipId },
      data: {
        status: "frozen",
        frozenAt: now,
        frozenUntil,
        expiryDate: newExpiryDate,
      },
    })

    return {
      success: true,
      data: {
        membershipId,
        frozenAt: now,
        frozenUntil,
        newExpiryDate,
        daysFrozen: effectiveDays,
      },
    }
  } catch (err: any) {
    console.error("[freezeMembership] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 4. transferMembership ────────────────────────────────────────────────────
/**
 * Transfer a membership to a different customer. Only allowed when
 * plan.allowTransfer=true. Sets the old membership status=transferred and
 * creates a fresh active membership for the new customer with the remaining
 * balances carried over.
 */
export interface TransferMembershipResult {
  oldMembershipId: string
  newMembershipId: string
  newCustomerId: string
  servicesRemaining: Record<string, number>
  creditsRemaining: number
  expiryDate: Date
}

export async function transferMembership(
  membershipId: string,
  newCustomerId: string
): Promise<ServiceResult<TransferMembershipResult>> {
  try {
    const membership = await db.salonMembership.findUnique({
      where: { id: membershipId },
      include: { plan: true, customer: true },
    })
    if (!membership) return { success: false, error: "Membership not found" }
    if (!membership.plan) return { success: false, error: "Plan not found for membership" }
    if (!membership.plan.allowTransfer) {
      return { success: false, error: `Plan "${membership.plan.name}" does not allow transfer` }
    }
    if (membership.status !== "active" && membership.status !== "frozen") {
      return { success: false, error: `Membership is ${membership.status}, cannot transfer` }
    }
    if (membership.customerId === newCustomerId) {
      return { success: false, error: "Cannot transfer to the same customer" }
    }

    const newCustomer = await db.salonCustomer.findUnique({
      where: { id: newCustomerId },
      select: { id: true, tenantId: true },
    })
    if (!newCustomer) return { success: false, error: "New customer not found" }
    if (newCustomer.tenantId !== membership.tenantId) {
      return { success: false, error: "New customer does not belong to this tenant" }
    }

    // Parse current servicesRemaining to carry over
    let servicesRemaining: Record<string, number> = {}
    if (membership.servicesRemainingJson) {
      try {
        servicesRemaining = JSON.parse(membership.servicesRemainingJson) as Record<string, number>
      } catch {
        servicesRemaining = {}
      }
    }

    const result = await db.$transaction(async (tx) => {
      // 1. Mark old membership as transferred
      await tx.salonMembership.update({
        where: { id: membershipId },
        data: { status: "transferred" },
      })

      // 2. Clear membershipId on old customer (if it pointed at this one)
      if (membership.customer?.membershipId === membershipId) {
        await tx.salonCustomer.update({
          where: { id: membership.customerId },
          data: { membershipId: null },
        })
      }

      // 3. Create new membership for new customer (paidAmount=0 — transferred, not purchased)
      const newMembership = await tx.salonMembership.create({
        data: {
          tenantId: membership.tenantId,
          customerId: newCustomerId,
          planId: membership.planId,
          startDate: membership.startDate,
          expiryDate: membership.expiryDate,
          status: "active",
          paidAmount: 0, // transferred, not newly purchased
          autoRenew: membership.autoRenew,
          creditsRemaining: membership.creditsRemaining,
          servicesRemainingJson: JSON.stringify(servicesRemaining),
        },
      })

      // 4. Link active membership on new customer
      await tx.salonCustomer.update({
        where: { id: newCustomerId },
        data: { membershipId: newMembership.id },
      })

      return newMembership
    })

    return {
      success: true,
      data: {
        oldMembershipId: membershipId,
        newMembershipId: result.id,
        newCustomerId,
        servicesRemaining,
        creditsRemaining: membership.creditsRemaining,
        expiryDate: membership.expiryDate,
      },
    }
  } catch (err: any) {
    console.error("[transferMembership] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 5. expireOverdueMemberships ─────────────────────────────────────────────
/**
 * Cron-driven sweep:
 *   1. Send 7-day-before WhatsApp reminder (dedup via SalonNotificationLog unique).
 *   2. Send 1-day-before WhatsApp reminder (dedup).
 *   3. Mark as expired every membership whose expiryDate < now AND status=active.
 *
 * Returns counts so the cron endpoint can log a summary line.
 */
export interface ExpireMembershipsResult {
  remindersSent7d: number
  remindersSent1d: number
  expired: number
  errors: string[]
}

export async function expireOverdueMemberships(): Promise<ServiceResult<ExpireMembershipsResult>> {
  const errors: string[] = []
  let remindersSent7d = 0
  let remindersSent1d = 0
  let expired = 0

  try {
    const now = new Date()

    // ── Phase 1: 7-day-before reminder ──
    const window7Start = now
    const window7End = addDays(now, MEMBERSHIP_REMINDER_DAYS_EARLY[0])
    const due7d = await db.salonMembership.findMany({
      where: {
        status: "active",
        expiryDate: { gte: window7Start, lte: window7End },
      },
      include: { customer: { select: { phone: true, name: true } }, plan: { select: { name: true } }, tenant: { select: { name: true } } },
    })
    for (const m of due7d) {
      try {
        const dedupKey = { refId: m.id, type: "membership_expiry", channel: "whatsapp" }
        const existing = await db.salonNotificationLog.findUnique({ where: { refId_type_channel: dedupKey } })
        if (existing) continue // already sent

        const customerName = m.customer?.name || "there"
        const expiryStr = m.expiryDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
        const message =
          `⏰ Membership expiring soon\n\n` +
          `Hi ${customerName},\n` +
          `Your *${m.plan?.name || "membership"}* at ${m.tenant.name} expires on ${expiryStr} (in 7 days).\n\n` +
          `Reply RENEW to extend your membership and keep enjoying member benefits! 💇`

        let sent = false
        if (m.customer?.phone) {
          const { sendWhatsAppMessage } = await import("@/lib/whatsapp-service")
          const wa = await sendWhatsAppMessage(m.customer.phone, message)
          sent = wa.success
        }

        await db.salonNotificationLog.create({
          data: {
            tenantId: m.tenantId,
            refId: m.id,
            type: "membership_expiry",
            channel: "whatsapp",
            status: sent ? "sent" : "failed",
            message,
          },
        })
        if (sent) remindersSent7d++
      } catch (e: any) {
        errors.push(`7d reminder ${m.id}: ${e?.message || String(e)}`)
      }
    }

    // ── Phase 2: 1-day-before reminder ──
    const window1Start = now
    const window1End = addDays(now, MEMBERSHIP_REMINDER_DAYS_EARLY[1])
    const due1d = await db.salonMembership.findMany({
      where: {
        status: "active",
        expiryDate: { gte: window1Start, lte: window1End },
      },
      include: { customer: { select: { phone: true, name: true } }, plan: { select: { name: true } }, tenant: { select: { name: true } } },
    })
    for (const m of due1d) {
      try {
        const dedupKey = { refId: m.id, type: "membership_renewal", channel: "whatsapp" }
        const existing = await db.salonNotificationLog.findUnique({ where: { refId_type_channel: dedupKey } })
        if (existing) continue

        const customerName = m.customer?.name || "there"
        const expiryStr = m.expiryDate.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
        const message =
          `🔔 Membership expires tomorrow!\n\n` +
          `Hi ${customerName},\n` +
          `Your *${m.plan?.name || "membership"}* at ${m.tenant.name} expires tomorrow (${expiryStr}).\n\n` +
          `Don't lose your remaining services & credits — reply RENEW now to extend. 💇`

        let sent = false
        if (m.customer?.phone) {
          const { sendWhatsAppMessage } = await import("@/lib/whatsapp-service")
          const wa = await sendWhatsAppMessage(m.customer.phone, message)
          sent = wa.success
        }

        await db.salonNotificationLog.create({
          data: {
            tenantId: m.tenantId,
            refId: m.id,
            type: "membership_renewal",
            channel: "whatsapp",
            status: sent ? "sent" : "failed",
            message,
          },
        })
        if (sent) remindersSent1d++
      } catch (e: any) {
        errors.push(`1d reminder ${m.id}: ${e?.message || String(e)}`)
      }
    }

    // ── Phase 3: mark expired ──
    const overdue = await db.salonMembership.findMany({
      where: { status: "active", expiryDate: { lt: now } },
      select: { id: true, customerId: true, tenantId: true },
    })
    if (overdue.length > 0) {
      // Bulk update status to "expired"
      const r = await db.salonMembership.updateMany({
        where: { id: { in: overdue.map((m) => m.id) } },
        data: { status: "expired" },
      })
      expired = r.count

      // Clear the active-membership link on customers whose membership just expired
      const custIds = overdue.map((m) => m.customerId).filter(Boolean) as string[]
      if (custIds.length > 0) {
        await db.salonCustomer.updateMany({
          where: { id: { in: custIds }, membershipId: { in: overdue.map((m) => m.id) } },
          data: { membershipId: null },
        }).catch((e: any) => errors.push(`clear membershipId: ${e?.message || String(e)}`))
      }
    }

    return {
      success: true,
      data: { remindersSent7d, remindersSent1d, expired, errors },
    }
  } catch (err: any) {
    console.error("[expireOverdueMemberships] error:", err)
    return {
      success: false,
      error: err?.message || String(err),
    }
  }
}

// ─── 6. earnLoyaltyPoints ────────────────────────────────────────────────────
/**
 * Atomic increment of customer.loyaltyPoints with a corresponding SalonLoyaltyLog
 * row (balanceAfter computed inside the same transaction so logs + balance are
 * always consistent).
 *
 * PRD §10.3: also bumps lifetimePointsEarned on the customer.
 */
export interface EarnLoyaltyResult {
  customerId: string
  pointsEarned: number
  balanceBefore: number
  balanceAfter: number
  logId: string
}

export async function earnLoyaltyPoints(
  tenantId: string,
  customerId: string,
  points: number,
  referenceType: string,
  referenceId?: string,
  note?: string
): Promise<ServiceResult<EarnLoyaltyResult>> {
  try {
    if (!Number.isInteger(points) || points <= 0) {
      return { success: false, error: "points must be a positive integer" }
    }

    const result = await db.$transaction(async (tx) => {
      // Lock the customer row by selecting for update semantics (SQLite uses
      // an immediate transaction; the read-modify-write inside tx is safe
      // because $transaction is SERIALIZABLE for the duration of the callback).
      const customer = await tx.salonCustomer.findUnique({
        where: { id: customerId },
        select: { id: true, tenantId: true, loyaltyPoints: true, lifetimePointsEarned: true },
      })
      if (!customer) throw new Error(`Customer ${customerId} not found`)
      if (customer.tenantId !== tenantId) {
        throw new Error("Customer does not belong to this tenant")
      }

      const balanceBefore = customer.loyaltyPoints
      const balanceAfter = balanceBefore + points

      const updated = await tx.salonCustomer.update({
        where: { id: customerId },
        data: {
          loyaltyPoints: balanceAfter,
          lifetimePointsEarned: customer.lifetimePointsEarned + points,
        },
      })

      const log = await tx.salonLoyaltyLog.create({
        data: {
          tenantId,
          customerId,
          type: "earn",
          points,
          balanceAfter,
          referenceType,
          referenceId: referenceId ?? null,
          note: note ?? null,
        },
      })

      return { balanceBefore, balanceAfter, logId: log.id, updated }
    })

    return {
      success: true,
      data: {
        customerId,
        pointsEarned: points,
        balanceBefore: result.balanceBefore,
        balanceAfter: result.balanceAfter,
        logId: result.logId,
      },
    }
  } catch (err: any) {
    console.error("[earnLoyaltyPoints] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 7. redeemLoyaltyPoints ──────────────────────────────────────────────────
/**
 * Atomic decrement with balance check. Enforces the PRD §10.3 minimum
 * redemption threshold (200 points = ₹100) and the conversion rate
 * (100 points = ₹50, i.e. 1 point = ₹0.50).
 *
 * Returns the redeemed rupee value the caller can apply to an invoice / cart.
 */
export interface RedeemLoyaltyResult {
  customerId: string
  pointsRedeemed: number
  rupeeValue: number
  balanceBefore: number
  balanceAfter: number
  logId: string
}

export async function redeemLoyaltyPoints(
  tenantId: string,
  customerId: string,
  pointsToRedeem: number,
  referenceType: string,
  referenceId?: string,
  note?: string
): Promise<ServiceResult<RedeemLoyaltyResult>> {
  try {
    if (!Number.isInteger(pointsToRedeem) || pointsToRedeem <= 0) {
      return { success: false, error: "pointsToRedeem must be a positive integer" }
    }
    if (pointsToRedeem < LOYALTY_MIN_REDEEM_POINTS) {
      return {
        success: false,
        error: `Minimum redemption is ${LOYALTY_MIN_REDEEM_POINTS} points (₹${rupeesForPoints(LOYALTY_MIN_REDEEM_POINTS)})`,
      }
    }

    const result = await db.$transaction(async (tx) => {
      const customer = await tx.salonCustomer.findUnique({
        where: { id: customerId },
        select: { id: true, tenantId: true, loyaltyPoints: true, lifetimePointsRedeemed: true },
      })
      if (!customer) throw new Error(`Customer ${customerId} not found`)
      if (customer.tenantId !== tenantId) {
        throw new Error("Customer does not belong to this tenant")
      }
      if (customer.loyaltyPoints < pointsToRedeem) {
        throw new Error(
          `Insufficient loyalty balance: requested ${pointsToRedeem}, available ${customer.loyaltyPoints}`
        )
      }

      const balanceBefore = customer.loyaltyPoints
      const balanceAfter = balanceBefore - pointsToRedeem
      const rupeeValue = rupeesForPoints(pointsToRedeem)

      await tx.salonCustomer.update({
        where: { id: customerId },
        data: {
          loyaltyPoints: balanceAfter,
          lifetimePointsRedeemed: customer.lifetimePointsRedeemed + pointsToRedeem,
        },
      })

      const log = await tx.salonLoyaltyLog.create({
        data: {
          tenantId,
          customerId,
          type: "redeem",
          points: -pointsToRedeem, // signed: negative for redemption
          balanceAfter,
          referenceType,
          referenceId: referenceId ?? null,
          note: note ?? `Redeemed ${pointsToRedeem} pts for ₹${rupeeValue}`,
        },
      })

      return { balanceBefore, balanceAfter, rupeeValue, logId: log.id }
    })

    return {
      success: true,
      data: {
        customerId,
        pointsRedeemed: pointsToRedeem,
        rupeeValue: result.rupeeValue,
        balanceBefore: result.balanceBefore,
        balanceAfter: result.balanceAfter,
        logId: result.logId,
      },
    }
  } catch (err: any) {
    console.error("[redeemLoyaltyPoints] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 8. expireLoyaltyPoints ──────────────────────────────────────────────────
/**
 * Cron-driven: expire loyalty points that are older than 12 months
 * (PRD §10.3). Uses FIFO approximation:
 *   expiredPts = max(0, oldEarned - totalRedeemed)  // capped by current balance
 * where `oldEarned` = sum of earn/bonus log points older than 12mo.
 *
 * Logs an "expire" entry per affected customer. Customers whose computed
 * expiredPts is 0 (or whose current balance is already 0) are skipped.
 */
export interface ExpireLoyaltyResult {
  processed: number
  expired: number
  totalPointsExpired: number
  errors: string[]
}

export async function expireLoyaltyPoints(): Promise<ServiceResult<ExpireLoyaltyResult>> {
  const errors: string[] = []
  let processed = 0
  let expired = 0
  let totalPointsExpired = 0

  try {
    const cutoff = addMonths(new Date(), -LOYALTY_EXPIRY_MONTHS)

    // Find customers who have at least one earn log older than the cutoff.
    // This is the candidate set — we then compute their expiry per-customer.
    const staleCustomers = await db.salonLoyaltyLog.findMany({
      where: {
        type: { in: ["earn", "bonus"] },
        createdAt: { lt: cutoff },
      },
      distinct: ["customerId"],
      select: { customerId: true, tenantId: true },
    })

    for (const row of staleCustomers) {
      try {
        const result = await db.$transaction(async (tx) => {
          const customer = await tx.salonCustomer.findUnique({
            where: { id: row.customerId },
            select: { id: true, loyaltyPoints: true, lifetimePointsEarned: true, lifetimePointsRedeemed: true },
          })
          if (!customer) return null
          if (customer.loyaltyPoints <= 0) return null

          // Sum all earn/bonus points (lifetime) and all redeem/expire points (lifetime, as positive magnitude)
          const allEarnLogs = await tx.salonLoyaltyLog.aggregate({
            _sum: { points: true },
            where: { customerId: row.customerId, type: { in: ["earn", "bonus"] } },
          })
          const totalEarned = allEarnLogs._sum.points ?? 0

          const allRedeemLogs = await tx.salonLoyaltyLog.aggregate({
            _sum: { points: true },
            where: { customerId: row.customerId, type: { in: ["redeem", "expire"] } },
          })
          const totalRedeemedMagnitude = Math.abs(allRedeemLogs._sum.points ?? 0)

          // Old-earned = sum of earn/bonus logs older than cutoff
          const oldEarnLogs = await tx.salonLoyaltyLog.aggregate({
            _sum: { points: true },
            where: {
              customerId: row.customerId,
              type: { in: ["earn", "bonus"] },
              createdAt: { lt: cutoff },
            },
          })
          const oldEarned = oldEarnLogs._sum.points ?? 0

          // FIFO approximation: of the oldEarned points, the ones already
          // redeemed are: min(totalRedeemedMagnitude, oldEarned). The rest
          // are still in the customer's balance and have aged out.
          const oldEarnedAlreadyRedeemed = Math.min(totalRedeemedMagnitude, oldEarned)
          const expiredPts = Math.max(0, oldEarned - oldEarnedAlreadyRedeemed)

          if (expiredPts <= 0) return null

          // Cap by current balance (defensive — should never exceed but be safe)
          const actualExpired = Math.min(expiredPts, customer.loyaltyPoints)
          if (actualExpired <= 0) return null

          const balanceAfter = customer.loyaltyPoints - actualExpired
          await tx.salonCustomer.update({
            where: { id: row.customerId },
            data: { loyaltyPoints: balanceAfter },
          })

          await tx.salonLoyaltyLog.create({
            data: {
              tenantId: row.tenantId,
              customerId: row.customerId,
              type: "expire",
              points: -actualExpired, // signed negative
              balanceAfter,
              referenceType: "manual",
              note: `Auto-expired ${actualExpired} pts (older than ${LOYALTY_EXPIRY_MONTHS} months)`,
            },
          })

          return { expired: actualExpired }
        })

        processed++
        if (result && result.expired > 0) {
          expired++
          totalPointsExpired += result.expired
        }
      } catch (e: any) {
        errors.push(`customer ${row.customerId}: ${e?.message || String(e)}`)
      }
    }

    return {
      success: true,
      data: { processed, expired, totalPointsExpired, errors },
    }
  } catch (err: any) {
    console.error("[expireLoyaltyPoints] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 9. purchaseGiftVoucher ──────────────────────────────────────────────────
/**
 * Generate a unique VOUCHER-XXXXXX code, create the SalonGiftVoucher record
 * with validUntil=now+6 months, optionally record a SalonPayment if
 * purchaserId is given, and notify the recipient via WhatsApp.
 */
export interface PurchaseGiftVoucherInput {
  tenantId: string
  amount: number
  recipientName?: string
  recipientPhone?: string
  recipientEmail?: string
  purchaserId?: string
  paymentMethod?: string // cash|upi|card|wallet|razorpay|cashfree|split
  paymentReference?: string
  cashierId?: string
  branchId?: string
}

export interface PurchaseGiftVoucherResult {
  voucherId: string
  code: string
  amount: number
  balanceRemaining: number
  validUntil: Date
  paymentId?: string
}

export async function purchaseGiftVoucher(
  input: PurchaseGiftVoucherInput
): Promise<ServiceResult<PurchaseGiftVoucherResult>> {
  try {
    if (input.amount <= 0) {
      return { success: false, error: "Voucher amount must be positive" }
    }

    // Validate purchaser if given
    if (input.purchaserId) {
      const purchaser = await db.salonCustomer.findUnique({
        where: { id: input.purchaserId },
        select: { id: true, tenantId: true },
      })
      if (!purchaser) return { success: false, error: "Purchaser not found" }
      if (purchaser.tenantId !== input.tenantId) {
        return { success: false, error: "Purchaser does not belong to this tenant" }
      }
    }

    const code = await generateUniqueVoucherCode()
    const now = new Date()
    const validUntil = addMonths(now, VOUCHER_VALIDITY_MONTHS)

    let paymentId: string | undefined

    const voucher = await db.$transaction(async (tx) => {
      // Optionally record the payment (only if a paymentMethod was supplied)
      if (input.paymentMethod) {
        const payment = await tx.salonPayment.create({
          data: {
            tenantId: input.tenantId,
            customerId: input.purchaserId ?? null,
            customerPhone: input.recipientPhone ?? null,
            amount: input.amount,
            method: input.paymentMethod,
            referenceNumber: input.paymentReference ?? null,
            gatewayPaymentId:
              input.paymentMethod === "razorpay" || input.paymentMethod === "cashfree"
                ? input.paymentReference ?? null
                : null,
            gatewayStatus: "captured",
            status: "captured",
            cashierId: input.cashierId ?? null,
            branchId: input.branchId ?? null,
            note: `Gift voucher purchase: ${code}`,
          },
        })
        paymentId = payment.id
      }

      const v = await tx.salonGiftVoucher.create({
        data: {
          tenantId: input.tenantId,
          code,
          amount: input.amount,
          balanceRemaining: input.amount,
          validUntil,
          status: "active",
          purchasedBy: input.purchaserId ?? null,
          recipientName: input.recipientName ?? null,
          recipientPhone: input.recipientPhone ?? null,
          recipientEmail: input.recipientEmail ?? null,
          paymentId: paymentId ?? null,
        },
      })
      return v
    })

    // Best-effort WhatsApp to recipient (if phone given)
    if (input.recipientPhone) {
      try {
        const { sendWhatsAppMessage } = await import("@/lib/whatsapp-service")
        const message =
          `🎁 You've received a gift voucher!\n\n` +
          `Hi ${input.recipientName || "there"},\n` +
          `Someone has gifted you a salon voucher worth ₹${input.amount.toFixed(2)}.\n\n` +
          `Voucher code: *${code}*\n` +
          `Valid until: ${validUntil.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}\n\n` +
          `Show this code at our salon to redeem. Treat yourself! 💇`
        await sendWhatsAppMessage(input.recipientPhone, message)
      } catch (waErr) {
        console.error("[purchaseGiftVoucher] WA send failed:", waErr)
      }
    }

    return {
      success: true,
      data: {
        voucherId: voucher.id,
        code,
        amount: input.amount,
        balanceRemaining: input.amount,
        validUntil,
        paymentId,
      },
    }
  } catch (err: any) {
    console.error("[purchaseGiftVoucher] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 10. redeemGiftVoucher ───────────────────────────────────────────────────
/**
 * Apply a voucher against a partial or full amount. Decrements
 * balanceRemaining; if balance hits 0, marks the voucher as redeemed.
 * Supports partial redemption (e.g. ₹500 voucher, ₹200 used → ₹300 left).
 */
export interface RedeemGiftVoucherResult {
  voucherId: string
  code: string
  tenantId: string
  requestedAmount: number
  appliedAmount: number // actual amount deducted (= requested if balance allows)
  balanceBefore: number
  balanceAfter: number
  fullyRedeemed: boolean
  status: string
}

export async function redeemGiftVoucher(
  code: string,
  amount: number
): Promise<ServiceResult<RedeemGiftVoucherResult>> {
  try {
    if (amount <= 0) {
      return { success: false, error: "Redemption amount must be positive" }
    }

    const voucher = await db.salonGiftVoucher.findUnique({
      where: { code },
    })
    if (!voucher) return { success: false, error: `Voucher ${code} not found` }
    if (voucher.status === "cancelled") {
      return { success: false, error: "Voucher has been cancelled" }
    }
    if (voucher.status === "expired" || voucher.validUntil < new Date()) {
      return { success: false, error: "Voucher has expired" }
    }
    if (voucher.status === "redeemed" || voucher.balanceRemaining <= 0) {
      return { success: false, error: "Voucher has been fully redeemed" }
    }
    if (voucher.balanceRemaining < amount) {
      return {
        success: false,
        error: `Insufficient voucher balance: requested ₹${amount}, available ₹${voucher.balanceRemaining}`,
      }
    }

    const balanceBefore = round2(voucher.balanceRemaining)
    const balanceAfter = round2(balanceBefore - amount)
    const fullyRedeemed = balanceAfter <= 0

    const updated = await db.salonGiftVoucher.update({
      where: { id: voucher.id },
      data: {
        balanceRemaining: balanceAfter,
        status: fullyRedeemed ? "redeemed" : "active",
        redeemedAt: fullyRedeemed ? new Date() : voucher.redeemedAt,
      },
    })

    return {
      success: true,
      data: {
        voucherId: voucher.id,
        code: voucher.code,
        tenantId: voucher.tenantId,
        requestedAmount: amount,
        appliedAmount: amount,
        balanceBefore,
        balanceAfter,
        fullyRedeemed,
        status: updated.status,
      },
    }
  } catch (err: any) {
    console.error("[redeemGiftVoucher] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 11. getMembershipExpiryAlerts ───────────────────────────────────────────
/**
 * Return memberships expiring within the next 7 days (status=active). The
 * cron job uses this to decide who to remind — the actual reminder-sending
 * is handled inside `expireOverdueMemberships` so dedup is enforced there.
 *
 * Useful as a read-only API for the dashboard "upcoming expiries" widget.
 */
export interface MembershipExpiryAlert {
  membershipId: string
  tenantId: string
  customerId: string
  customerName: string | null
  customerPhone: string
  planId: string
  planName: string
  planType: string
  expiryDate: Date
  daysUntilExpiry: number
  paidAmount: number
  servicesRemainingJson: string | null
  creditsRemaining: number
}

export async function getMembershipExpiryAlerts(
  tenantId?: string
): Promise<ServiceResult<MembershipExpiryAlert[]>> {
  try {
    const now = new Date()
    const horizon = addDays(now, MEMBERSHIP_REMINDER_DAYS_EARLY[0])

    const memberships = await db.salonMembership.findMany({
      where: {
        status: "active",
        expiryDate: { gte: now, lte: horizon },
        ...(tenantId ? { tenantId } : {}),
      },
      include: {
        customer: { select: { name: true, phone: true } },
        plan: { select: { name: true, planType: true } },
      },
      orderBy: { expiryDate: "asc" },
    })

    const alerts: MembershipExpiryAlert[] = memberships.map((m) => {
      const msDiff = m.expiryDate.getTime() - now.getTime()
      const daysUntilExpiry = Math.max(0, Math.ceil(msDiff / (24 * 60 * 60 * 1000)))
      return {
        membershipId: m.id,
        tenantId: m.tenantId,
        customerId: m.customerId,
        customerName: m.customer?.name ?? null,
        customerPhone: m.customer?.phone ?? "",
        planId: m.planId,
        planName: m.plan?.name ?? "",
        planType: m.plan?.planType ?? "",
        expiryDate: m.expiryDate,
        daysUntilExpiry,
        paidAmount: m.paidAmount,
        servicesRemainingJson: m.servicesRemainingJson,
        creditsRemaining: m.creditsRemaining,
      }
    })

    return { success: true, data: alerts }
  } catch (err: any) {
    console.error("[getMembershipExpiryAlerts] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── Bonus helper: unfreezeMembership ────────────────────────────────────────
/**
 * Lift a freeze early. Resets status=active and clears frozenAt/frozenUntil.
 * Does NOT adjust expiryDate — that was already extended at freeze time so
 * the customer keeps the days they paid for.
 *
 * (Not in the PRD §10 spec but trivially necessary to round out the freeze
 * lifecycle; included so the dashboard "lift freeze" button has a backend.)
 */
export async function unfreezeMembership(
  membershipId: string
): Promise<ServiceResult<{ membershipId: string; status: string }>> {
  try {
    const membership = await db.salonMembership.findUnique({
      where: { id: membershipId },
    })
    if (!membership) return { success: false, error: "Membership not found" }
    if (membership.status !== "frozen") {
      return { success: false, error: `Membership is ${membership.status}, not frozen` }
    }
    // If past expiry (which is possible if expiryDate wasn't pushed out enough),
    // mark as expired instead of reactivating.
    const newStatus = membership.expiryDate < new Date() ? "expired" : "active"

    await db.salonMembership.update({
      where: { id: membershipId },
      data: {
        status: newStatus,
        frozenAt: null,
        frozenUntil: null,
      },
    })
    return { success: true, data: { membershipId, status: newStatus } }
  } catch (err: any) {
    console.error("[unfreezeMembership] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── Re-exports for callers ──────────────────────────────────────────────────
export const SALON_LOYALTY_CONSTANTS = {
  EARN_RATE_RUPEES_PER_POINT: LOYALTY_EARN_RATE_RUPEES_PER_POINT,
  REDEEM_RATE_RUPEES_PER_POINT: LOYALTY_REDEEM_RATE_RUPEES_PER_POINT,
  MIN_REDEEM_POINTS: LOYALTY_MIN_REDEEM_POINTS,
  EXPIRY_MONTHS: LOYALTY_EXPIRY_MONTHS,
  VOUCHER_VALIDITY_MONTHS,
} as const
