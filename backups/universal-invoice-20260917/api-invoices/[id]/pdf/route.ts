import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { generateUniversalInvoicePdf } from "@/lib/invoice-pdf"
import * as fs from "fs/promises"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/invoices/[id]/pdf — generate + download PDF
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  try {
    const result = await generateUniversalInvoicePdf(id)
    const fileBuffer = await fs.readFile(result.filePath)
    const headers = new Headers({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
    })
    return new NextResponse(fileBuffer, { status: 200, headers })
  } catch (err: any) {
    console.error("[invoices/pdf] failed:", err)
    return errorResponse(err?.message || "Failed to generate PDF", 500)
  }
}
