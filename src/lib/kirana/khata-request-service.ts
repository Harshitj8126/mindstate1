// ─────────────────────────────────────────────────────────────────────────────
// Khata Phase 1A — Online Khata Request/Approval Service
// ─────────────────────────────────────────────────────────────────────────────
// Manages the customer→owner khata request/approve/reject flow for the ASSET
// online marketplace. Customers (AssetConsumer / walk-in kirana customers)
// request a khata; the shop owner reviews + approves (with a credit limit) or
// rejects (with a reason). On approval, Customer.khaataStatus flips to "active"
// + Customer.creditLimit is set — enabling the customer to choose "Khata" as
// a payment method for online orders via R1 + storefront checkout.
//
// Companion files:
//   - schema.prisma → KhataRequest, KhataBill, Customer.khaataStatus,
//     Tenant.khaataEnabled, CustomerLedgerEntry.idempotencyKey
//   - API routes under src/app/api/v1/kirana/khata/*
//   - kirana-tab.tsx "Khata" sub-tab → Pending Requests panel
//   - Phase 1B will add online checkout + R1 "Khata" payment button
//   - Phase 2 will add monthly billing cycle
//   - Phase 3 will add analytics + segments
//
// Critical Do Not (from PRD §8 + Phase 1A prompt):
//   1. Do NOT allow khata for non-retail tenants. Gate on businessType==="retail".
//   2. Do NOT allow khata requests if tenant.khaataEnabled is false.
//   3. Do NOT create duplicate KhataRequest rows — check for pending/approved first.
//   4. Do NOT set creditLimit to 0 on approval — enforce a minimum of ₹500.
//   5. Do NOT break existing kirana-customer-ledger.ts or kirana-tab.tsx.
//   6. Do NOT charge interest on khata (cultural norm — convenience, not loan).

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type KhataStatus = "none" | "active" | "suspended" | "overdue"
export type KhataRequestStatus = "pending" | "approved" | "rejected"

export interface RequestKhataInput {
  tenantId: string
  customerId: string
  customerPhone: string
  customerName: string
  requestedLimit: number
}

export interface KhataRequestRow {
  id: string
  tenantId: string
  customerId: string
  customerPhone: string
  customerName: string
  requestedLimit: number
  approvedLimit: number | null
  status: KhataRequestStatus
  rejectionReason: string | null
  approvedBy: string | null
  approvedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface ApproveKhataInput {
  tenantId: string
  requestId: string
  approvedLimit: number
  approvedBy: string
}

export interface RejectKhataInput {
  tenantId: string
  requestId: string
  rejectionReason?: string
}

export interface SuspendKhataInput {
  tenantId: string
  customerId: string
  reason: string
}

export interface KhataStatusResult {
  status: KhataStatus
  khaataBalance: number
  creditLimit: number
  availableCredit: number
  // Indicates whether the tenant has the khata feature enabled at all
  // (gates the "request khata" CTA in the customer-facing UI).
  khaataEnabled: boolean
}

// ─── Constants ────────────────────────────────────────────────────────────────

// Per PRD §1.3 #2: online khata enforces a ₹500 minimum (prevents trivial
// credit) + ₹50,000 maximum (prevents abuse). The shop owner can still set
// higher limits for POS-only khaata via the existing customer-edit flow —
// these limits only apply to online khata approved via the KhataRequest flow.
export const MIN_ONLINE_KHATA_LIMIT = 500
export const MAX_ONLINE_KHATA_LIMIT = 50000

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns the tenant's khaata config + business type. Throws if the tenant
 * is not a retail (kirana) business or has not enabled the khata feature.
 *
 * Used by requestKhata + approveKhataRequest to enforce the dual gate from
 * PRD §8 rules 1 + 2.
 */
async function assertKhataEnabledForTenant(tenantId: string): Promise<{
  name: string
  whatsappNumber: string | null
  ownerPhone: string | null
}> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      name: true,
      businessType: true,
      khaataEnabled: true,
      whatsappNumber: true,
      ownerPhone: true,
    },
  })
  if (!tenant) {
    throw new Error(`Tenant ${tenantId} not found`)
  }
  // Critical Do Not #1: khata is retail-only.
  if (tenant.businessType !== "retail") {
    throw new Error(
      `Khata is only available for retail (kirana) businesses. This tenant's businessType is "${tenant.businessType}".`
    )
  }
  // Critical Do Not #2: tenant must have explicitly enabled khata.
  if (!tenant.khaataEnabled) {
    throw new Error(
      `Khata is not enabled for this tenant. The shop owner must enable it from the dashboard before customers can request a khata.`
    )
  }
  return {
    name: tenant.name,
    whatsappNumber: tenant.whatsappNumber,
    ownerPhone: tenant.ownerPhone,
  }
}

