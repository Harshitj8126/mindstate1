import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { checkDrugInteractions } from "@/lib/pharmacy-erp/interaction-service"
export const runtime = "nodejs"
const schema = z.object({ drugIds: z.array(z.string()), patientAllergies: z.array(z.string()).optional() })
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const results = await checkDrugInteractions(parsed.data.drugIds, parsed.data.patientAllergies || [])
  return json({ interactions: results, count: results.length })
}
