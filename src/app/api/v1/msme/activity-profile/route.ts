import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { setActivityProfile, getActivityProfile } from "@/lib/msme-erp/activity-profile-service"
export const runtime = "nodejs"

const schema = z.object({
  primaryActivityType: z.enum(["manufacturing", "trading", "services"]),
  subTypes: z.array(z.string()),
  secondaryActivities: z.array(z.string()).optional(),
  nicCode: z.string().optional(),
  nicDescription: z.string().optional(),
  investmentInr: z.number(),
  turnoverInr: z.number(),
  employmentCount: z.number().int(),
  womenOwned: z.boolean().optional(),
  scStOwner: z.boolean().optional(),
  minorityOwned: z.boolean().optional(),
  dateOfIncorporation: z.string().optional(),
  businessPan: z.string().optional(),
  address: z.string().optional(),
  state: z.string().optional(),
  district: z.string().optional(),
  pincode: z.string().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const profile = await getActivityProfile(ctx.tenant.id)
  return json({ profile })
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const profile = await setActivityProfile(ctx.tenant.id, {
      ...parsed.data,
      dateOfIncorporation: parsed.data.dateOfIncorporation ? new Date(parsed.data.dateOfIncorporation) : undefined,
    })
    return json({ profile }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to set activity profile", 422)
  }
}