/**
 * Format a rupee amount for human-readable WhatsApp messages. Uses Indian
 * number formatting (lakh/crore) + the ₹ symbol.
 */
function formatINR(amount: number): string {
  return `₹${amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

// ─── 1. requestKhata ──────────────────────────────────────────────────────────

/**
 * Customer-initiated khata request. Creates a KhataRequest row with
 * status="pending". The shop owner reviews it from the dashboard.
 *
 * Gates (enforced in order):
 *   1. tenant.khaataEnabled must be true (Critical Do Not #2)
 *   2. tenant.businessType must be "retail" (Critical Do Not #1)
 *   3. requestedLimit must be ≥ MIN_ONLINE_KHATA_LIMIT (₹500) and
 *      ≤ MAX_ONLINE_KHATA_LIMIT (₹50,000) — see PRD §1.3 #2
 *   4. The customer must exist + belong to this tenant
 *   5. The customer must NOT already have an active khata (khaataStatus="active")
 *      — that would be redundant
 *   6. The customer must NOT already have a pending or approved KhataRequest
 *      — Critical Do Not #3 (no duplicate requests)
 *
 * On success: creates a KhataRequest row, returns it. The shop owner is
 * notified via the dashboard's "Pending Requests" sub-tab (no WhatsApp
 * notification to the owner in Phase 1A — that's a future enhancement).
 */
export async function requestKhata(input: RequestKhataInput): Promise<KhataRequestRow> {
  // Validate requestedLimit range (fail fast — before any DB calls).
  if (!Number.isFinite(input.requestedLimit) || input.requestedLimit <= 0) {
    throw new Error("requestedLimit must be a positive number")
  }
  if (input.requestedLimit < MIN_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `requestedLimit must be at least ${formatINR(MIN_ONLINE_KHATA_LIMIT)} for online khata`
    )
  }
  if (input.requestedLimit > MAX_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `requestedLimit cannot exceed ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata`
    )
  }

  // Gate 1 + 2: tenant must be retail + have khata enabled.
  await assertKhataEnabledForTenant(input.tenantId)

  // Gate 4: customer must exist + belong to this tenant. Use the existing
  // Customer row's phone/name if the caller provided empty values (so we
  // always have authoritative contact info on the KhataRequest).
  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { id: true, name: true, phone: true, khaataStatus: true },
  })
  if (!customer) {
    throw new Error(
      `Customer ${input.customerId} not found for tenant ${input.tenantId}`
    )
  }

  // Gate 5: customer with an active khata cannot request a new one.
  if (customer.khaataStatus === "active") {
    throw new Error(
      `Customer already has an active khata (khaataStatus="active"). Use the dashboard to adjust the credit limit instead.`
    )
  }

  // Gate 6: no duplicate pending or approved requests. (A rejected request
  // does NOT block a new request — the customer can re-apply after a rejection.)
  const existing = await db.khataRequest.findFirst({
    where: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      status: { in: ["pending", "approved"] },
    },
    select: { id: true, status: true },
  })
  if (existing) {
    throw new Error(
      existing.status === "pending"
        ? `Customer already has a pending khata request (id: ${existing.id}). Wait for the shop owner to review it.`
        : `Customer already has an approved khata. Use the dashboard to adjust the credit limit instead.`
    )
  }

  // All gates passed — create the KhataRequest row. Prefer the caller's
  // phone/name if provided (allows AssetConsumer with a different display
  // name); fall back to the Customer row's authoritative values.
  const customerPhone = input.customerPhone || customer.phone || ""
  const customerName = input.customerName || customer.name || ""
  if (!customerPhone) {
    throw new Error("customerPhone is required (the customer must have a WhatsApp number to receive the approval notification)")
  }

  const request = await db.khataRequest.create({
    data: {
      tenantId: input.tenantId,
      customerId: input.customerId,
      customerPhone,
      customerName,
      requestedLimit: input.requestedLimit,
      status: "pending",
    },
  })

  return request as KhataRequestRow
}

// ─── 2. approveKhataRequest ───────────────────────────────────────────────────

/**
 * Owner-approval flow. Updates the KhataRequest row to status="approved" with
 * the approved credit limit + sets Customer.khaataStatus="active",
 * Customer.creditLimit=approvedLimit, Customer.khaataActivatedAt=now. Then
 * sends a WhatsApp notification to the customer confirming the approval.
 *
 * Gates:
 *   1. The request must exist + belong to this tenant
 *   2. The request status must be "pending" (cannot approve an already-
 *      approved or rejected request)
 *   3. approvedLimit must be ≥ MIN_ONLINE_KHATA_LIMIT (₹500) — Critical Do Not #4
 *   4. approvedLimit must be ≤ MAX_ONLINE_KHATA_LIMIT (₹50,000)
 *
 * Returns the updated KhataRequest row + the new customer state. WhatsApp
 * delivery failures are logged but DO NOT roll back the approval — the
 * customer can still see the approval via the dashboard + their next order
 * attempt will see khaataStatus="active".
 */
export async function approveKhataRequest(
  input: ApproveKhataInput
): Promise<{ request: KhataRequestRow; customerStatus: KhataStatusResult }> {
  // Validate approvedLimit range.
  if (!Number.isFinite(input.approvedLimit) || input.approvedLimit <= 0) {
    throw new Error("approvedLimit must be a positive number")
  }
  // Critical Do Not #4: enforce ₹500 minimum.
  if (input.approvedLimit < MIN_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `approvedLimit must be at least ${formatINR(MIN_ONLINE_KHATA_LIMIT)} (Critical Do Not #4 — do not set creditLimit to 0 or below the minimum)`
    )
  }
  if (input.approvedLimit > MAX_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `approvedLimit cannot exceed ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata`
    )
  }

  // Load the request (with tenant for the WhatsApp sender info).
  const request = await db.khataRequest.findUnique({
    where: { id: input.requestId },
    include: {
      tenant: { select: { name: true, businessType: true, khaataEnabled: true } },
    },
  })
  if (!request || request.tenantId !== input.tenantId) {
    throw new Error(`KhataRequest ${input.requestId} not found for tenant ${input.tenantId}`)
  }

  // Defense-in-depth: even though requestKhata already gates on retail +
  // khaataEnabled, an owner could theoretically flip the toggle off between
  // the request being created + approved. Re-check here.
  if (request.tenant.businessType !== "retail") {
    throw new Error("Khata is only available for retail (kirana) businesses")
  }
  if (!request.tenant.khaataEnabled) {
    throw new Error("Khata is not enabled for this tenant")
  }

  if (request.status !== "pending") {
    throw new Error(
      `Cannot approve a khata request that is already status="${request.status}" (only pending requests can be approved)`
    )
  }

  // Atomic: update the KhataRequest + Customer in a single transaction so we
  // can't end up with an approved request + a non-active customer.
  const now = new Date()
  const [updatedRequest, updatedCustomer] = await db.$transaction([
    db.khataRequest.update({
      where: { id: input.requestId },
      data: {
        status: "approved",
        approvedLimit: input.approvedLimit,
        approvedBy: input.approvedBy,
        approvedAt: now,
      },
    }),
    db.customer.update({
      where: { id: request.customerId },
      data: {
        creditLimit: input.approvedLimit,
        khaataStatus: "active",
        khaataActivatedAt: now,
        // Clear any prior suspension metadata (e.g. if the customer was
        // previously suspended + we're re-activating via a new request).
        khaataSuspendedAt: null,
        khaataSuspendedReason: null,
      },
    }),
  ])

  // Send WhatsApp notification. Best-effort: log failure but don't roll back.
  try {
    const message =
      `✅ Your khata with ${request.tenant.name} is approved!\n\n` +
      `Credit limit: ${formatINR(input.approvedLimit)}/month\n` +
      `You can now order groceries on khata via WhatsApp.\n\n` +
      `Thank you for your trust. 🙏`
    await sendMessage(request.customerPhone, message)
  } catch (err) {
    console.error(
      `[khata] approveKhataRequest: WhatsApp notification failed for customer ${request.customerId}:`,
      err
    )
  }

  return {
    request: updatedRequest as KhataRequestRow,
    customerStatus: {
      status: updatedCustomer.khaataStatus as KhataStatus,
      khaataBalance: updatedCustomer.khaataBalance,
      creditLimit: updatedCustomer.creditLimit,
      availableCredit: Math.max(
        0,
        updatedCustomer.creditLimit - updatedCustomer.khaataBalance
      ),
      khaataEnabled: request.tenant.khaataEnabled,
    },
  }
}

