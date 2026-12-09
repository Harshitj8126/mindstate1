// bajaj-emi-service.ts — Bajaj Finserv EMI partner integration.
//
// Electronics ERP Phase 3.
//
// Bajaj Finserv is the dominant EMI partner in Indian electronics retail.
// This service encapsulates all interactions with the Bajaj partner API:
// pre-approved limit checks, loan creation, status polling, webhook
// signature verification, and rate-card sync.
//
// MOCK — Phase 3 ships without live partner API keys. All "API calls"
// return deterministic mock responses; the partner record stores the
// configuration (merchantId, apiKey, etc.) for when production keys are
// provisioned. Each mock return is tagged with a
// `// MOCK — Phase 3 ships without live partner API keys` comment.
//
// lib conventions:
//   - import { db } from "../db" (relative from src/lib/elec-erp/)
//   - all functions take tenantId as the first arg + tenant-scope every query
//   - functions return typed objects; never `any`
//   - no console.log in production paths; errors are caught + re-thrown

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BajajPreApprovalResult {
  isPreApproved: boolean
  preApprovedAmount: number | null
  ratePct: number | null
}

export interface BajajCreateLoanInput {
  amount: number
  tenureMonths: number
  customerPan?: string | null
  productId?: string | null
  saleId?: string | null
}

export interface BajajCreateLoanResult {
  partnerApplicationNo: string
  status: string
  approvedAt: Date
  ratePct: number
  processingFee: number
  commissionPct: number
  commissionAmount: number
}

export interface BajajStatusResult {
  status: string
  disbursedAt: Date | null
  approvedAt: Date | null
}

export interface BajajWebhookPayload {
  event: "loan_approved" | "loan_disbursed" | "loan_rejected"
  applicationId: string
  partnerApplicationNo?: string
  rejectionReason?: string
}

export interface BajajWebhookResult {
  ok: boolean
  status: string
}

