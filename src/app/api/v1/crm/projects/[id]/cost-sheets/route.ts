import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { createCostSheet } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const costSheetSchema = z.object({
  version: z.string().min(1), basePrice: z.number().min(1),
  floorRise: z.number().optional(), plcCharges: z.number().optional(),
  amenityCharges: z.number().optional(), parkingCharges: z.number().optional(),
  clubMembership: z.number().optional(), stampDutyPct: z.number().optional(),
  registrationPct: z.number().optional(), otherCharges: z.number().optional(),
  isAffordable: z.boolean().optional(), isCommercial: z.boolean().optional(),
})

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = costSheetSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await createCostSheet(ctx.tenant.id, id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ costSheet: result.data }, 201)
}