// ─── 3. rejectKhataRequest ───────────────────────────────────────────────────

/**
 * Owner-rejection flow. Updates the KhataRequest row to status="rejected"
 * with an optional reason. Sends a WhatsApp notification to the customer.
 *
 * A rejected request does NOT modify the Customer row — the customer keeps
 * their existing khaataStatus (likely "none"). They can submit a new
 * KhataRequest after a rejection (gate 6 in requestKhata only blocks
 * pending/approved duplicates, not rejected ones).
 */
export async function rejectKhataRequest(
  input: RejectKhataInput
): Promise<KhataRequestRow> {
  const request = await db.khataRequest.findUnique({
    where: { id: input.requestId },
    include: { tenant: { select: { name: true } } },
  })
  if (!request || request.tenantId !== input.tenantId) {
    throw new Error(`KhataRequest ${input.requestId} not found for tenant ${input.tenantId}`)
  }
  if (request.status !== "pending") {
    throw new Error(
      `Cannot reject a khata request that is already status="${request.status}" (only pending requests can be rejected)`
    )
  }

  const updated = await db.khataRequest.update({
    where: { id: input.requestId },
    data: {
      status: "rejected",
      rejectionReason: input.rejectionReason ?? null,
    },
  })

  // Send WhatsApp notification. Best-effort.
  try {
    const reasonSuffix = input.rejectionReason
      ? `\n\nReason: ${input.rejectionReason}`
      : ""
    const message =
      `Your khata request with ${request.tenant.name} was not approved at this time.` +
      `${reasonSuffix}\n\n` +
      `You can still order via UPI or Cash on Delivery. Reply with "order" to start a new order.`
    await sendMessage(request.customerPhone, message)
  } catch (err) {
    console.error(
      `[khata] rejectKhataRequest: WhatsApp notification failed for customer ${request.customerId}:`,
      err
    )
  }

  return updated as KhataRequestRow
}

