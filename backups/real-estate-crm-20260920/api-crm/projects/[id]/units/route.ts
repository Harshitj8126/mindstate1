import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { addUnit } from "@/lib/real-estate-crm"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 15

const unitSchema = z.object({
  unitNumber: z.string().min(1), wing: z.string().optional(),
  floor: z.number().optional(), configuration: z.string().min(1),
  carpetArea: z.number().min(1), builtUpArea: z.number().optional(),
  superBuiltUpArea: z.number().optional(), facing: z.string().optional(),
  basePrice: z.number().min(0), pricePerSqft: z.number().optional(),
})

// POST /api/v1/crm/projects/[id]/units
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = unitSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  const result = await addUnit(ctx.tenant.id, id, parsed.data)
  if (!result.success) return errorResponse(result.error, 400)
  return json({ unit: result.data }, 201)
}