export interface BajajRateCard {
  [tenureMonths: number]: number // annual rate %
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Known test phone "9876543210" OR any phone matching ^98\d{8}$ is treated
// as a pre-approved customer by the mock Bajaj API.
const TEST_PHONE_PATTERN = /^98\d{8}$/

function isKnownTestPhone(phone: string): boolean {
  return phone === "9876543210" || TEST_PHONE_PATTERN.test(phone)
}

async function getActivePartner(tenantId: string) {
  return db.elecEmiPartner.findFirst({
    where: { tenantId, partnerCode: "BAJAJ", isActive: true },
  })
}

// ─── checkPreApproved ──────────────────────────────────────────────────────────
// Looks up the active Bajaj partner for the tenant, then queries the Bajaj
// API for the customer's pre-approved limit. Returns null fields when the
// phone is unknown to the (mock) Bajaj API.

export async function checkPreApproved(
  tenantId: string,
  customerPhone: string,
  amount: number,
): Promise<BajajPreApprovalResult> {
  // Validate partner is configured + active for the tenant.
  const partner = await getActivePartner(tenantId)
  if (!partner) throw new Error("Bajaj EMI partner not configured for tenant")

  if (isKnownTestPhone(customerPhone)) {
    // MOCK — Phase 3 ships without live partner API keys
    return {
      isPreApproved: true,
      preApprovedAmount: 300000,
      ratePct: 12,
    }
  }
  // MOCK — Phase 3 ships without live partner API keys
  return {
    isPreApproved: false,
    preApprovedAmount: null,
    ratePct: null,
  }
}

// ─── createLoan ────────────────────────────────────────────────────────────────
// Submits a loan application to Bajaj. Updates the ElecEmiApplication record
// with the partner response + commission figures derived from the partner
// record's defaultCommissionPct.

export async function createLoan(
  tenantId: string,
  applicationId: string,
  input: BajajCreateLoanInput,
): Promise<BajajCreateLoanResult> {
  const application = await db.elecEmiApplication.findFirst({
    where: { id: applicationId, tenantId },
    include: { partner: true },
  })
  if (!application) throw new Error(`EMI application ${applicationId} not found`)
  if (!application.partner) throw new Error(`Partner not configured for application ${applicationId}`)

  // MOCK — Phase 3 ships without live partner API keys
  const ratePct = 12
  const processingFee = round2((input.amount * 0.5) / 100) // 0.5% standard Bajaj processing fee
  const commissionPct = application.partner.defaultCommissionPct ?? 0.75
  const commissionAmount = round2((input.amount * commissionPct) / 100)

  const partnerApplicationNo = `BAJ-LOAN-${Date.now()}`
  const status = "approved"
  const approvedAt = new Date()

  const apiResponse = JSON.stringify({
    partner: "BAJAJ",
    partnerApplicationNo,
    status,
    approvedAt: approvedAt.toISOString(),
    amount: input.amount,
    tenureMonths: input.tenureMonths,
    ratePct,
    processingFee,
    commissionPct,
    commissionAmount,
    customerPan: input.customerPan ?? null,
    productId: input.productId ?? null,
    saleId: input.saleId ?? null,
  })

  await db.elecEmiApplication.update({
    where: { id: applicationId },
    data: {
      status,
      partnerApplicationNo,
      approvedAt,
      ratePct,
      processingFee,
      commissionPct,
      commissionAmount,
      partnerApiResponse: apiResponse,
    },
  })

  return {
    partnerApplicationNo,
    status,
    approvedAt,
    ratePct,
    processingFee,
    commissionPct,
    commissionAmount,
  }
}

// ─── checkStatus ───────────────────────────────────────────────────────────────
// Polls Bajaj for the current loan status. The mock advances approved →
// disbursed on the first poll; all other statuses are returned unchanged.

export async function checkStatus(
  tenantId: string,
  applicationId: string,
): Promise<BajajStatusResult> {
  const application = await db.elecEmiApplication.findFirst({
    where: { id: applicationId, tenantId },
    select: { id: true, status: true, approvedAt: true, disbursedAt: true },
  })
  if (!application) throw new Error(`EMI application ${applicationId} not found`)

  // MOCK — Phase 3 ships without live partner API keys
  if (application.status === "approved") {
    const disbursedAt = new Date()
    await db.elecEmiApplication.update({
      where: { id: applicationId },
      data: { status: "disbursed", disbursedAt },
    })
    return { status: "disbursed", disbursedAt, approvedAt: application.approvedAt }
  }

  // MOCK — Phase 3 ships without live partner API keys
  // Other statuses stay as-is.
  return {
    status: application.status,
    disbursedAt: application.disbursedAt,
    approvedAt: application.approvedAt,
  }
}

// ─── webhookHandler ────────────────────────────────────────────────────────────
// Verifies the inbound webhook signature against partner.apiWebhookSecret,
// then updates the application status based on payload.event. In dev mode
// (no secret configured) any signature is accepted — this is intentional
// to ease local partner simulation.

export async function webhookHandler(
  tenantId: string,
  payload: BajajWebhookPayload,
  signature: string,
): Promise<BajajWebhookResult> {
  const partner = await db.elecEmiPartner.findFirst({
    where: { tenantId, partnerCode: "BAJAJ" },
  })
  if (!partner) throw new Error("Bajaj EMI partner not configured for tenant")

  // Verify signature against partner.apiWebhookSecret.
  // When no secret is configured (dev), accept any signature.
  if (partner.apiWebhookSecret) {
    if (!signature || signature !== partner.apiWebhookSecret) {
      throw new Error("Invalid webhook signature")
    }
  }

  const application = await db.elecEmiApplication.findFirst({
    where: { id: payload.applicationId, tenantId },
    select: { id: true },
  })
  if (!application) throw new Error(`EMI application ${payload.applicationId} not found`)

  let status = "initiated"
  let disbursedAt: Date | null = null
  let approvedAt: Date | null = null
  let rejectionReason: string | null = null

  switch (payload.event) {
    case "loan_approved":
      status = "approved"
      approvedAt = new Date()
      break
    case "loan_disbursed":
      status = "disbursed"
      disbursedAt = new Date()
      approvedAt = new Date()
      break
    case "loan_rejected":
      status = "rejected"
      rejectionReason = payload.rejectionReason || "Rejected by partner"
      break
    default:
      throw new Error(`Unknown webhook event: ${payload.event}`)
  }

  await db.elecEmiApplication.update({
    where: { id: payload.applicationId },
    data: {
      status,
      disbursedAt,
      approvedAt,
      rejectionReason,
      ...(payload.partnerApplicationNo
        ? { partnerApplicationNo: payload.partnerApplicationNo }
        : {}),
    },
  })

  return { ok: true, status }
}

// ─── syncRateCard ──────────────────────────────────────────────────────────────
// Fetches the latest rate card from Bajaj and caches it on the partner
// record (rateCardJson + lastRateSyncAt). Returns the rate card as a
// tenureMonths → annualRatePct map.

export async function syncRateCard(
  tenantId: string,
  partnerId: string,
): Promise<BajajRateCard> {
  const partner = await db.elecEmiPartner.findFirst({
    where: { id: partnerId, tenantId, partnerCode: "BAJAJ" },
  })
  if (!partner) throw new Error("Bajaj EMI partner not found")

  // MOCK — Phase 3 ships without live partner API keys
  const rateCard: BajajRateCard = { 12: 12, 24: 13, 36: 14, 48: 15 }

  await db.elecEmiPartner.update({
    where: { id: partnerId },
    data: {
      rateCardJson: JSON.stringify(rateCard),
      lastRateSyncAt: new Date(),
    },
  })

  return rateCard
}

// ─── Utils ────────────────────────────────────────────────────────────────────

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
