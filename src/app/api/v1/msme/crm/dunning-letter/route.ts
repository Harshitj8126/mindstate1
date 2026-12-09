import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { generateDunningLetter } from "@/lib/msme-erp/crm-msme-service"
export const runtime = "nodejs"

const schema = z.object({
  customerContactId: z.string(),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const letter = await generateDunningLetter(
      ctx.tenant.id, parsed.data.customerContactId, parsed.data.level as 1 | 2 | 3 | 4 | 5,
    )
    return json({ letter }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to generate dunning letter", 422)
  }
}
