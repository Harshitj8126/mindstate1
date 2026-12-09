// brand-service-api-service.ts — Brand service center API integration.
//
// Electronics ERP Phase 3.
//
// Indian electronics retailers frequently need to register warranty claims with
// the brand's authorized service center (Samsung, LG, Whirlpool, Voltas, etc.)
// before performing out-of-warranty work themselves, and to track the brand's
// engineer visit / resolution status. This module manages:
//   1. Brand service API configurations (one per brand, per tenant) — the
//      apiBaseUrl / apiKey / dealerCode are stored encrypted-at-rest in a
//      production deployment; here we store them as plaintext for MVP.
//   2. ElecBrandServiceRequest records — a warranty claim registered with the
//      brand center. Each record mirrors the brand's ticket number, status,
//      engineer info, scheduled/resolved timestamps.
//   3. Brand API calls — currently MOCKED (returns deterministic ticket numbers
//      like 'SAM-SVC-<timestamp>' and walks through status transitions on each
//      poll). Real brand API integration is a follow-up — Samsung/LG/Whirlpool
//      each expose a partner dealer portal API; wiring them is a per-brand
//      effort and is gated on the tenant having a valid dealer credential.
//   4. Webhook receiver — brands push status updates to our webhook endpoint;
//      we update the matching ElecBrandServiceRequest.
//   5. Aggregate stats — total/warranty/customer-paid/avg resolution hours.
//
// All functions are tenant-scoped: every query MUST filter by tenantId.

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface BrandConfigInput {
  brandCode: string
  brandName: string
  apiBaseUrl?: string | null
  apiKey?: string | null
  apiSecret?: string | null
  dealerCode?: string | null
  isActive?: boolean
  supportsAutoTicket?: boolean
  supportsWarrantyCheck?: boolean
  supportsPartsOrder?: boolean
}

export interface BrandConfigListFilter {
  brandCode?: string
  isActive?: boolean
  page: number
  pageSize: number
}

export interface BrandConfigPatch {
  brandName?: string
  apiBaseUrl?: string | null
  apiKey?: string | null
  apiSecret?: string | null
  dealerCode?: string | null
  apiCreateTicketPath?: string | null
  apiStatusCheckPath?: string | null
  apiWebhookSecret?: string | null
  supportsAutoTicket?: boolean
  supportsWarrantyCheck?: boolean
  supportsPartsOrder?: boolean
  isActive?: boolean
  lastSyncAt?: Date | null
}

export interface BrandTicketRegisterInput {
  brandCode: string
  serviceRequestId?: string | null
  customerName: string
  customerPhone: string
  productBrand: string
  productModel: string
  serialNumber: string
  issueDescription: string
}

export interface BrandServiceRequestListFilter {
  brandConfigId?: string
  status?: string
  dateRange?: { from?: Date; to?: Date }
  page: number
  pageSize: number
}

export interface WebhookPayload {
  brandCode: string
  brandRequestId?: string
  brandTicketNo?: string
  event: string
  status?: string
  brandTicketStatus?: string
  engineerName?: string
  engineerPhone?: string
  scheduledAt?: string
  resolvedAt?: string
  resolutionNotes?: string
  partsUsed?: string
  warrantyCovered?: boolean
  customerPaidAmount?: number
  signature?: string
}