// ─── 4. suspendKhata ──────────────────────────────────────────────────────────

/**
 * Owner-initiated suspension. Flips Customer.khaataStatus from "active" to
 * "suspended" + records the reason. A suspended customer CANNOT choose
 * "Khata" as a payment method for new online orders (Phase 1B will enforce
 * this in the checkout flow). The customer's outstanding khaataBalance is
 * preserved (they still owe the money — they just can't add more).
 *
 * Note: this does NOT touch any KhataRequest row. The KhataRequest is an
 * audit-trail of the approval decision; the Customer.khaataStatus is the
 * live state.
 *
 * The owner can reactivate via reactivateKhata.
 */
export async function suspendKhata(input: SuspendKhataInput): Promise<KhataStatusResult> {
  if (!input.reason || input.reason.trim().length === 0) {
    throw new Error("A suspension reason is required (the customer should know why their khata was suspended)")
  }

  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { id: true, khaataStatus: true, khaataBalance: true, creditLimit: true },
  })
  if (!customer) {
    throw new Error(`Customer ${input.customerId} not found for tenant ${input.tenantId}`)
  }
  if (customer.khaataStatus === "none") {
    throw new Error(
      "Cannot suspend a customer who has no active khata (khaataStatus is 'none')"
    )
  }
  if (customer.khaataStatus === "suspended") {
    throw new Error("Customer's khata is already suspended")
  }

  const now = new Date()
  const updated = await db.customer.update({
    where: { id: input.customerId },
    data: {
      khaataStatus: "suspended",
      khaataSuspendedAt: now,
      khaataSuspendedReason: input.reason.trim(),
    },
    select: {
      khaataStatus: true,
      khaataBalance: true,
      creditLimit: true,
    },
  })

  return {
    status: updated.khaataStatus as KhataStatus,
    khaataBalance: updated.khaataBalance,
    creditLimit: updated.creditLimit,
    availableCredit: Math.max(0, updated.creditLimit - updated.khaataBalance),
    khaataEnabled: true, // (we wouldn't have reached here if it were disabled)
  }
}

