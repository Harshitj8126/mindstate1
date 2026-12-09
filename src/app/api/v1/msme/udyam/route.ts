import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { setUdyamProfile, getUdyamProfile } from "@/lib/msme-erp/udyam-service"
export const runtime = "nodejs"

const schema = z.object({
  udyamNumber: z.string(),
  enterpriseName: z.string(),
  activityType: z.enum(["manufacturing", "trading", "services"]),
  investmentCr: z.number(),
  turnoverCr: z.number(),
  employmentCount: z.number().int(),
  sectorCode: z.string().optional(),
  sectorName: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const profile = await getUdyamProfile(ctx.tenant.id)
  return json({ profile })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const profile = await setUdyamProfile(ctx.tenant.id, parsed.data)
    return json({ profile }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to set Udyam profile", 422)
  }
}
