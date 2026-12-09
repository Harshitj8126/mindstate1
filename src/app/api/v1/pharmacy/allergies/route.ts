import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const customerId = url.searchParams.get("customerId")
  if (!customerId) return errorResponse("customerId query parameter required", 422)
  const allergies = await db.medPatientAllergy.findMany({ where: { tenantId: ctx.tenant.id, customerId }, orderBy: { createdAt: "desc" } })
  return json({ allergies })
}
const schema = z.object({ customerId: z.string(), allergenName: z.string(), severity: z.string().optional(), notes: z.string().optional() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const allergy = await db.medPatientAllergy.create({ data: { tenantId: ctx.tenant.id, ...parsed.data, severity: parsed.data.severity || "moderate" } })
  return json({ allergy }, 201)
}
