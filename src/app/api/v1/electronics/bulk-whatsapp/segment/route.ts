import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getTargetSegmentCustomers } from "@/lib/elec-erp/festival-broadcast-service"
export const runtime = "nodejs"

const schema = z.object({
  segment: z.string().min(1, "segment required"),
})

// ─── POST /api/v1/electronics/bulk-whatsapp/segment ─────────────────────────────
// Resolve a target segment into the list of customer phone numbers + count.
// Reuses the festival-broadcast segment resolver so bulk WhatsApp and festival
// broadcasts share the same segmentation logic.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await getTargetSegmentCustomers(ctx.tenant.id, parsed.data.segment)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to resolve segment", 422)
  }
}
