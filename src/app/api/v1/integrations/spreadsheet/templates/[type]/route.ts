import { NextRequest } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { generateTemplate, TEMPLATES } from "@/lib/integrations/excel-connector"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/integrations/spreadsheet/templates/:type
// Downloads a starter template (.xlsx) with pre-headed canonical column names.
// Types: "ledger" | "party" | "budget" | "item"
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ type: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can download templates", 403)

  const { type } = await params
  const valid = TEMPLATES.find((t) => t.type === type)
  if (!valid) return errorResponse(`Unknown template type: ${type}. Available: ${TEMPLATES.map((t) => t.type).join(", ")}`, 400)

  try {
    const buffer = generateTemplate(type)
    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${valid.name}.xlsx"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (e: any) {
    return errorResponse(e?.message || "Failed to generate template", 400)
  }
}
