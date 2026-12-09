// E-invoice QR code
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getQrCode } from "@/lib/e-invoice-service"
export async function GET(req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { invoiceId } = await params
  try { const result = await getQrCode(invoiceId); return json(result) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