// ─── 5. reactivateKhata ───────────────────────────────────────────────────────

/**
 * Owner-initiated reactivation. Flips Customer.khaataStatus from "suspended"
 * back to "active" + clears the suspension metadata. The customer's
 * outstanding khaataBalance + creditLimit are preserved as-is.
 *
 * Use case: the customer settled their overdue balance + the owner wants to
 * let them order on khata again.
 */
export async function reactivateKhata(input: {
  tenantId: string
  customerId: string
}): Promise<KhataStatusResult> {
  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { id: true, khaataStatus: true, khaataBalance: true, creditLimit: true },
  })
  if (!customer) {
    throw new Error(`Customer ${input.customerId} not found for tenant ${input.tenantId}`)
  }
  if (customer.khaataStatus !== "suspended") {
    throw new Error(
      `Cannot reactivate a customer whose khata is not suspended (current status: "${customer.khaataStatus}")`
    )
  }

  const updated = await db.customer.update({
    where: { id: input.customerId },
    data: {
      khaataStatus: "active",
      khaataSuspendedAt: null,
      khaataSuspendedReason: null,
    },
    select: {
      khaataStatus: true,
      khaataBalance: true,
      creditLimit: true,
    },
  })

  return {
    status: updated.khaataStatus as KhataStatus,
    khaataBalance: updated.khaataBalance,
    creditLimit: updated.creditLimit,
    availableCredit: Math.max(0, updated.creditLimit - updated.khaataBalance),
    khaataEnabled: true,
  }
}

// ─── 6. listPendingRequests ──────────────────────────────────────────────────

/**
 * Returns all pending KhataRequest rows for a tenant, sorted by createdAt asc
 * (oldest first — so the owner reviews the longest-waiting customer first).
 *
 * Used by the dashboard's "Pending Requests" sub-tab.
 */
export async function listPendingRequests(
  tenantId: string
): Promise<KhataRequestRow[]> {
  const requests = await db.khataRequest.findMany({
    where: { tenantId, status: "pending" },
    orderBy: { createdAt: "asc" },
  })
  return requests as KhataRequestRow[]
}

// ─── 7. getKhataStatus ────────────────────────────────────────────────────────

/**
 * Returns the customer's current khata state. Used by:
 *   - The customer-facing R1 chatbot ("what's my khata balance?")
 *   - The checkout flow (decide whether to show the "Khata" payment button)
 *   - The dashboard (customer detail panel)
 *
 * Note: this function returns the state WITHOUT throwing if the tenant has
 * khaata disabled — it just returns khaataEnabled=false so the caller can
 * hide the khata-related UI. (Other functions like requestKhata throw, but
 * this read-only function is intentionally permissive so a customer can
 * always ask "what's my khata status?" without erroring out.)
 */
export async function getKhataStatus(input: {
  tenantId: string
  customerId: string
}): Promise<KhataStatusResult> {
  const [tenant, customer] = await Promise.all([
    db.tenant.findUnique({
      where: { id: input.tenantId },
      select: { khaataEnabled: true, businessType: true },
    }),
    db.customer.findFirst({
      where: { id: input.customerId, tenantId: input.tenantId },
      select: { khaataStatus: true, khaataBalance: true, creditLimit: true },
    }),
  ])

  // If the customer doesn't exist, return a "none" state (the caller can
  // decide whether to surface that as an error).
  if (!customer) {
    return {
      status: "none",
      khaataBalance: 0,
      creditLimit: 0,
      availableCredit: 0,
      khaataEnabled: tenant?.khaataEnabled === true && tenant?.businessType === "retail",
    }
  }

  return {
    status: customer.khaataStatus as KhataStatus,
    khaataBalance: customer.khaataBalance,
    creditLimit: customer.creditLimit,
    availableCredit: Math.max(0, customer.creditLimit - customer.khaataBalance),
    khaataEnabled: tenant?.khaataEnabled === true && tenant?.businessType === "retail",
  }
}

