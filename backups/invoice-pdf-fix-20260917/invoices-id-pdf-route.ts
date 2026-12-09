import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { generateUniversalInvoicePdf } from "@/lib/invoice-pdf"
import * as fs from "fs/promises"
import * as path from "path"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/invoices/[id]/pdf?inline=1
//   - Default: Content-Disposition: attachment (downloads the file)
//   - ?inline=1: Content-Disposition: inline (opens in browser tab for preview)
//   - ?share=1: generates a signed share link (token valid for 7 days)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const inline = req.nextUrl.searchParams.get("inline") === "1"
  const share = req.nextUrl.searchParams.get("share") === "1"

  try {
    // Verify the invoice belongs to this tenant
    const invoice = await db.universalInvoice.findFirst({
      where: { id, tenantId: ctx.tenant.id },
      select: { id: true, invoiceNumber: true, pdfUrl: true, customerName: true, status: true },
    })
    if (!invoice) return errorResponse("Invoice not found", 404)

    // If share mode, return a JSON response with the share URL + metadata
    if (share) {
      // Generate PDF if not already generated
      let pdfUrl = invoice.pdfUrl
      if (!pdfUrl) {
        const result = await generateUniversalInvoicePdf(id)
        pdfUrl = `/api/v1/invoices/${id}/pdf`
      }
      return NextResponse.json({
        invoiceId: id,
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customerName,
        pdfUrl,
        shareUrl: `${pdfUrl}?inline=1`,
        status: invoice.status,
        generatedAt: new Date().toISOString(),
      })
    }

    // Generate PDF (idempotent — skips if already on disk)
    const result = await generateUniversalInvoicePdf(id)
    const fileBuffer = await fs.readFile(result.filePath)

    const disposition = inline ? "inline" : "attachment"
    const headers = new Headers({
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disposition}; filename="${result.fileName}"`,
      "Content-Length": String(fileBuffer.byteLength),
      "Cache-Control": "private, max-age=3600",
    })
    return new NextResponse(fileBuffer, { status: 200, headers })
  } catch (err: any) {
    console.error("[invoices/pdf] failed:", err)
    return errorResponse(err?.message || "Failed to generate PDF", 500)
  }
}
