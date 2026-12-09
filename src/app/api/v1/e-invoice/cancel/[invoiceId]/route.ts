// E-invoice cancel IRN
import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { cancelIrn } from "@/lib/e-invoice-service"
export async function POST(req: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { invoiceId } = await params
  const body = await req.json().catch(() => ({}))
  try { await cancelIrn(invoiceId, body.reason || "Cancelled"); return json({ ok: true }) }
  catch (e: any) { return errorResponse(e.message, 400) }
}
