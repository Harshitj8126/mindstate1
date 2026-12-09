import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateInvoicePdf } from "@/lib/kirana-invoice"
import * as fs from "fs/promises"

// ─── GET /api/v1/kirana/invoices/[id]/pdf ─────────────────────────────────────
// Generate (or re-use) the PDF invoice for an OrderEvent and stream it back to
// the client with Content-Type: application/pdf + Content-Disposition: attachment.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  let result
  try {
    result = await generateInvoicePdf(ctx.tenant.id, id)
  } catch (err: any) {
    const msg = err?.message || "Failed to generate PDF"
    if (msg.includes("not found")) return errorResponse(msg, 404)
    return errorResponse(msg, 500)
  }

  let buffer: Buffer
  try {
    buffer = await fs.readFile(result.filePath)
  } catch (err: any) {
    console.error("[kirana/invoices/pdf] file read failed:", err)
    return errorResponse("Generated PDF could not be read from disk", 500)
  }

  const safeFileName = (result.invoiceNumber || result.invoiceId).replace(/[^\w.-]/g, "_")
  return new Response(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeFileName}.pdf"`,
      "Content-Length": String(buffer.length),
      "Cache-Control": "no-store",
    },
  })
}
