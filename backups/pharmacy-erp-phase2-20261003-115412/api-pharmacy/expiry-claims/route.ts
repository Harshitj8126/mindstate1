// POST /api/v1/pharmacy/expiry-claims
// GET /api/v1/pharmacy/expiry-claims
import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getExpiryClaims, createExpiryClaim } from "@/lib/pharmacy-erp/expiry-claims-service"
import { getPurchaseReturns } from "@/lib/pharmacy-erp/supplier-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const claims = await getExpiryClaims(ctx.tenant.id)
  const returns = await getPurchaseReturns(ctx.tenant.id, "initiated")
  return json({ ...claims, existingReturns: returns })
}
const claimSchema = z.object({ batchIds: z.array(z.string()), supplierId: z.string() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any
  try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = claimSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try { const claim = await createExpiryClaim(ctx.tenant.id, parsed.data); return json({ claim }, 201) }
  catch (err: any) { return errorResponse(err?.message || "Failed to create expiry claim", 500) }
}