// ─── 8. listKhataHolders (Phase 1B) ──────────────────────────────────────────

export interface KhataHolderRow {
  id: string
  name: string | null
  phone: string | null
  khaataStatus: KhataStatus
  khaataBalance: number
  creditLimit: number
  availableCredit: number
  utilizationPercent: number // 0-100 (0 if creditLimit is 0 / unlimited)
  khaataActivatedAt: Date | null
  khaataSuspendedAt: Date | null
  khaataSuspendedReason: string | null
  lastOrderAt: Date | null
  lastVisitAt: Date | null
  createdAt: Date
}

/**
 * Returns all customers with khaataStatus != "none" (active / suspended /
 * overdue) for the tenant. Used by the dashboard's "Khata Holders" sub-tab.
 *
 * Sorted by khaataBalance DESC (the largest outstanding first — so the
 * owner sees the highest-risk customers at the top).
 *
 * Includes a computed `utilizationPercent` (khaataBalance / creditLimit * 100)
 * for the dashboard's utilization bar. A creditLimit of 0 (unlimited) yields
 * utilizationPercent=0.
 */
export async function listKhataHolders(tenantId: string): Promise<KhataHolderRow[]> {
  const customers = await db.customer.findMany({
    where: {
      tenantId,
      khaataStatus: { not: "none" },
    },
    select: {
      id: true,
      name: true,
      phone: true,
      khaataStatus: true,
      khaataBalance: true,
      creditLimit: true,
      khaataActivatedAt: true,
      khaataSuspendedAt: true,
      khaataSuspendedReason: true,
      lastOrderAt: true,
      lastVisitAt: true,
      createdAt: true,
    },
    orderBy: { khaataBalance: "desc" },
  })
  return customers.map((c) => ({
    ...c,
    khaataStatus: c.khaataStatus as KhataStatus,
    availableCredit: Math.max(0, c.creditLimit - c.khaataBalance),
    utilizationPercent:
      c.creditLimit > 0
        ? Math.min(100, Math.round((c.khaataBalance / c.creditLimit) * 100))
        : 0,
  }))
}

// ─── 9. getKhataHolderDetail (Phase 1B) ──────────────────────────────────────

export interface KhataHolderDetail {
  customer: KhataHolderRow
  // Last 50 ledger entries (most recent first) — the audit trail.
  ledger: Array<{
    id: string
    type: string
    amount: number
    balanceBefore: number
    balanceAfter: number
    paymentMethod: string | null
    referenceType: string | null
    referenceId: string | null
    description: string | null
    createdAt: Date
  }>
  // Last 12 monthly bills (most recent first) — populated by Phase 2's
  // monthly billing cron. Empty until Phase 2 ships.
  bills: Array<{
    id: string
    billNumber: string
    billingPeriod: string
    openingBalance: number
    totalPurchases: number
    totalPayments: number
    closingBalance: number
    creditLimit: number
    availableCredit: number
    status: string
    sentAt: Date
    paidAt: Date | null
  }>
}

/**
 * Returns the full detail for a single khata holder: the customer row +
 * the last 50 ledger entries + the last 12 monthly bills. Used by the
 * dashboard's holder-detail drawer.
 *
 * Throws if the customer doesn't exist or doesn't belong to this tenant.
 * Does NOT throw if the customer's khaataStatus is "none" — the caller may
 * want to show a holder's historical ledger even after they've been
 * deactivated (a future enhancement).
 */
