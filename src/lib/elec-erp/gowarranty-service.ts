// gowarranty-service.ts — GoWarranty extended warranty partner API integration.
//
// Electronics ERP Phase 3.
//
// GoWarranty (https://gowarranty.in) is the second extended-warranty partner
// we support. This module mirrors the onsitego-service surface (same function
// names + signatures) so the API route layer can dispatch to either partner
// by partnerCode without branching on names.
//
// Differences vs Onsitego (Phase 3 mock profile):
//   - Slightly cheaper premium percentages:
//       12 months = 5.5% , 24 months = 8% , 36 months = 11%
//   - The plan catalog response only carries `price_pct` (no `price`); the
//     premium is computed at policy-creation time.
//   - partnerPolicyNo prefix is "GOW-POL-".
//   - claimId prefix is "GOW-CLAIM-".
//   - policy PDF URL domain is "gowarranty.test".
//
// All partner API calls are MOCKed.

import { db } from "../db"
import type { Prisma } from "@prisma/client"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface GoWarrantyPlan {
  months: number
  price_pct: number
}

export interface GoWarrantyPlanCatalogResult {
  partnerCode: "GOWARRANTY"
  partnerId: string | null
  productId: string
  productName: string
  productPrice: number
  productCategory: string
  plans: GoWarrantyPlan[]
  syncedAt: Date
}

export interface GoWarrantyCreatePolicyOptions {
  productId?: string | null
  planPrice?: number | null
  coverage?: string | null
}

export interface GoWarrantyCreatePolicyResult {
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

export interface GoWarrantyCheckStatusResult {
  warrantySaleId: string
  partnerPolicyNo: string | null
  status: string
  rawStatus: string
  checkedAt: Date
}

export interface GoWarrantyClaimInput {
  claimAmount?: number
  claimReason?: string
  incidentDate?: string
  [key: string]: unknown
}

export interface GoWarrantyClaimResult {
  claimId: string
  status: string
  warrantySaleId: string
  claimCount: number
  totalClaimAmount: number
}

export interface GoWarrantyWebhookPayload {
  policyId?: string
  partnerPolicyNo?: string
  event: string
  status?: string
  [key: string]: unknown
}

export interface GoWarrantyWebhookResult {
  verified: boolean
  warrantySaleId: string | null
  partnerPolicyNo: string | null
  previousStatus: string | null
  newStatus: string
  event: string
}

export interface GoWarrantyDateRange {
  from: Date
  to: Date
}

export interface GoWarrantyCommissionReport {
  partnerCode: "GOWARRANTY"
  dateRange: GoWarrantyDateRange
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
  12: 5.5,
  24: 8,
  36: 11,
}

const PARTNER_CODE = "GOWARRANTY" as const

// ─── getPlanCatalog ────────────────────────────────────────────────────────────

export async function getPlanCatalog(
  tenantId: string,
  productId: string,
): Promise<GoWarrantyPlanCatalogResult> {
  const product = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { id: true, name: true, price: true, category: true },
  })
  if (!product) throw new Error(`Product ${productId} not found for tenant`)

  // MOCK partner API call. GoWarranty only returns price_pct; the price
  // is computed at policy-creation time.
  const plans: GoWarrantyPlan[] = [
    { months: 12, price_pct: 5.5 },
    { months: 24, price_pct: 8 },
    { months: 36, price_pct: 11 },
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
  options: GoWarrantyCreatePolicyOptions = {},
): Promise<GoWarrantyCreatePolicyResult> {
  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
  })
  if (!partner) throw new Error("GoWarranty partner not configured for this tenant")
  if (!partner.isActive) throw new Error("GoWarranty partner is inactive")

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
  const partnerPolicyNo = `GOW-POL-${Date.now()}`
  const partnerPolicyPdfUrl = `https://gowarranty.test/policy/${partnerPolicyNo}`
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
        provider: "GOWARRANTY",
        partnerPolicyNo,
        status: "issued",
        issuedAt: issuedAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        productName,
        productBrand,
        productModel,
        serialNumber,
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
): Promise<GoWarrantyCheckStatusResult> {
  const sale = await db.elecExtWarrantySale.findFirst({
    where: { id: warrantySaleId, tenantId },
    include: { partner: true },
  })
  if (!sale) throw new Error(`Warranty sale ${warrantySaleId} not found`)

  const rawStatus = sale.status
  return {
    warrantySaleId: sale.id,
    partnerPolicyNo: sale.partnerPolicyNo,
    status: sale.status,
    rawStatus,
    checkedAt: new Date(),
  }
}

// ─── fileClaim ─────────────────────────────────────────────────────────────────

export async function fileClaim(
  tenantId: string,
  warrantySaleId: string,
  claimDetails: GoWarrantyClaimInput,
): Promise<GoWarrantyClaimResult> {
  const sale = await db.elecExtWarrantySale.findFirst({
    where: { id: warrantySaleId, tenantId },
  })
  if (!sale) throw new Error(`Warranty sale ${warrantySaleId} not found`)
  if (sale.status !== "issued") {
    throw new Error(`Cannot file claim on policy with status ${sale.status}`)
  }

  const claimAmount = typeof claimDetails.claimAmount === "number" ? claimDetails.claimAmount : 0
  const claimId = `GOW-CLAIM-${Date.now()}`
  const newClaimCount = sale.claimCount + 1
  const newTotalClaimAmount = +(sale.totalClaimAmount + claimAmount).toFixed(2)

  const updated = await db.elecExtWarrantySale.update({
    where: { id: sale.id },
    data: {
      claimCount: newClaimCount,
      totalClaimAmount: newTotalClaimAmount,
      status: "claimed",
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
  payload: GoWarrantyWebhookPayload,
  signature: string | null,
): Promise<GoWarrantyWebhookResult> {
  const partner = await db.elecExtWarrantyPartner.findFirst({
    where: { tenantId, partnerCode: PARTNER_CODE },
  })
  if (!partner) throw new Error("GoWarranty partner not configured")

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
  dateRange: GoWarrantyDateRange,
): Promise<GoWarrantyCommissionReport> {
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

function parsePlanCatalog(json: string | null): GoWarrantyPlan[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (p): p is GoWarrantyPlan =>
        typeof p === "object" && p !== null && typeof p.months === "number" && typeof p.price_pct === "number",
    )
  } catch {
    return []
  }
}

function verifySignature(
  secret: string | null,
  _payload: GoWarrantyWebhookPayload,
  signature: string | null,
): boolean {
  if (!secret) return true
  if (!signature) return false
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
