import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { initiateClaim } from "@/lib/pharmacy-erp/insurance-service"
export const runtime = "nodejs"

const schema = z.object({
  customerId: z.string(),
  insurerName: z.string(),
  policyNumber: z.string(),
  tpaName: z.string().optional(),
  invoiceId: z.string().optional(),
  items: z.array(z.object({
    drugName: z.string(),
    quantity: z.number().positive(),
    unitPrice: z.number().positive(),
    lineTotal: z.number().positive(),
  })),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const claim = await initiateClaim(ctx.tenant.id, parsed.data)
    return json({ claim }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to initiate claim", 422)
  }
}
