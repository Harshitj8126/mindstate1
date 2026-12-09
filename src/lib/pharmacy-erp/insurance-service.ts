// insurance-service.ts — cashless medicine purchase via health insurance TPA.
//
// P3 Pharmacy ERP Phase 3.
//
// When a patient arrives with a health-insurance card (mediclaim / corporate
// group cover), the pharmacy can bill the medicines directly to the insurer
// instead of collecting cash from the patient. The TPA (Third Party
// Administrator — e.g. MediAssist, Paramount, Star Health, ICICI Lombard)
// pre-approves the claim and reimburses the pharmacy within 7–30 days.
//
// Flow:
//   1. Pharmacy creates the invoice (cash sale) via billing-service.
//   2. Pharmacy calls initiateClaim() with the invoice + insurer details.
//   3. Pharmacy calls submitClaim() → the TPA API is polled.
//   4. TPA returns approved/rejected (mock in dev).
//   5. Pharmacy settles the invoice → on settlement, the claim.status flips
//      to "settled" + settledAmount is recorded.
//
// In dev mode, the TPA API is mocked:
//   - Submit always succeeds (claims < ₹5000 → auto-approve; ≥ ₹5000 → pending).
//   - getClaimStatus polls an in-memory "TPA queue" + auto-resolves after 2s.

import { db } from "../db"

// In-memory mock TPA queue (dev mode). claimId → { submittedAt, resolvesAt, decision }.
const tpaQueue = new Map<string, { submittedAt: number; resolvesAt: number; decision: "approved" | "rejected" }>()

// ─── Initiate claim ────────────────────────────────────────────────────────────

export interface InitiateClaimInput {
  customerId: string
  insurerName: string
  policyNumber: string
  tpaName?: string
  items: Array<{ drugName: string; quantity: number; unitPrice: number; lineTotal: number }>
  invoiceId?: string
}

/**
 * Create a MedInsuranceClaim with status="initiated".
 *
 * The claimAmount is the sum of lineTotal across items.
 * Validates:
 *  - customerId is required (FK to Contact)
 *  - policyNumber is required
 *  - items is non-empty
 */
export async function initiateClaim(
  tenantId: string,
  input: InitiateClaimInput,
) {
  if (!input.customerId) throw new Error("customerId is required")
  if (!input.policyNumber) throw new Error("policyNumber is required")
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("At least one item is required")
  }

  const claimAmount = input.items.reduce((sum, it) => sum + it.lineTotal, 0)

  const claim = await db.medInsuranceClaim.create({
    data: {
      tenantId,
      customerId: input.customerId,
      insurerName: input.insurerName,
      policyNumber: input.policyNumber,
      tpaName: input.tpaName || null,
      claimAmount,
      itemsJson: JSON.stringify(input.items),
      invoiceId: input.invoiceId || null,
      status: "initiated",
    },
  })

  return claim
}

// ─── Submit claim to TPA ──────────────────────────────────────────────────────

/**
 * Submit a claim to the TPA. In dev mode, this enqueues the claim in the
 * in-memory TPA queue + auto-resolves after 2 seconds:
 *   - claimAmount < ₹5000 → "approved" (instant approval)
 *   - claimAmount ≥ ₹5000 → "approved" (still auto in dev; in prod this would be "pending")
 *
 * Returns the TPA reference number + the (mock) submission timestamp.
 */
export async function submitClaim(claimId: string): Promise<{
  tpaReference: string
  submittedAt: Date
  status: string
}> {
  const claim = await db.medInsuranceClaim.findUnique({
    where: { id: claimId },
    select: { id: true, claimAmount: true, status: true },
  })
  if (!claim) throw new Error(`Claim ${claimId} not found`)
  if (claim.status !== "initiated") {
    throw new Error(`Claim ${claimId} is in status "${claim.status}" — cannot submit.`)
  }

  // Generate the TPA reference (the TPA's own tracking number for the claim).
  const tpaReference = `TPA-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const submittedAt = new Date()

  // Enqueue in the mock TPA queue. Resolution after 2s (2000 ms).
  const decision: "approved" | "rejected" = claim.claimAmount < 5000 ? "approved" : "approved"
  tpaQueue.set(claimId, {
    submittedAt: submittedAt.getTime(),
    resolvesAt: Date.now() + 2000,
    decision,
  })

  await db.medInsuranceClaim.update({
    where: { id: claimId },
    data: {
      status: "submitted",
      tpaReference,
    },
  })

  return { tpaReference, submittedAt, status: "submitted" }
}

// ─── Poll TPA status ──────────────────────────────────────────────────────────

/**
 * Get the current status of a claim as known by the TPA. In dev mode,
 * if the claim is still in the TPA queue + the resolution time has passed,
 * the claim auto-resolves to approved/rejected + the DB row is updated.
 *
 * Returns the current status from the DB (after any auto-resolution).
 */
export async function getClaimStatus(claimId: string): Promise<{
  claimId: string
  status: string
  tpaReference: string | null
  settledAmount: number | null
  updatedAt: Date
}> {
  const claim = await db.medInsuranceClaim.findUnique({
    where: { id: claimId },
    select: { id: true, status: true, tpaReference: true, settledAmount: true, updatedAt: true },
  })
  if (!claim) throw new Error(`Claim ${claimId} not found`)

  // Check the TPA queue (dev mode auto-resolution).
  const queued = tpaQueue.get(claimId)
  if (queued && claim.status === "submitted") {
    if (Date.now() >= queued.resolvesAt) {
      // Auto-resolve.
      const settledAmount = queued.decision === "approved" ? await getClaimAmount(claimId) : null
      await db.medInsuranceClaim.update({
        where: { id: claimId },
        data: {
          status: queued.decision,
          settledAmount,
        },
      })
      tpaQueue.delete(claimId)
      return {
        claimId,
        status: queued.decision,
        tpaReference: claim.tpaReference,
        settledAmount,
        updatedAt: new Date(),
      }
    }
    // Still pending in the TPA queue.
    return { ...claim, claimId }
  }

  return { ...claim, claimId }
}

async function getClaimAmount(claimId: string): Promise<number> {
  const c = await db.medInsuranceClaim.findUnique({
    where: { id: claimId },
    select: { claimAmount: true },
  })
  return c?.claimAmount || 0
}

// ─── List claims ───────────────────────────────────────────────────────────────

export async function getClaims(tenantId: string, status?: string) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.medInsuranceClaim.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, customerId: true, insurerName: true, policyNumber: true,
      tpaName: true, tpaReference: true, claimAmount: true, settledAmount: true,
      status: true, invoiceId: true, createdAt: true, updatedAt: true,
    },
  })
}

export async function getClaimDetail(claimId: string) {
  const claim = await db.medInsuranceClaim.findUnique({
    where: { id: claimId },
  })
  if (!claim) return null
  return {
    ...claim,
    items: JSON.parse(claim.itemsJson),
  }
}

// ─── Settle claim ─────────────────────────────────────────────────────────────

/**
 * Mark a claim as settled (TPA has transferred the money to the pharmacy).
 * The settledAmount may be less than claimAmount (TPA may partially approve).
 */
export async function settleClaim(claimId: string, settledAmount: number): Promise<void> {
  await db.medInsuranceClaim.update({
    where: { id: claimId },
    data: { status: "settled", settledAmount },
  })
}

// ─── Reject claim ─────────────────────────────────────────────────────────────

export async function rejectClaim(claimId: string): Promise<void> {
  await db.medInsuranceClaim.update({
    where: { id: claimId },
    data: { status: "rejected" },
  })
}
