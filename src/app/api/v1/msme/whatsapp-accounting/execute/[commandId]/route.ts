import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { executeCommand } from "@/lib/msme-erp/whatsapp-accounting-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ commandId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { commandId } = await params
  try {
    const result = await executeCommand(ctx.tenant.id, commandId)
    return json(result)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to execute WhatsApp command", 422)
  }
}
