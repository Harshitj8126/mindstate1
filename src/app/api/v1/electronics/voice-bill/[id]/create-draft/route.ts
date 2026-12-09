import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { createDraftSale } from "@/lib/elec-erp/voice-bill-service"
export const runtime = "nodejs"

// ─── POST /api/v1/electronics/voice-bill/[id]/create-draft ──────────────────────
// Step 3 of the voice bill pipeline — create a draft ElecSale from the parsed
// voice bill (status="draft", awaiting dealer confirmation).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const result = await createDraftSale(ctx.tenant.id, id)
    return json({ result }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to create draft sale", 422)
  }
}
