import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { prepareTdsReturn } from "@/lib/msme-erp/tds-service"
export const runtime = "nodejs"

const schema = z.object({
  returnType: z.enum(["24Q", "26Q", "27Q", "27EQ"]),
  quarter: z.number().int().min(1).max(4),
  fy: z.string(),
  deductorTan: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const ret = await prepareTdsReturn(ctx.tenant.id, parsed.data)
    return json({ return: ret }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to prepare TDS return", 422)
  }
}
