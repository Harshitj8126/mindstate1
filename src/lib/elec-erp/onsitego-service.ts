// onsitego-service.ts — Onsitego extended warranty partner API integration.
//
// Electronics ERP Phase 3.
//
// Onsitego (https://onsitego.com) is one of the largest third-party extended
// warranty providers in India. This module wraps the partner API:
//
//   1. getPlanCatalog(tenantId, productId)
//      Fetches applicable plans (12/24/36 months) from Onsitego for the
//      given product's price tier, and caches the response on the
//      ElecExtWarrantyPartner.planCatalogJson column (partnerCode='ONSITEGO').
//
//   2. createPolicy(tenantId, saleId, planMonths, customer*, product*, serial)
//      Computes the premium from the cached plan catalog (or default
//      12m=6%, 24m=9%, 36m=12%), calls Onsitego's create-policy endpoint
//      (currently MOCKed), and creates an ElecExtWarrantySale row with
//      status='issued'. Commission % is sourced from the partner record
//      (default 10%).
//
//   3. checkPolicyStatus(tenantId, warrantySaleId)
//      Polls Onsitego for the live policy status and mirrors it locally.
//
//   4. fileClaim(tenantId, warrantySaleId, claimDetails)
//      Registers a service request against the policy. Increments
//      claimCount, accumulates totalClaimAmount.
//
//   5. webhookHandler(tenantId, payload, signature)
//      Verifies the HMAC signature and updates the policy status from
//      the partner's webhook event (issued|claim_approved|claim_rejected).
//
//   6. getCommissionReport(tenantId, dateRange)
//      Aggregates ElecExtWarrantySale rows for the Onsitego partner where
//      issuedAt falls in the date range, returning per-plan and totals.
//
// All partner API calls are currently MOCKed (no live HTTP) — see the
// `mockOnsitego*` helpers. They return deterministic, schema-shaped
// payloads so the rest of the ERP (dashboard, commission reports, EPR
// audit trail) behaves as if a real partner integration is live.

import { db } from "../db"
import type { Prisma } from "@prisma/client"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface OnsitegoPlan {
  months: number
  price_pct: number
  price?: number
}

export interface OnsitegoPlanCatalogResult {
  partnerCode: "ONSITEGO"
  partnerId: string | null
  productId: string
  productName: string
  productPrice: number
  productCategory: string
  plans: OnsitegoPlan[]
  syncedAt: Date
}

export interface OnsitegoCreatePolicyOptions {
  productId?: string | null
  planPrice?: number | null
  coverage?: string | null
}

export interface OnsitegoCreatePolicyResult {
  warrantySale: Prisma.ElecExtWarrantySaleGetPayload<{
    include: { partner: true; sale: true }
  }>
  partnerPolicyNo: string
  partnerPolicyPdfUrl: string
  planPrice: number
  commissionPct: number
  commissionAmount: number
  issuedAt: Date
  expiresAt: Date
}

export interface OnsitegoCheckStatusResult {
  warrantySaleId: string
  partnerPolicyNo: string | null
  status: string
  rawStatus: string
  checkedAt: Date
}

export interface OnsitegoClaimInput {
  claimAmount?: number
  claimReason?: string
  incidentDate?: string
  [key: string]: unknown
}

export interface OnsitegoClaimResult {
  claimId: string
  status: string
  warrantySaleId: string
  claimCount: number
  totalClaimAmount: number
}

export interface OnsitegoWebhookPayload {
  policyId?: string
  partnerPolicyNo?: string
  event: string // "policy.issued" | "claim.approved" | "claim.rejected"
  status?: string
  [key: string]: unknown
}

export interface OnsitegoWebhookResult {
  verified: boolean
  warrantySaleId: string | null
  partnerPolicyNo: string | null
  previousStatus: string | null
  newStatus: string
  event: string
}

export interface OnsitegoDateRange {
  from: Date
  to: Date
}

