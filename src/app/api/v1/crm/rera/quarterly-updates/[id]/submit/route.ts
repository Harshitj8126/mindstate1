import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { submitQuarterlyUpdate } from "@/lib/real-estate-rera"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const submitSchema = z.object({
  portalRef: z.string().optional(),
})

// POST /api/v1/crm/rera/quarterly-updates/[id]/submit
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = submitSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await submitQuarterlyUpdate(ctx.tenant.id, id, ctx.user.id, parsed.data.portalRef)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ update: result.data })
}
