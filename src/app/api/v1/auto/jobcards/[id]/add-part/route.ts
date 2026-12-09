import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"
import * as svc from "@/lib/auto-erp/auto-service"

export const runtime = "nodejs"

const bodySchema = z.object({
  partId: z.string().min(1),
  qty: z.number().int().min(1),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "auto_service") return errorResponse("Auto service only", 403)
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  try {
    const jobCard = await svc.addPartUsed(ctx.tenant.id, id, parsed.data.partId, parsed.data.qty)
    return json({ jobCard })
  } catch (e: any) {
    return errorResponse(e.message, 400)
  }
}