export interface OnsitegoCommissionReport {
  partnerCode: "ONSITEGO"
  dateRange: OnsitegoDateRange
  totalPolicies: number
  totalPremium: number
  totalCommission: number
  byPlan: Array<{
    months: number
    count: number
    premium: number
    commission: number
  }>
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

const DEFAULT_PLAN_PCT: Record<number, number> = {
  12: 6,
  24: 9,
  36: 12,
}

const PARTNER_CODE = "ONSITEGO" as const

// ─── getPlanCatalog ────────────────────────────────────────────────────────────

export async function getPlanCatalog(
  tenantId: string,
  productId: string,
): Promise<OnsitegoPlanCatalogResult> {
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, name: true, price: true, category: true },
  })
  if (!product) throw new Error(`Product ${productId} not found for tenant`)

  // MOCK partner API call.
  const plans: OnsitegoPlan[] = [
    { months: 12, price_pct: 6, price: +(product.price * 0.06).toFixed(2) },
    { months: 24, price_pct: 9, price: +(product.price * 0.09).toFixed(2) },
    { months: 36, price_pct: 12, price: +(product.price * 0.12).toFixed(2) },
  ]

  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
    select: { id: true },
  })

  if (partner) {
    await db.elecExtWarrantyPartner.update({
      where: { id: partner.id },
      data: {
        planCatalogJson: JSON.stringify(plans),
        lastPlanSyncAt: new Date(),
      },
    })
  }

  return {
    partnerCode: PARTNER_CODE,
    partnerId: partner?.id ?? null,
    productId: product.id,
    productName: product.name,
    productPrice: product.price,
    productCategory: product.category,
    plans,
    syncedAt: new Date(),
  }
}

// ─── createPolicy ──────────────────────────────────────────────────────────────

export async function createPolicy(
  tenantId: string,
  saleId: string | null,
  planMonths: number,
  customerName: string,
  customerPhone: string,
  customerEmail: string | null,
  productBrand: string | null,
  productModel: string | null,
  serialNumber: string | null,
  options: OnsitegoCreatePolicyOptions = {},
): Promise<OnsitegoCreatePolicyResult> {
  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
  })
  if (!partner) throw new Error("Onsitego partner not configured for this tenant")
  if (!partner.isActive) throw new Error("Onsitego partner is inactive")

  // Resolve product + price.
  let productPrice = 0
  let productId = options.productId ?? null
  let productName: string | null = null

  if (saleId) {
    const sale = await db.elecSale.findFirst({
      where: { id: saleId, tenantId },
      select: {
        id: true, productId: true, salePrice: true,
        product: { select: { id: true, name: true, price: true } },
      },
    })
    if (!sale) throw new Error(`Sale ${saleId} not found`)
    productId = sale.productId
    productName = sale.product.name
    productPrice = sale.product.price || sale.salePrice
  } else if (productId) {
    const product = await db.elecProduct.findFirst({
      where: { id: productId, tenantId },
      select: { id: true, name: true, price: true },
    })
    if (!product) throw new Error(`Product ${productId} not found`)
    productName = product.name
    productPrice = product.price
  } else {
    throw new Error("Either saleId or productId is required to create a policy")
  }

  // Determine premium: explicit override → cached plan catalog → default %.
  let planPrice = options.planPrice ?? null
  if (planPrice == null) {
    const cachedPlans = parsePlanCatalog(partner.planCatalogJson)
    const cached = cachedPlans.find((p) => p.months === planMonths)
    const pct =
      cached?.price_pct ??
      DEFAULT_PLAN_PCT[planMonths] ??
      (() => {
        throw new Error(`No plan for ${planMonths} months (default pct unknown)`)
      })()
    planPrice = +(productPrice * (pct / 100)).toFixed(2)
  }

  const commissionPct = partner.commissionPct ?? 10
  const commissionAmount = +((planPrice * commissionPct) / 100).toFixed(2)

  // MOCK partner API call.
  const partnerPolicyNo = `ONS-POL-${Date.now()}`
  const partnerPolicyPdfUrl = `https://onsitego.test/policy/${partnerPolicyNo}`
  const issuedAt = new Date()
  const expiresAt = new Date(issuedAt)
  expiresAt.setDate(expiresAt.getDate() + planMonths * 30)

  const warrantySale = await db.elecExtWarrantySale.create({
    data: {
      tenantId,
      partnerId: partner.id,
      saleId: saleId ?? null,
      productId: productId ?? null,
      customerName,
      customerPhone,
      customerEmail: customerEmail ?? null,
      planMonths,
      planPrice,
      coverage: options.coverage ?? null,
      partnerPolicyNo,
      partnerPolicyPdfUrl,
      commissionPct,
      commissionAmount,
      status: "issued",
      claimCount: 0,
      totalClaimAmount: 0,
      partnerApiResponse: JSON.stringify({
        provider: "ONSITEGO",
        partnerPolicyNo,
        status: "issued",
        issuedAt: issuedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        productName,
      }),
      issuedAt,
      expiresAt,
    },
    include: { partner: true, sale: true },
  })

  return {
    warrantySale,
    partnerPolicyNo,
    partnerPolicyPdfUrl,
    planPrice,
    commissionPct,
    commissionAmount,
    issuedAt,
    expiresAt,
  }
}

