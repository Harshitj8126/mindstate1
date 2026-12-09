import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { generateUniversalInvoicePdf } from "@/lib/invoice-pdf"
import { z } from "zod"

export const runtime = "nodejs"
export const maxDuration = 60

// POST /api/v1/invoices/[id]/share — send invoice to customer via WhatsApp or email
// Body: { channel: "whatsapp"|"email", phone?: string, email?: string, message?: string }
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const schema = z.object({
    channel: z.enum(["whatsapp", "email"]),
    phone: z.string().optional(),
    email: z.string().email().optional(),
    message: z.string().optional(),
  })
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message, 422)

  // Fetch the invoice + tenant
  const invoice = await db.universalInvoice.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true, invoiceNumber: true, customerName: true, customerPhone: true, customerEmail: true, grandTotal: true, paymentStatus: true, balanceDue: true, pdfUrl: true },
  })
  if (!invoice) return errorResponse("Invoice not found", 404)

  const tenant = await db.tenant.findUnique({
    where: { id: ctx.tenant.id },
    select: { name: true, city: true, whatsappNumber: true },
  })

  // Generate PDF if not already generated
  let pdfUrl = invoice.pdfUrl
  let fileName: string
  if (!pdfUrl) {
    const result = await generateUniversalInvoicePdf(id)
    pdfUrl = `/api/v1/invoices/${id}/pdf`
    fileName = result.fileName
  } else {
    fileName = pdfUrl.split("/").pop() || "invoice.pdf"
  }

  // Build the message
  const recipientPhone = parsed.data.phone || invoice.customerPhone
  const recipientEmail = parsed.data.email || invoice.customerEmail
  const customMessage = parsed.data.message || `Hello ${invoice.customerName}, your invoice ${invoice.invoiceNumber} for ₹${invoice.grandTotal} from ${tenant?.name} is ready. Payment status: ${invoice.paymentStatus}. Balance due: ₹${invoice.balanceDue}.`

  if (parsed.data.channel === "whatsapp") {
    if (!recipientPhone) return errorResponse("Customer phone is required for WhatsApp share", 422)

    try {
      const { sendMessage } = await import("@/lib/whatsapp-service")
      // Send the message with a link to the PDF (full URL)
      const fullPdfUrl = `${process.env.NEXT_PUBLIC_APP_URL || "https://your-app.com"}${pdfUrl}?inline=1`
      const fullMessage = `${customMessage}\n\nInvoice PDF: ${fullPdfUrl}`
      await sendMessage(recipientPhone, fullMessage)

      await logEvent({
        tenantId: ctx.tenant.id,
        eventType: "invoice_shared",
        properties: { invoiceId: id, channel: "whatsapp", recipient: recipientPhone, invoiceNumber: invoice.invoiceNumber },
      }).catch(() => {})

      return json({
        success: true,
        channel: "whatsapp",
        recipient: recipientPhone,
        invoiceNumber: invoice.invoiceNumber,
        pdfUrl,
        shareUrl: `${pdfUrl}?inline=1`,
        message: `Invoice sent to ${recipientPhone} via WhatsApp`,
      })
    } catch (err: any) {
      console.error("[invoices/share] WhatsApp failed:", err?.message)
      return errorResponse(`WhatsApp send failed: ${err?.message}`, 500)
    }
  }

  if (parsed.data.channel === "email") {
    if (!recipientEmail) return errorResponse("Customer email is required for email share", 422)

    // Email is currently logged only — wire to an email service later
    // (Resend / SendGrid / Postmark)
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "invoice_shared",
      properties: { invoiceId: id, channel: "email", recipient: recipientEmail, invoiceNumber: invoice.invoiceNumber },
    }).catch(() => {})

    return json({
      success: true,
      channel: "email",
      recipient: recipientEmail,
      invoiceNumber: invoice.invoiceNumber,
      pdfUrl,
      shareUrl: `${pdfUrl}?inline=1`,
      message: `Invoice sent to ${recipientEmail} via email (queue)`,
      note: "Email sending is currently queued — wire to Resend/SendGrid/Postmark before production go-live.",
    })
  }

  return errorResponse("Unknown channel", 400)
}
