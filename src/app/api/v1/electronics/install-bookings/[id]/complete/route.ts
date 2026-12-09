import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { markInstallCompleted } from "@/lib/elec-erp/install-service"
export const runtime = "nodejs"

const schema = z.object({
  installPhotosJson: z.string().optional(),
  installPhotos: z.array(z.string()).optional(),
  customerRating: z.number().min(1).max(5).optional(),
  customerFeedback: z.string().optional(),
})

// ─── POST /api/v1/electronics/install-bookings/[id]/complete ────────────────
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { body = {} }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const installPhotosJson =
      parsed.data.installPhotosJson ??
      (parsed.data.installPhotos ? JSON.stringify(parsed.data.installPhotos) : undefined)
    const booking = await markInstallCompleted(ctx.tenant.id, id, {
      installPhotosJson,
      customerRating: parsed.data.customerRating,
      customerFeedback: parsed.data.customerFeedback,
    })
    return json({ booking })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to complete install booking", 422)
  }
}