export interface BrandServiceStats {
  total: number
  byBrand: Array<{ brandCode: string; count: number }>
  byStatus: Record<string, number>
  warrantyCoveredPct: number
  avgResolutionHours: number | null
  customerPaidTotal: number
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const BRAND_TICKET_PREFIX: Record<string, string> = {
  SAMSUNG: "SAM-SVC-",
  LG: "LG-SVC-",
  WHIRLPOOL: "WHIR-SVC-",
  VOLTAS: "VOLT-SVC-",
  GODREJ: "GOD-SVC-",
  IFB: "IFB-SVC-",
  BOSCH: "BOSCH-SVC-",
  SONY: "SONY-SVC-",
  PANASONIC: "PAN-SVC-",
  HAIER: "HAI-SVC-",
  DAIKIN: "DAI-SVC-",
  BLUE_STAR: "BLU-SVC-",
}

function ticketPrefix(brandCode: string): string {
  return BRAND_TICKET_PREFIX[brandCode.toUpperCase()] || `${brandCode.toUpperCase()}-SVC-`
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

// ─── createBrandConfig ──────────────────────────────────────────────────────────

export async function createBrandConfig(tenantId: string, input: BrandConfigInput) {
  // @@unique([tenantId, brandCode]) — Prisma will throw P2002 if it exists.
  const created = await db.elecBrandServiceApiConfig.create({
    data: {
      tenantId,
      brandCode: input.brandCode,
      brandName: input.brandName,
      apiBaseUrl: input.apiBaseUrl ?? null,
      apiKey: input.apiKey ?? null,
      apiSecret: input.apiSecret ?? null,
      dealerCode: input.dealerCode ?? null,
      isActive: input.isActive ?? true,
      supportsAutoTicket: input.supportsAutoTicket ?? false,
      supportsWarrantyCheck: input.supportsWarrantyCheck ?? false,
      supportsPartsOrder: input.supportsPartsOrder ?? false,
    },
  })
  return created
}

// ─── listBrandConfigs ──────────────────────────────────────────────────────────

export async function listBrandConfigs(tenantId: string, filter: BrandConfigListFilter) {
  const where: {
    tenantId: string
    brandCode?: string
    isActive?: boolean
  } = { tenantId }
  if (filter.brandCode) where.brandCode = filter.brandCode
  if (typeof filter.isActive === "boolean") where.isActive = filter.isActive

  const [configs, total] = await Promise.all([
    db.elecBrandServiceApiConfig.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
    db.elecBrandServiceApiConfig.count({ where }),
  ])

  return { configs, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── updateBrandConfig ─────────────────────────────────────────────────────────

export async function updateBrandConfig(tenantId: string, id: string, patch: BrandConfigPatch) {
  const existing = await db.elecBrandServiceApiConfig.findFirst({
    where: { id, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error(`Brand config ${id} not found`)
  return db.elecBrandServiceApiConfig.update({
    where: { id },
    data: {
      ...patch,
      lastSyncAt: patch.lastSyncAt === undefined ? undefined : (patch.lastSyncAt ?? null),
    },
  })
}

// ─── registerBrandTicket ───────────────────────────────────────────────────────
// MOCK brand API: returns a deterministic brand ticket number for the brand.

export async function registerBrandTicket(tenantId: string, input: BrandTicketRegisterInput) {
  const config = await db.elecBrandServiceApiConfig.findFirst({
    where: { tenantId, brandCode: input.brandCode },
  })
  if (!config) throw new Error(`No brand service config for ${input.brandCode}`)
  if (!config.isActive) throw new Error(`${input.brandCode} brand API config is inactive`)

  // ── MOCK brand API call ──
  const brandTicketNo = `${ticketPrefix(input.brandCode)}${Date.now()}`
  const brandApiResponse = JSON.stringify({
    ok: true,
    brandCode: input.brandCode,
    brandTicketNo,
    brandTicketStatus: "assigned",
    brandEngineerName: "Ramesh",
    dealerCode: config.dealerCode,
    timestamp: new Date().toISOString(),
    mock: true,
  })

  const record = await db.elecBrandServiceRequest.create({
    data: {
      tenantId,
      brandConfigId: config.id,
      serviceRequestId: input.serviceRequestId ?? null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      productBrand: input.productBrand,
      productModel: input.productModel,
      serialNumber: input.serialNumber,
      issueDescription: input.issueDescription,
      brandTicketNo,
      brandTicketStatus: "assigned",
      brandEngineerName: "Ramesh",
      brandApiResponse,
      status: "registered",
      lastSyncAt: new Date(),
    },
  })

  return record
}

// ─── checkBrandTicketStatus ───────────────────────────────────────────────────
// MOCK brand API: deterministic state-machine progression for test convenience.
//   registered  → scheduled (+ brandScheduledAt)
//   scheduled   → in_progress
//   in_progress → resolved   (+ brandResolvedAt)

export async function checkBrandTicketStatus(tenantId: string, brandServiceRequestId: string) {
  const record = await db.elecBrandServiceRequest.findFirst({
    where: { id: brandServiceRequestId, tenantId },
  })
  if (!record) throw new Error(`Brand service request ${brandServiceRequestId} not found`)

  let nextStatus: string = record.status
  const patch: {
    status?: string
    brandTicketStatus?: string
    brandScheduledAt?: Date
    brandResolvedAt?: Date
    brandResolutionNotes?: string
    lastSyncAt: Date
  } = { lastSyncAt: new Date() }

  switch (record.status) {
    case "registered":
      nextStatus = "scheduled"
      patch.status = nextStatus
      patch.brandTicketStatus = "scheduled"
      patch.brandScheduledAt = new Date()
      break
    case "scheduled":
      nextStatus = "in_progress"
      patch.status = nextStatus
      patch.brandTicketStatus = "in_progress"
      break
    case "in_progress":
      nextStatus = "resolved"
      patch.status = nextStatus
      patch.brandTicketStatus = "resolved"
      patch.brandResolvedAt = new Date()
      patch.brandResolutionNotes = "Service completed by brand engineer. Mock resolution."
      break
    default:
      // already resolved / rejected / cancelled — no change.
      break
  }

  // Append the latest brand API response.
  const updated = await db.elecBrandServiceRequest.update({
    where: { id: record.id },
    data: {
      ...patch,
      brandApiResponse: JSON.stringify({
        ok: true,
        previousStatus: record.status,
        nextStatus,
        brandTicketNo: record.brandTicketNo,
        timestamp: new Date().toISOString(),
        mock: true,
      }),
    },
  })

  return updated
}

// ─── syncAllBrandTickets ───────────────────────────────────────────────────────

export async function syncAllBrandTickets(tenantId: string): Promise<number> {
  const open = await db.elecBrandServiceRequest.findMany({
    where: {
      tenantId,
      status: { in: ["registered", "scheduled", "in_progress"] },
    },
    select: { id: true },
  })
  let updated = 0
  for (const r of open) {
    try {
      await checkBrandTicketStatus(tenantId, r.id)
      updated++
    } catch (e) {
      // log + continue — one bad ticket shouldn't abort the whole sync.
      console.error(`[brand-service-sync] failed for ${r.id}:`, e)
    }
  }
  return updated
}

// ─── listBrandServiceRequests ─────────────────────────────────────────────────

export async function listBrandServiceRequests(tenantId: string, filter: BrandServiceRequestListFilter) {
  const where: {
    tenantId: string
    brandConfigId?: string
    status?: string
    createdAt?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (filter.brandConfigId) where.brandConfigId = filter.brandConfigId
  if (filter.status) where.status = filter.status
  if (filter.dateRange) {
    where.createdAt = {}
    if (filter.dateRange.from) where.createdAt.gte = filter.dateRange.from
    if (filter.dateRange.to) where.createdAt.lte = filter.dateRange.to
  }

  const [requests, total] = await Promise.all([
    db.elecBrandServiceRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
      include: {
        brandConfig: { select: { id: true, brandCode: true, brandName: true } },
        serviceRequest: { select: { id: true, ticketNo: true, status: true } },
      },
    }),
    db.elecBrandServiceRequest.count({ where }),
  ])

  return { requests, total, page: filter.page, pageSize: filter.pageSize }
}

// ─── getBrandServiceRequestById ───────────────────────────────────────────────

export async function getBrandServiceRequestById(tenantId: string, id: string) {
  return db.elecBrandServiceRequest.findFirst({
    where: { id, tenantId },
    include: {
      brandConfig: true,
      serviceRequest: { select: { id: true, ticketNo: true, status: true, issueDescription: true } },
    },
  })
}

// ─── webhookHandler ───────────────────────────────────────────────────────────
// PUBLIC endpoint — caller is responsible for signature verification (mock here:
// we accept any signature, but real deployment would HMAC-verify against the
// brand config's apiWebhookSecret).

export async function webhookHandler(
  tenantId: string,
  brandCode: string,
  payload: WebhookPayload,
  _signature?: string,
) {
  const config = await db.elecBrandServiceApiConfig.findFirst({
    where: { tenantId, brandCode },
  })
  if (!config) throw new Error(`No brand config for ${brandCode}`)

  // Look up the request — by brandRequestId (our internal id) OR brandTicketNo.
  let record = null
  if (payload.brandRequestId) {
    record = await db.elecBrandServiceRequest.findFirst({
      where: { id: payload.brandRequestId, tenantId },
    })
  }
  if (!record && payload.brandTicketNo) {
    record = await db.elecBrandServiceRequest.findFirst({
      where: { brandTicketNo: payload.brandTicketNo, tenantId },
    })
  }
  if (!record) throw new Error(`Brand service request not found for webhook event ${payload.event}`)

  const patch: {
    brandTicketStatus?: string
    brandEngineerName?: string
    brandEngineerPhone?: string
    brandScheduledAt?: Date
    brandResolvedAt?: Date
    brandResolutionNotes?: string
    partsUsedByBrand?: string
    warrantyCovered?: boolean
    customerPaidAmount?: number
    status?: string
    lastSyncAt: Date
  } = { lastSyncAt: new Date() }

  if (payload.brandTicketStatus) patch.brandTicketStatus = payload.brandTicketStatus
  if (payload.engineerName) patch.brandEngineerName = payload.engineerName
  if (payload.engineerPhone) patch.brandEngineerPhone = payload.engineerPhone
  if (payload.scheduledAt) patch.brandScheduledAt = new Date(payload.scheduledAt)
  if (payload.resolvedAt) patch.brandResolvedAt = new Date(payload.resolvedAt)
  if (payload.resolutionNotes) patch.brandResolutionNotes = payload.resolutionNotes
  if (payload.partsUsed) patch.partsUsedByBrand = payload.partsUsed
  if (typeof payload.warrantyCovered === "boolean") patch.warrantyCovered = payload.warrantyCovered
  if (typeof payload.customerPaidAmount === "number") patch.customerPaidAmount = payload.customerPaidAmount

  // Map brand event to our internal status (best-effort).
  const eventStatusMap: Record<string, string> = {
    scheduled: "scheduled",
    in_progress: "in_progress",
    "in-progress": "in_progress",
    resolved: "resolved",
    rejected: "rejected",
    cancelled: "cancelled",
    cancelled_by_brand: "cancelled",
  }
  const eventKey = (payload.event || payload.brandTicketStatus || "").toLowerCase()
  if (eventStatusMap[eventKey]) patch.status = eventStatusMap[eventKey]

  const updated = await db.elecBrandServiceRequest.update({
    where: { id: record.id },
    data: patch,
  })

  return { ok: true, id: updated.id, status: updated.status }
}

// ─── getBrandServiceStats ─────────────────────────────────────────────────────

export async function getBrandServiceStats(
  tenantId: string,
  dateRange?: { from?: Date; to?: Date },
): Promise<BrandServiceStats> {
  const where: {
    tenantId: string
    createdAt?: { gte?: Date; lte?: Date }
  } = { tenantId }
  if (dateRange) {
    where.createdAt = {}
    if (dateRange.from) where.createdAt.gte = dateRange.from
    if (dateRange.to) where.createdAt.lte = dateRange.to
  }

  const requests = await db.elecBrandServiceRequest.findMany({
    where,
    select: {
      id: true,
      status: true,
      warrantyCovered: true,
      customerPaidAmount: true,
      createdAt: true,
      brandResolvedAt: true,
      brandConfigId: true,
      brandConfig: { select: { brandCode: true } },
    },
  })

  const total = requests.length
  const byBrandMap = new Map<string, number>()
  const byStatus: Record<string, number> = {}
  let warrantyCoveredCount = 0
  let customerPaidTotal = 0
  let resolutionHoursSum = 0
  let resolvedCount = 0

  for (const r of requests) {
    const brandCode = r.brandConfig?.brandCode || "UNKNOWN"
    byBrandMap.set(brandCode, (byBrandMap.get(brandCode) || 0) + 1)
    byStatus[r.status] = (byStatus[r.status] || 0) + 1
    if (r.warrantyCovered) warrantyCoveredCount++
    customerPaidTotal += r.customerPaidAmount || 0
    if (r.status === "resolved" && r.brandResolvedAt) {
      const hours = (r.brandResolvedAt.getTime() - r.createdAt.getTime()) / (1000 * 60 * 60)
      resolutionHoursSum += hours
      resolvedCount++
    }
  }

  const byBrand = Array.from(byBrandMap.entries())
    .map(([brandCode, count]) => ({ brandCode, count }))
    .sort((a, b) => b.count - a.count)

  return {
    total,
    byBrand,
    byStatus,
    warrantyCoveredPct: total > 0 ? Math.round((warrantyCoveredCount / total) * 100) : 0,
    avgResolutionHours: resolvedCount > 0 ? Math.round((resolutionHoursSum / resolvedCount) * 10) / 10 : null,
    customerPaidTotal,
  }
}
