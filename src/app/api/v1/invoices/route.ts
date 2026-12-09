import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { createInvoice, type InvoiceLineItem } from "@/lib/invoice-engine"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/invoices?from=...&to=...&kind=...&status=...&customerId=...
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const from = req.nextUrl.searchParams.get("from")
  const to = req.nextUrl.searchParams.get("to")
  const kind = req.nextUrl.searchParams.get("kind")
  const status = req.nextUrl.searchParams.get("status")
  const customerId = req.nextUrl.searchParams.get("customerId")
  const paymentStatus = req.nextUrl.searchParams.get("paymentStatus")
  const limit = Math.min(Number(req.nextUrl.searchParams.get("limit") || "50"), 200)

  const where: any = { tenantId: ctx.tenant.id }
  if (kind) where.kind = kind
  if (status) where.status = status
  if (customerId) where.customerId = customerId
  if (paymentStatus) where.paymentStatus = paymentStatus
  if (from || to) {
    where.issuedAt = {}
    if (from) where.issuedAt.gte = new Date(from)
    if (to) where.issuedAt.lte = new Date(to)
  }

  const invoices = await db.universalInvoice.findMany({
    where,
    orderBy: { issuedAt: "desc" },
    take: limit,
    include: {
      items: { orderBy: { sortOrder: "asc" }, take: 50 },
      _count: { select: { payments: true } },
    },
    // Ensure pdfUrl is selected (default select returns all scalar fields)
  })
  // Add shareable URL per invoice for the UI
  // The API endpoint always generates the PDF on demand (idempotent), so the
  // download/share URLs are available even before the first PDF generation.
  const result = invoices.map((inv) => ({
    ...inv,
    pdfDownloadUrl: `/api/v1/invoices/${inv.id}/pdf`,
    pdfShareUrl: `/api/v1/invoices/${inv.id}/pdf?inline=1`,
    pdfShareMetadataUrl: `/api/v1/invoices/${inv.id}/pdf?share=1`,
    pdfWhatsAppShareUrl: `/api/v1/invoices/${inv.id}/share`,
    pdfStaticUrl: inv.pdfUrl, // populated after first generation
  }))
  return json({ invoices: result, count: result.length })
}

const itemSchema = z.object({
  itemType: z.enum(["service", "product", "package", "fee", "discount"]),
  referenceId: z.string().optional(),
  referenceType: z.string().optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  quantity: z.number().min(0.01).default(1),
  unit: z.string().optional(),
  unitPrice: z.number().min(0),
  discountPct: z.number().min(0).max(100).optional(),
  gstRate: z.number().min(0).max(100).optional(),
  hsnOrSac: z.string().optional(),
  stylistId: z.string().optional(),
})

const createSchema = z.object({
  kind: z.enum(["invoice", "credit_note", "purchase_bill", "quotation", "estimate", "proforma"]).optional(),
  customerId: z.string().optional(),
  appointmentId: z.string().optional(),
  customerName: z.string().min(1),
  customerPhone: z.string().optional(),
  customerEmail: z.string().email().optional(),
  customerGstin: z.string().optional(),
  customerAddress: z.string().optional(),
  customerState: z.string().optional(),
  items: z.array(itemSchema).min(1),
  notes: z.string().optional(),
  internalNotes: z.string().optional(),
  terms: z.string().optional(),
  footer: z.string().optional(),
  dueAt: z.string().optional(),
  referenceNumber: z.string().optional(),
  paymentStatus: z.enum(["unpaid", "partial", "paid"]).optional(),
  paymentMethod: z.string().optional(),
  paidAmount: z.number().min(0).optional(),
  cashierId: z.string().optional(),
  branchId: z.string().optional(),
  createdBy: z.string().optional(),
  templateName: z.string().optional(),
})

// POST /api/v1/invoices — universal create
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const result = await createInvoice(ctx.tenant.id, {
    ...parsed.data,
    dueAt: parsed.data.dueAt ? new Date(parsed.data.dueAt) : undefined,
    items: parsed.data.items as InvoiceLineItem[],
    cashierId: parsed.data.cashierId || ctx.user.id,
    createdBy: parsed.data.createdBy || "owner",
  })

  if (!result.success) return errorResponse(result.error, 400)

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "universal_invoice_created",
    properties: {
      invoiceId: result.data.invoiceId,
      invoiceNumber: result.data.invoiceNumber,
      grandTotal: result.data.grandTotal,
      kind: result.data.kind,
    },
  }).catch(() => {})

  return json({ invoice: result.data }, 201)
}
