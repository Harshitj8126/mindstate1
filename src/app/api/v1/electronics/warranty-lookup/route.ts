import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

// Both GET and POST on /api/v1/electronics/warranty-lookup are customer-facing
// warranty check routes — the chatbot and the dashboard call them to answer
// "Is my Samsung TV still under warranty?".
//
// GET  ?serial=ABC123        → returns the warranty for a single product by serial
// POST { customerPhone }    → returns ALL of this customer's purchases with the
//                              warranty status of each (live computed from
//                              warrantyEndDate vs today).

// ─── GET — serial lookup ────────────────────────────────────────────────────
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const serial = req.nextUrl.searchParams.get("serial")?.trim()
  if (!serial) return errorResponse("Query parameter 'serial' is required", 400)

  // Match by serial OR by invoice number (some customers only have the invoice).
  const sale = await db.elecSale.findFirst({
    where: {
      tenantId: ctx.tenant.id,
      OR: [
        { serialNumber: { contains: serial } },
        { invoiceNumber: { contains: serial } },
      ],
    },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true, category: true, warrantyMonths: true } },
    },
  })

  if (!sale) {
    return json({ found: false, sale: null, message: `No warranty record found for serial/invoice '${serial}'.` }, 404)
  }

  const now = new Date()
  const expiry = new Date(sale.warrantyEndDate)
  const isUnderWarranty = sale.status !== "returned" && expiry >= now
  const daysLeft = Math.ceil((expiry.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))

  // Also surface any warranty-card knowledge docs uploaded for this serial
  // (OCR-extracted) — gives the chatbot something to cite from the RAG side.
  const knowledgeDocs = await db.knowledgeDocument.findMany({
    where: {
      tenantId: ctx.tenant.id,
      content: { contains: serial },
    },
    select: { id: true, originalName: true, createdAt: true },
    take: 5,
  })

  return json({
    found: true,
    sale: {
      id: sale.id,
      invoiceNumber: sale.invoiceNumber,
      customerName: sale.customerName,
      customerPhone: sale.customerPhone,
      productName: sale.productName,
      product: sale.product,
      serialNumber: sale.serialNumber,
      salePrice: sale.salePrice,
      saleDate: sale.saleDate,
      warrantyStartDate: sale.warrantyStartDate,
      warrantyEndDate: sale.warrantyEndDate,
      status: sale.status,
    },
    warranty: {
      isUnderWarranty,
      daysLeft,
      expiresOn: sale.warrantyEndDate,
      coverageMonths: sale.product?.warrantyMonths || null,
      status: isUnderWarranty ? "active" : sale.status === "returned" ? "voided_return" : "expired",
    },
    linkedKnowledgeDocs: knowledgeDocs,
  })
}

// ─── POST — phone lookup (all purchases for a customer) ────────────────────
const phoneSchema = z.object({
  customerPhone: z.string().min(4, "Phone number is required"),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "electronics") {
    return errorResponse("Electronics module is only available for electronics businesses", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = phoneSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }

  const phone = parsed.data.customerPhone.trim()

  const sales = await db.elecSale.findMany({
    where: {
      tenantId: ctx.tenant.id,
      customerPhone: { contains: phone },
    },
    orderBy: { warrantyEndDate: "desc" },
    include: {
      product: { select: { id: true, name: true, brand: true, model: true, category: true, warrantyMonths: true } },
    },
    take: 100,
  })

  const now = new Date()
  const purchases = sales.map((s) => {
    const expiry = new Date(s.warrantyEndDate)
    const isUnderWarranty = s.status !== "returned" && expiry >= now
    const daysLeft = Math.ceil((expiry.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
    return {
      id: s.id,
      invoiceNumber: s.invoiceNumber,
      productName: s.productName,
      product: s.product,
      serialNumber: s.serialNumber,
      saleDate: s.saleDate,
      warrantyStartDate: s.warrantyStartDate,
      warrantyEndDate: s.warrantyEndDate,
      salePrice: s.salePrice,
      status: s.status,
      warranty: {
        isUnderWarranty,
        daysLeft,
        coverageMonths: s.product?.warrantyMonths || null,
        status: isUnderWarranty ? "active" : s.status === "returned" ? "voided_return" : "expired",
      },
    }
  })

  const activeCount = purchases.filter((p) => p.warranty.isUnderWarranty).length
  const expiringSoonCount = purchases.filter(
    (p) => p.warranty.isUnderWarranty && (p.warranty.daysLeft ?? 0) <= 30,
  ).length

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "elec_warranty_lookup",
    properties: {
      customerPhone: phone,
      purchasesCount: purchases.length,
      activeWarrantyCount: activeCount,
    },
  })

  return json({
    customerPhone: phone,
    total: purchases.length,
    activeWarrantyCount: activeCount,
    expiringSoonCount,
    purchases,
  })
}