export async function getKhataHolderDetail(
  tenantId: string,
  customerId: string
): Promise<KhataHolderDetail> {
  const customer = await db.customer.findFirst({
    where: { id: customerId, tenantId },
    select: {
      id: true,
      name: true,
      phone: true,
      khaataStatus: true,
      khaataBalance: true,
      creditLimit: true,
      khaataActivatedAt: true,
      khaataSuspendedAt: true,
      khaataSuspendedReason: true,
      lastOrderAt: true,
      lastVisitAt: true,
      createdAt: true,
    },
  })
  if (!customer) {
    throw new Error(`Customer ${customerId} not found for tenant ${tenantId}`)
  }

  const [ledger, bills] = await Promise.all([
    db.customerLedgerEntry.findMany({
      where: { tenantId, customerId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        type: true,
        amount: true,
        balanceBefore: true,
        balanceAfter: true,
        paymentMethod: true,
        referenceType: true,
        referenceId: true,
        description: true,
        createdAt: true,
      },
    }),
    db.khataBill.findMany({
      where: { tenantId, customerId },
      orderBy: { billingPeriod: "desc" },
      take: 12,
      select: {
        id: true,
        billNumber: true,
        billingPeriod: true,
        openingBalance: true,
        totalPurchases: true,
        totalPayments: true,
        closingBalance: true,
        creditLimit: true,
        availableCredit: true,
        status: true,
        sentAt: true,
        paidAt: true,
      },
    }),
  ])

  return {
    customer: {
      ...customer,
      khaataStatus: customer.khaataStatus as KhataStatus,
      availableCredit: Math.max(0, customer.creditLimit - customer.khaataBalance),
      utilizationPercent:
        customer.creditLimit > 0
          ? Math.min(100, Math.round((customer.khaataBalance / customer.creditLimit) * 100))
          : 0,
    },
    ledger,
    bills,
  }
}

// ─── 10. updateKhataCreditLimit (Phase 1B) ───────────────────────────────────

/**
 * Updates a khata holder's creditLimit. Used by the dashboard's "Edit
 * Credit Limit" action on the holder-detail drawer.
 *
 * Gates:
 *   - The customer must exist + belong to this tenant.
 *   - The customer's khaataStatus must NOT be "none" (you can't set a
 *     credit limit on a customer who doesn't have a khata at all — they
 *     need to go through the request/approve flow first).
 *   - The new creditLimit must be ≥ MIN_ONLINE_KHATA_LIMIT (₹500) and
 *     ≤ MAX_ONLINE_KHATA_LIMIT (₹50,000). The lower bound prevents
 *     accidentally locking the customer out of their khata; the upper
 *     bound matches the Phase 1A approval-flow limit.
 *   - The new creditLimit must NOT be less than the customer's current
 *     khaataBalance (otherwise the customer would immediately be over
 *     their limit + unable to place new orders until they settle).
 *
 * Returns the updated KhataStatusResult.
 */
export async function updateKhataCreditLimit(input: {
  tenantId: string
  customerId: string
  creditLimit: number
}): Promise<KhataStatusResult> {
  if (!Number.isFinite(input.creditLimit) || input.creditLimit <= 0) {
    throw new Error("creditLimit must be a positive number")
  }
  if (input.creditLimit < MIN_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `creditLimit must be at least ${formatINR(MIN_ONLINE_KHATA_LIMIT)} for online khata`
    )
  }
  if (input.creditLimit > MAX_ONLINE_KHATA_LIMIT) {
    throw new Error(
      `creditLimit cannot exceed ${formatINR(MAX_ONLINE_KHATA_LIMIT)} for online khata`
    )
  }

  const customer = await db.customer.findFirst({
    where: { id: input.customerId, tenantId: input.tenantId },
    select: { id: true, khaataStatus: true, khaataBalance: true, creditLimit: true },
  })
  if (!customer) {
    throw new Error(`Customer ${input.customerId} not found for tenant ${input.tenantId}`)
  }
  if (customer.khaataStatus === "none") {
    throw new Error(
      "Cannot update credit limit on a customer with no active khata (khaataStatus is 'none'). Approve a khata request first."
    )
  }
  if (input.creditLimit < customer.khaataBalance) {
    throw new Error(
      `creditLimit (₹${input.creditLimit.toFixed(2)}) cannot be less than the current outstanding balance (₹${customer.khaataBalance.toFixed(2)}). The customer would immediately be over their limit.`
    )
  }

  const updated = await db.customer.update({
    where: { id: input.customerId },
    data: { creditLimit: input.creditLimit },
    select: { khaataStatus: true, khaataBalance: true, creditLimit: true },
  })

  return {
    status: updated.khaataStatus as KhataStatus,
    khaataBalance: updated.khaataBalance,
    creditLimit: updated.creditLimit,
    availableCredit: Math.max(0, updated.creditLimit - updated.khaataBalance),
    khaataEnabled: true, // (we wouldn't have reached here if it were disabled)
  }
}
