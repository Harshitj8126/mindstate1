import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse } from "@/lib/api-helpers"
import { receiveInstagramBooking } from "@/lib/clinic/multi-channel-coordinator"
export const runtime = "nodejs"

const schema = z.object({
  tenantId: z.string(),
  senderId: z.string(),
  text: z.string(),
  connectedChannelId: z.string(),
  buttonPayload: z.string().optional(),
})

export async function POST(req: NextRequest) {
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const result = await receiveInstagramBooking(parsed.data)
    return json(result, result.appointment ? 201 : 200)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to process Instagram booking", 422)
  }
}
