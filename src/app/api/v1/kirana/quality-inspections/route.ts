import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import {
  createQualityInspection,
  getQualityInspections,
  type QualityInspectionInput,
} from "@/lib/kirana-purchase-returns"
import { z } from "zod"

// ─── GET /api/v1/kirana/quality-inspections?purchaseReturnId=&productId=&status=&limit=&offset= ──
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const purchaseReturnId = params.get("purchaseReturnId") || undefined
  const productId = params.get("productId") || undefined
  const status = params.get("status") || undefined
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 50)))
  const offset = Math.max(0, Number(params.get("offset") || 0))

  try {
    const result = await getQualityInspections(ctx.tenant.id, {
      purchaseReturnId,
      productId,
      status,
      limit,
      offset,
    })
    return json({ ...result, limit, offset })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch quality inspections", 500)
  }
}

// ─── POST /api/v1/kirana/quality-inspections ─────────────────────────────────
const defectSchema = z.object({
  type: z.string().min(1).max(60),
  severity: z.enum(["low", "medium", "high"]),
  count: z.number().int().positive(),
  notes: z.string().max(300).optional(),
})

const createSchema = z.object({
  purchaseReturnId: z.string().optional(),
  productId: z.string().optional(),
  productName: z.string().max(200).optional(),
  inspector: z.string().max(120).optional(),
  status: z.enum(["pending", "passed", "failed", "partial"]),
  defects: z.array(defectSchema).optional(),
  notes: z.string().max(1000).optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const rawBody = await req.json().catch(() => ({}))
  const body: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(rawBody)) {
    if (v === undefined || v === "") continue
    body[k] = v
  }
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  try {
    const record = await createQualityInspection(ctx.tenant.id, {
      purchaseReturnId: parsed.data.purchaseReturnId,
      productId: parsed.data.productId,
      productName: parsed.data.productName,
      inspector: parsed.data.inspector,
      status: parsed.data.status as QualityInspectionInput["status"],
      defects: parsed.data.defects,
      notes: parsed.data.notes,
      createdBy: ctx.user.id,
    })

    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: {
        action: "kirana_quality_inspection_created",
        inspectionId: record.id,
        status: record.status,
      },
    }).catch(() => {})

    return json({ qualityInspection: record }, 201)
  } catch (err: any) {
    const msg = err?.message || "Failed to create quality inspection"
    if (/not found|required/i.test(msg)) return errorResponse(msg, 400)
    return errorResponse(msg, 500)
  }
}
