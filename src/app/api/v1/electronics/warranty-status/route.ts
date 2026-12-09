import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import {
  getWarrantyStatus,
  getWarrantyStatusByPhone,
  getWarrantyStatusBySerial,
  getWarrantyStatusByInvoice,
} from "@/lib/elec-erp/warranty-card-service"
export const runtime = "nodejs"

// ─── GET /api/v1/electronics/warranty-status ────────────────────────────────
// warranty status lookup (query: saleId | customerPhone | serialNumber | invoiceNumber)
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const saleId = sp.get("saleId")
  const customerPhone = sp.get("customerPhone")
  const serialNumber = sp.get("serialNumber")
  const invoiceNumber = sp.get("invoiceNumber")
  if (!saleId && !customerPhone && !serialNumber && !invoiceNumber) {
    return errorResponse("Provide at least one of: saleId, customerPhone, serialNumber, invoiceNumber", 400)
  }
  try {
    if (saleId) {
      const status = await getWarrantyStatus(ctx.tenant.id, saleId)
      if (!status) return errorResponse("Sale not found", 404)
      return json({ status, scope: "sale" })
    }
    if (customerPhone) {
      const statuses = await getWarrantyStatusByPhone(ctx.tenant.id, customerPhone)
      return json({ statuses, scope: "customer" })
    }
    if (serialNumber) {
      const status = await getWarrantyStatusBySerial(ctx.tenant.id, serialNumber)
      if (!status) return errorResponse("Serial not found or no sale", 404)
      return json({ status, scope: "serial" })
    }
    if (invoiceNumber) {
      const status = await getWarrantyStatusByInvoice(ctx.tenant.id, invoiceNumber)
      if (!status) return errorResponse("Invoice not found", 404)
      return json({ status, scope: "invoice" })
    }
    return errorResponse("Invalid lookup", 400)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch warranty status", 422)
  }
}
