import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { calculateEmiTotal, type EmiInput } from "@/lib/real-estate-emi"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 30

const emiInputSchema = z.object({
  propertyPrice: z.number().min(1),
  state: z.string().min(1),
  gender: z.enum(["male", "female", "joint"]),
  isAffordable: z.boolean().default(false),
  isCommercial: z.boolean().default(false),
  isReadyToMove: z.boolean().default(false),
  loanPct: z.number().min(0).max(100).default(80),
  tenureMonths: z.number().min(1).max(360).default(240),
  interestRate: z.number().min(0).max(36).default(8.5),
  planType: z.enum(["CLP", "DP", "Flexi", "TimeLinked", "Subvention"]).default("CLP"),
  pmayEligible: z.boolean().default(false),
  pmayScheme: z.enum(["MIG-I", "MIG-II"]).optional(),
  pmayIncome: z.number().optional(),
})

// POST /api/v1/crm/emi/calculate
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "real_estate") return errorResponse("CRM is only available for Real Estate businesses", 403)

  const body = await req.json().catch(() => ({}))
  const parsed = emiInputSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const breakdown = calculateEmiTotal(parsed.data as EmiInput)
  return json({ breakdown })
}
