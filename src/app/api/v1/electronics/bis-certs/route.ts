import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { addCert, listCerts, type AddCertInput } from "@/lib/elec-erp/bis-cert-service"
export const runtime = "nodejs"

const addSchema = z.object({
  productId: z.string().optional(),
  productBrand: z.string().optional(),
  productModel: z.string().optional(),
  certNumber: z.string().min(1, "certNumber required"),
  certStandard: z.string().optional(),
  certIssuedAt: z.coerce.date().optional(),
  certValidUntil: z.coerce.date().optional(),
  certDocumentUrl: z.string().url().optional(),
  certifyingLabName: z.string().optional(),
  notes: z.string().optional(),
})

// ─── POST /api/v1/electronics/bis-certs ──────────────────────────────────────
// Add a BIS CRS cert. certNumber is globally unique — throws if duplicate.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = addSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const d = parsed.data
  const input: AddCertInput = {
    productId: d.productId,
    productBrand: d.productBrand,
    productModel: d.productModel,
    certNumber: d.certNumber,
    certStandard: d.certStandard,
    certIssuedAt: d.certIssuedAt,
    certValidUntil: d.certValidUntil,
    certDocumentUrl: d.certDocumentUrl,
    certifyingLabName: d.certifyingLabName,
    notes: d.notes,
  }
  try {
    const cert = await addCert(ctx.tenant.id, input)
    return json({ cert }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add BIS cert", 422)
  }
}

// ─── GET /api/v1/electronics/bis-certs ───────────────────────────────────────
// List BIS certs. Filter: productId, brand, validUntilFrom, validUntilTo,
// page, pageSize.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1)
  const pageSize = Math.min(Math.max(parseInt(sp.get("pageSize") || "20", 10) || 20, 1), 100)
  const productId = sp.get("productId") || undefined
  const brand = sp.get("brand") || undefined
  const validUntilFrom = sp.get("validUntilFrom")
  const validUntilTo = sp.get("validUntilTo")
  const validUntilRange =
    validUntilFrom || validUntilTo ? {
      from: validUntilFrom ? new Date(validUntilFrom) : undefined,
      to: validUntilTo ? new Date(validUntilTo) : undefined,
    } : undefined

  try {
    const result = await listCerts(ctx.tenant.id, {
      productId, brand, validUntilRange, page, pageSize,
    })
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to list BIS certs", 422)
  }
}
