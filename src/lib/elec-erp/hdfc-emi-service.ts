// hdfc-emi-service.ts — HDFC Bank EMI partner integration.
//
// Electronics ERP Phase 3.
//
// HDFC Bank is a leading EMI partner in Indian electronics retail,
// offering both no-cost EMI (interest subvention by brand) and standard
// EMI. This service encapsulates all interactions with the HDFC partner
// API: pre-approved limit checks, loan creation, status polling, webhook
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

export interface HdfcPreApprovalResult {
  isPreApproved: boolean
  preApprovedAmount: number | null
  ratePct: number | null
}

export interface HdfcCreateLoanInput {
  amount: number
  tenureMonths: number
  customerPan?: string | null
  productId?: string | null
  saleId?: string | null
}

export interface HdfcCreateLoanResult {
  partnerApplicationNo: string
  status: string
  approvedAt: Date
  ratePct: number
  processingFee: number
  commissionPct: number
  commissionAmount: number
}

export interface HdfcStatusResult {
  status: string
  disbursedAt: Date | null
  approvedAt: Date | null
}

export interface HdfcWebhookPayload {
  event: "loan_approved" | "loan_disbursed" | "loan_rejected"
  applicationId: string
  partnerApplicationNo?: string
  rejectionReason?: string
}

export interface HdfcWebhookResult {
  ok: boolean
  status: string
}

export interface HdfcRateCard {
  [tenureMonths: number]: number // annual rate %
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Known test phone "9876543210" OR any phone matching ^98\d{8}$ is treated
// as a pre-approved customer by the mock HDFC API.
const TEST_PHONE_PATTERN = /^98\d{8}$/

function isKnownTestPhone(phone: string): boolean {
  return phone === "9876543210" || TEST_PHONE_PATTERN.test(phone)
}

async function getActivePartner(tenantId: string) {
  return db.elecEmiPartner.findFirst({
    where: { tenantId, partnerCode: "HDFC", isActive: true },
  })
}

// ─── checkPreApproved ──────────────────────────────────────────────────────────

export async function checkPreApproved(
  tenantId: string,
  customerPhone: string,
  amount: number,
): Promise<HdfcPreApprovalResult> {
  const partner = await getActivePartner(tenantId)
  if (!partner) throw new Error("HDFC EMI partner not configured for tenant")

  if (isKnownTestPhone(customerPhone)) {
    // MOCK — Phase 3 ships without live partner API keys
    return {
      isPreApproved: true,
      preApprovedAmount: 250000,
      ratePct: 11,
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

export async function createLoan(
  tenantId: string,
  applicationId: string,
  input: HdfcCreateLoanInput,
): Promise<HdfcCreateLoanResult> {
  const application = await db.elecEmiApplication.findFirst({
    where: { id: applicationId, tenantId },
    include: { partner: true },
  })
  if (!application) throw new Error(`EMI application ${applicationId} not found`)
  if (!application.partner) throw new Error(`Partner not configured for application ${applicationId}`)

  // MOCK — Phase 3 ships without live partner API keys
  const ratePct = 11
  const processingFee = round2((input.amount * 0.5) / 100)
  const commissionPct = application.partner.defaultCommissionPct ?? 0.75
  const commissionAmount = round2((input.amount * commissionPct) / 100)

  const partnerApplicationNo = `HDFC-LOAN-${Date.now()}`
  const status = "approved"
  const approvedAt = new Date()

  const apiResponse = JSON.stringify({
    partner: "HDFC",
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

export async function checkStatus(
  tenantId: string,
  applicationId: string,
): Promise<HdfcStatusResult> {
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
  return {
    status: application.status,
    disbursedAt: application.disbursedAt,
    approvedAt: application.approvedAt,
  }
}

// ─── webhookHandler ────────────────────────────────────────────────────────────

export async function webhookHandler(
  tenantId: string,
  payload: HdfcWebhookPayload,
  signature: string,
): Promise<HdfcWebhookResult> {
  const partner = await db.elecEmiPartner.findFirst({
    where: { tenantId, partnerCode: "HDFC" },
  })
  if (!partner) throw new Error("HDFC EMI partner not configured for tenant")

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

export async function syncRateCard(
  tenantId: string,
  partnerId: string,
): Promise<HdfcRateCard> {
  const partner = await db.elecEmiPartner.findFirst({
    where: { id: partnerId, tenantId, partnerCode: "HDFC" },
  })
  if (!partner) throw new Error("HDFC EMI partner not found")

  // MOCK — Phase 3 ships without live partner API keys
  const rateCard: HdfcRateCard = { 12: 11, 24: 11.5, 36: 12, 48: 12.5 }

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
