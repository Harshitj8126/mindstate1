import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { createPolicy as onsitegoCreate } from "@/lib/elec-erp/onsitego-service"
import { createPolicy as gowarrantyCreate } from "@/lib/elec-erp/gowarranty-service"
export const runtime = "nodejs"

const createSchema = z.object({
  partnerCode: z.string().min(1, "partnerCode is required"),
  saleId: z.string().optional().nullable(),
  productId: z.string().optional().nullable(),
  customerName: z.string().min(1, "customerName is required"),
  customerPhone: z.string().min(1, "customerPhone is required"),
  customerEmail: z.string().optional().nullable(),
  planMonths: z.number().int().min(1, "planMonths must be a positive integer"),
  planPrice: z.number().min(0).optional().nullable(),
  coverage: z.string().optional().nullable(),
  productBrand: z.string().optional().nullable(),
  productModel: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/ext-warranty-sales ──────────────────────────────
// Creates an ElecExtWarrantySale via the partner's createPolicy. Dispatches
// based on partnerCode in the body.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const d = parsed.data
    // Verify the partnerCode is configured for this tenant.
    const partner = await db.elecExtWarrantyPartner.findFirst({
      where: { tenantId: ctx.tenant.id, partnerCode: d.partnerCode },
      select: { id: true, isActive: true },
    })
    if (!partner) return errorResponse(`Partner ${d.partnerCode} is not configured for this tenant`, 422)
    if (!partner.isActive) return errorResponse(`Partner ${d.partnerCode} is inactive`, 422)

    const options = {
      productId: d.productId ?? null,
      planPrice: d.planPrice ?? null,
      coverage: d.coverage ?? null,
    }

    const code = d.partnerCode.toUpperCase()
    const result =
      code === "ONSITEGO"
        ? await onsitegoCreate(
            ctx.tenant.id, d.saleId ?? null, d.planMonths,
            d.customerName, d.customerPhone, d.customerEmail ?? null,
            d.productBrand ?? null, d.productModel ?? null, d.serialNumber ?? null,
            options,
          )
        : code === "GOWARRANTY"
          ? await gowarrantyCreate(
              ctx.tenant.id, d.saleId ?? null, d.planMonths,
              d.customerName, d.customerPhone, d.customerEmail ?? null,
              d.productBrand ?? null, d.productModel ?? null, d.serialNumber ?? null,
              options,
            )
          : null

    if (!result) return errorResponse(`Unsupported partnerCode: ${d.partnerCode}`, 422)
    return json({ warrantySale: result.warrantySale, partnerPolicyNo: result.partnerPolicyNo, partnerPolicyPdfUrl: result.partnerPolicyPdfUrl, planPrice: result.planPrice, commissionPct: result.commissionPct, commissionAmount: result.commissionAmount, issuedAt: result.issuedAt, expiresAt: result.expiresAt }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create warranty sale", 422)
  }
}

// ─── GET /api/v1/electronics/ext-warranty-sales ───────────────────────────────
// list (filter: partnerId, status, dateRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const dateFrom = sp.get("dateFrom")
  const dateTo = sp.get("dateTo")
  try {
    const where: {
      tenantId: string
      partnerId?: string
      status?: string
      issuedAt?: { gte?: Date; lte?: Date }
    } = { tenantId: ctx.tenant.id }
    if (sp.get("partnerId")) where.partnerId = sp.get("partnerId") as string
    if (sp.get("status")) where.status = sp.get("status") as string
    if (dateFrom || dateTo) {
      where.issuedAt = {}
      if (dateFrom) where.issuedAt.gte = new Date(dateFrom)
      if (dateTo) where.issuedAt.lte = new Date(dateTo)
    }

    const [sales, total] = await Promise.all([
      db.elecExtWarrantySale.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          partner: { select: { id: true, partnerCode: true, partnerName: true } },
          sale: { select: { id: true, invoiceNumber: true, saleDate: true } },
        },
      }),
      db.elecExtWarrantySale.count({ where }),
    ])
    return json({ sales, total, page, pageSize })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list warranty sales", 422)
  }
}
