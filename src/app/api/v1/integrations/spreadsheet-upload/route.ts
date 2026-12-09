import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export const runtime = "nodejs"
export const maxDuration = 60

// Scaffold: POST /api/v1/integrations/spreadsheet-upload
// Phase 2 (Excel/Google Sheets adapter) will accept a file upload + parse it.
// For Phase 1 this validates auth + accepts the upload placeholder.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can upload spreadsheets", 403)

  // Phase 2: parse the multipart file + route to the Excel/Sheets adapter.
  return json({
    status: "scaffold",
    message: "File upload received. Parser + adapter logic comes in Phase 2.",
  })
}