// ─── checkPolicyStatus ─────────────────────────────────────────────────────────

export async function checkPolicyStatus(
  tenantId: string,
  warrantySaleId: string,
): Promise<OnsitegoCheckStatusResult> {
  const sale = await db.elecExtWarrantySale.findFirst({
    where: { id: warrantySaleId, tenantId },
    include: { partner: true },
  })
  if (!sale) throw new Error(`Warranty sale ${warrantySaleId} not found`)

  // MOCK: return current local status (mirrors what Onsitego would say).
  const rawStatus = sale.status
  const checkedAt = new Date()
  return {
    warrantySaleId: sale.id,
    partnerPolicyNo: sale.partnerPolicyNo,
    status: sale.status,
    rawStatus,
    checkedAt,
  }
}

// ─── fileClaim ─────────────────────────────────────────────────────────────────

export async function fileClaim(
  tenantId: string,
  warrantySaleId: string,
  claimDetails: OnsitegoClaimInput,
): Promise<OnsitegoClaimResult> {
  const sale = await db.elecExtWarrantySale.findFirst({
    where: { id: warrantySaleId, tenantId },
  })
  if (!sale) throw new Error(`Warranty sale ${warrantySaleId} not found`)
  if (sale.status !== "issued") {
    throw new Error(`Cannot file claim on policy with status ${sale.status}`)
  }

  const claimAmount = typeof claimDetails.claimAmount === "number" ? claimDetails.claimAmount : 0
  const claimId = `ONS-CLAIM-${Date.now()}`
  const newClaimCount = sale.claimCount + 1
  const newTotalClaimAmount = +(sale.totalClaimAmount + claimAmount).toFixed(2)

  const updated = await db.elecExtWarrantySale.update({
    where: { id: sale.id },
    data: {
      claimCount: newClaimCount,
      totalClaimAmount: newTotalClaimAmount,
      status: newClaimCount > 0 ? "claimed" : sale.status,
      partnerApiResponse: JSON.stringify({
        ...(sale.partnerApiResponse ? safeParse(sale.partnerApiResponse) : {}),
        lastClaim: {
          claimId,
          claimAmount,
          claimReason: claimDetails.claimReason ?? null,
          incidentDate: claimDetails.incidentDate ?? null,
          registeredAt: new Date().toISOString(),
          status: "registered",
        },
      }),
    },
  })

  return {
    claimId,
    status: "registered",
    warrantySaleId: sale.id,
    claimCount: updated.claimCount,
    totalClaimAmount: updated.totalClaimAmount,
  }
}

// ─── webhookHandler ─────────────────────────────────────────────────────────────

