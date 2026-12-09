import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { getInteractions, addInteraction, loadInteractionDB } from "@/lib/pharmacy-erp/interaction-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const url = new URL(req.url)
  const type = url.searchParams.get("type") || undefined
  const severity = url.searchParams.get("severity") || undefined
  const interactions = await getInteractions({ type, severity })
  return json({ interactions, count: interactions.length })
}
const schema = z.object({
  drugAGenericName: z.string(), drugBGenericName: z.string(),
  interactionType: z.string(), severity: z.string(),
  description: z.string(), recommendation: z.string(),
})
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  const interaction = await addInteraction(parsed.data)
  return json({ interaction }, 201)
}
