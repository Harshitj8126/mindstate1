import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { parseTranscript } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/voice-bill/[id]/parse ─────────────────────────────
// Step 2 of the voice bill pipeline — LLM parse of the stored transcript.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await parseTranscript(ctx.tenant.id, id)
    return json({ result })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to parse transcript", 422)
  }
}