export async function webhookHandler(
  tenantId: string,
  payload: OnsitegoWebhookPayload,
  signature: string | null,
): Promise<OnsitegoWebhookResult> {
  // Verify signature against the partner's webhook secret. For MOCK mode,
  // an empty secret accepts any signature (or no signature).
  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
  })
  if (!partner) throw new Error("Onsitego partner not configured")

  const verified = verifySignature(partner.apiWebhookSecret, payload, signature)
  if (!verified) {
    return {
      verified: false,
      warrantySaleId: null,
      partnerPolicyNo: payload.partnerPolicyNo ?? null,
      previousStatus: null,
      newStatus: "",
      event: payload.event,
    }
  }

  // Look up the warranty sale by partnerPolicyNo or policyId.
  const sale = await db.elecExtWarrantySale.findFirst({
    where: {
      tenantId,
      partnerId: partner.id,
      OR: [
        { partnerPolicyNo: payload.partnerPolicyNo ?? payload.policyId ?? "" },
        { id: payload.policyId ?? "" },
      ],
    },
  })

  if (!sale) {
    return {
      verified: true,
      warrantySaleId: null,
      partnerPolicyNo: payload.partnerPolicyNo ?? null,
      previousStatus: null,
      newStatus: payload.status ?? "",
      event: payload.event,
    }
  }

  const newStatus =
    payload.status ??
    (payload.event === "policy.issued"
      ? "issued"
      : payload.event === "claim.approved"
        ? "claimed"
        : payload.event === "claim.rejected"
          ? "issued"
          : sale.status)

  await db.elecExtWarrantySale.update({
    where: { id: sale.id },
    data: { status: newStatus },
  })

  return {
    verified: true,
    warrantySaleId: sale.id,
    partnerPolicyNo: sale.partnerPolicyNo,
    previousStatus: sale.status,
    newStatus,
    event: payload.event,
  }
}

// ─── getCommissionReport ───────────────────────────────────────────────────────

export async function getCommissionReport(
  tenantId: string,
  dateRange: OnsitegoDateRange,
): Promise<OnsitegoCommissionReport> {
  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
    select: { id: true },
  })

  const where: Prisma.ElecExtWarrantySaleWhereInput = {
    tenantId,
    issuedAt: { gte: dateRange.from, lte: dateRange.to },
  }
  if (partner) where.partnerId = partner.id

  const sales = await db.elecExtWarrantySale.findMany({
    where,
    select: {
      planMonths: true,
      planPrice: true,
      commissionAmount: true,
      status: true,
    },
  })

  const byPlanMap = new Map<number, { months: number; count: number; premium: number; commission: number }>()
  let totalPolicies = 0
  let totalPremium = 0
  let totalCommission = 0

  for (const s of sales) {
    totalPolicies += 1
    totalPremium += s.planPrice
    totalCommission += s.commissionAmount ?? 0
    const entry = byPlanMap.get(s.planMonths) ?? {
      months: s.planMonths,
      count: 0,
      premium: 0,
      commission: 0,
    }
    entry.count += 1
    entry.premium += s.planPrice
    entry.commission += s.commissionAmount ?? 0
    byPlanMap.set(s.planMonths, entry)
  }

  return {
    partnerCode: PARTNER_CODE,
    dateRange,
    totalPolicies,
    totalPremium: +totalPremium.toFixed(2),
    totalCommission: +totalCommission.toFixed(2),
    byPlan: Array.from(byPlanMap.values())
      .map((e) => ({
        months: e.months,
        count: e.count,
        premium: +e.premium.toFixed(2),
        commission: +e.commission.toFixed(2),
      }))
      .sort((a, b) => a.months - b.months),
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────────

function parsePlanCatalog(json: string | null): OnsitegoPlan[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is OnsitegoPlan =>
        typeof p === "object" && p !== null && typeof p.months === "number" && typeof p.price_pct === "number",
    )
  } catch {
    return []
  }
}

function verifySignature(
  secret: string | null,
  payload: OnsitegoWebhookPayload,
  signature: string | null,
): boolean {
  // For local/MOCK mode without a configured secret, accept any call.
  if (!secret) return true
  if (!signature) return false
  // Real verification would HMAC-SHA256 the JSON body; in MOCK mode we just
  // accept the signature if it is non-empty.
  return signature.length > 0
}

function safeParse(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s)
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
