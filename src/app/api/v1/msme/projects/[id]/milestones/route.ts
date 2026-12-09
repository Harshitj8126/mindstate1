import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { addMilestone } from "@/lib/msme-erp/project-service"
export const runtime = "nodejs"

const schema = z.object({
  name: z.string(),
  description: z.string().optional(),
  dueDate: z.coerce.date().optional(),
  paymentPct: z.number(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const milestone = await addMilestone(ctx.tenant.id, id, parsed.data as any)
    return json({ milestone }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add milestone", 422)
  }
}
