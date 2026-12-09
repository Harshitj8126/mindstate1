import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { preparePfEsiReturn } from "@/lib/msme-erp/payroll-service"
export const runtime = "nodejs"

const schema = z.object({
  formType: z.enum(["ECR", "PSE"]),
  month: z.number().int().min(1).max(12),
  fy: z.string(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const ret = await preparePfEsiReturn(ctx.tenant.id, parsed.data as any)
    return json({ return: ret }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to prepare PF/ESI return", 422)
  }
}
