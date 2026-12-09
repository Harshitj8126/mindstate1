import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { registerBrandTicket } from "@/lib/elec-erp/brand-service-api-service"
export const runtime = "nodejs"

const registerSchema = z.object({
  brandCode: z.string().min(1, "brandCode is required"),
  serviceRequestId: z.string().optional().nullable(),
  customerName: z.string().min(1, "customerName is required"),
  customerPhone: z.string().min(1, "customerPhone is required"),
  productBrand: z.string().min(1, "productBrand is required"),
  productModel: z.string().min(1, "productModel is required"),
  serialNumber: z.string().min(1, "serialNumber is required"),
  issueDescription: z.string().min(1, "issueDescription is required"),
})

// ─── POST /api/v1/electronics/brand-service-requests/register ────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = registerSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const request = await registerBrandTicket(ctx.tenant.id, parsed.data)
    return json({ request }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to register brand service ticket", 422)
  }
}
