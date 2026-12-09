import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createForm457 } from "@/lib/msme-erp/samadhaan-service"
export const runtime = "nodejs"

const schema = z.object({ referenceInvoiceId: z.string() })

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await createForm457(ctx.tenant.id, parsed.data)
    return json(result, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create Form 457", 422)
  }
}
