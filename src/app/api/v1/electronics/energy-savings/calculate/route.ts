import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { calculateSavings } from "@/lib/elec-erp/energy-savings-service"
export const runtime = "nodejs"

const calcSchema = z.object({
  productId: z.string().min(1, "productId is required"),
  comparisonProductId: z.string().optional().nullable(),
  hoursPerDayUsage: z.number().min(0, "hoursPerDayUsage must be ≥ 0"),
  daysPerYearUsage: z.number().int().min(0, "daysPerYearUsage must be ≥ 0"),
  electricityRate: z.number().min(0).optional(),
  customerPhone: z.string().optional().nullable(),
})

// ─── POST /api/v1/electronics/energy-savings/calculate ────────────────────────
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = calcSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const calc = await calculateSavings(ctx.tenant.id, parsed.data)
    return json({ calc }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to calculate savings", 422)
  }
}
