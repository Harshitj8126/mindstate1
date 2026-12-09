import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateQuarterlyUpdate } from "@/lib/real-estate-rera"
import { z } from "zod"

export const runtime = "nodejs"

const schema = z.object({
  projectId: z.string().min(1),
  quarter: z.number().int().min(1).max(4).optional(),
  year: z.number().int().min(2020).max(2030).optional(),
})

// POST /api/v1/crm/rera/quarterly-updates/generate
// Generates a RERA quarterly update for a project
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await generateQuarterlyUpdate(
    ctx.tenant.id,
    parsed.data.projectId,
    parsed.data.quarter,
    parsed.data.year,
  )

  if (!result.success) return errorResponse(result.error || "Failed to generate quarterly update", 422)
  return json({ update: result.data })
}
