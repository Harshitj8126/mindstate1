import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createAmcContract, getAmcContracts } from "@/lib/elec-erp/amc-service"
export const runtime = "nodejs"

const createSchema = z.object({
  saleId: z.string().optional().nullable(),
  customerName: z.string().min(1, "customerName is required"),
  customerPhone: z.string().min(1, "customerPhone is required"),
  customerAddress: z.string().optional().nullable(),
  customerZone: z.string().optional().nullable(),
  productId: z.string().optional().nullable(),
  serialId: z.string().optional().nullable(),
  serialNumber: z.string().optional().nullable(),
  contractType: z.string().optional(),
  contractPrice: z.number().min(0, "contractPrice must be ≥ 0"),
  contractStartDate: z.coerce.date(),
  contractMonths: z.number().int().min(1).optional(),
  serviceVisitsIncluded: z.number().int().min(0).optional(),
  partsCovered: z.array(z.string()).optional(),
  labourCovered: z.boolean().optional(),
  gasChargingCovered: z.boolean().optional(),
  notes: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/amc ──────────────────────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const contract = await createAmcContract(ctx.tenant.id, parsed.data)
    return json({ contract }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create AMC contract", 422)
  }
}

// ─── GET /api/v1/electronics/amc ────────────────────────────────────────────
// list (filter: status, customerPhone, expiryRange, page, pageSize)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = parseInt(sp.get("page") || "1", 10) || 1
  const pageSize = parseInt(sp.get("pageSize") || "20", 10) || 20
  const expiryFrom = sp.get("expiryFrom")
  const expiryTo = sp.get("expiryTo")
  try {
    const result = await getAmcContracts(ctx.tenant.id, {
      status: sp.get("status") || undefined,
      customerPhone: sp.get("customerPhone") || undefined,
      expiryRange: (expiryFrom || expiryTo)
        ? { from: expiryFrom ? new Date(expiryFrom) : undefined, to: expiryTo ? new Date(expiryTo) : undefined }
        : undefined,
      page,
      pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list AMC contracts", 422)
  }
}
