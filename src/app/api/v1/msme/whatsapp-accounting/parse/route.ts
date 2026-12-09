import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { parseCommand } from "@/lib/msme-erp/whatsapp-accounting-service"
export const runtime = "nodejs"

const schema = z.object({ rawCommand: z.string() })

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const command = await parseCommand(ctx.tenant.id, parsed.data.rawCommand)
    return json({ command }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to parse WhatsApp command", 422)
  }
}
