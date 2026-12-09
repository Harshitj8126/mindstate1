import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { deductTds, getTdsChallans } from "@/lib/msme-erp/tds-service"
export const runtime = "nodejs"

const schema = z.object({
  billId: z.string().optional(),
  sectionCode: z.string(),
  deducteeContactId: z.string().optional(),
  deducteeName: z.string(),
  deducteePan: z.string().optional(),
  amountPaid: z.number(),
  tdsRatePct: z.number().optional(),
})

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const filter: any = {}
  if (url.searchParams.get("sectionCode")) filter.sectionCode = url.searchParams.get("sectionCode")!
  if (url.searchParams.get("status")) filter.status = url.searchParams.get("status")!
  if (url.searchParams.get("startDate")) filter.startDate = new Date(url.searchParams.get("startDate")!)
  if (url.searchParams.get("endDate")) filter.endDate = new Date(url.searchParams.get("endDate")!)
  try {
    const challans = await getTdsChallans(ctx.tenant.id, filter)
    return json({ challans })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch challans", 422)
  }
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const challan = await deductTds(ctx.tenant.id, parsed.data)
    return json({ challan }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to deduct TDS", 422)
  }
}
