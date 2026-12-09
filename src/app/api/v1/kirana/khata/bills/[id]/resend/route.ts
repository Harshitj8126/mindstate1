import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { generateUPILink, formatINR } from "@/lib/kirana-upi"

// ─── POST /api/v1/kirana/khata/bills/[id]/resend ──────────────────────────
// Owner-initiated re-send of a KhataBill via WhatsApp. Bypasses the monthly
// billing cron's idempotency check (which only sends once per bill). Used
// by the dashboard's "Send Bill Now" button on the Bills sub-tab.
//
// Use cases:
//   - The customer lost the original WhatsApp bill + asks for it again.
//   - The owner wants to nudge a customer manually outside the 7d/15d/30d
//     reminder cadence.
//   - The original send failed (whatsappFailed > 0) + the owner wants to
//     retry.
//
// Returns: { sent: true, billId, whatsappResult }
export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  try {
    // Load the bill (tenant-scoped — defense-in-depth).
    const bill = await db.khataBill.findFirst({
      where: { id: params.id, tenantId: ctx.tenant.id },
    })
    if (!bill) {
      return errorResponse(`Bill ${params.id} not found`, 404)
    }

    // Load the tenant's UPI VPA for the payment link.
    const storeDirectory = await db.storeDirectory.findUnique({
      where: { tenantId: ctx.tenant.id },
      select: { upiVpa: true, upiName: true, name: true },
    })
    const upiConfig = storeDirectory?.upiVpa
      ? { vpa: storeDirectory.upiVpa, name: storeDirectory.upiName || storeDirectory.name }
      : null

    // Build the WhatsApp bill message (same template as sendMonthlyKhataBills).
    const periodDate = new Date(
      parseInt(bill.billingPeriod.slice(0, 4)),
      parseInt(bill.billingPeriod.slice(5, 7)) - 1,
      1,
    )
    const periodHuman = periodDate.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
    const upiLink = upiConfig
      ? generateUPILink({
          vpa: upiConfig.vpa,
          name: upiConfig.name,
          amount: bill.closingBalance,
          description: `Khata bill ${bill.billingPeriod}`,
          transactionId: bill.billNumber.replace(/[^a-zA-Z0-9]/g, "").slice(0, 35),
        })
      : null

    const message =
      `📊 Your ${ctx.tenant.name} khata bill for ${periodHuman}:\n\n` +
      `Opening balance: ${formatINR(bill.openingBalance)}\n` +
      `Purchases this month: ${formatINR(bill.totalPurchases)}\n` +
      `Payments this month: ${formatINR(bill.totalPayments)}\n` +
      `─────────────────────\n` +
      `Current outstanding: ${formatINR(bill.closingBalance)}\n` +
      `Credit limit: ${formatINR(bill.creditLimit)}\n` +
      `Available credit: ${formatINR(bill.availableCredit)}\n\n` +
      (upiLink
        ? `Pay now: ${upiLink}\n` +
          `Or pay partial: Reply with the amount (e.g. '5000')\n\n`
        : `Please visit the store to settle your balance.\n\n`) +
      `Thank you for shopping with us! 🙏`

    const waResult = await sendMessage(bill.customerPhone, message)

    // Audit-log the manual re-send.
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "khata_bill_resent",
      properties: {
        billId: bill.id,
        billNumber: bill.billNumber,
        customerId: bill.customerId,
        whatsappSuccess: waResult.success,
        messageId: waResult.messageId ?? null,
        sentBy: ctx.user.id,
      },
    }).catch(() => {})

    // Write an AiReminderLog row so the audit trail shows the re-send.
    await db.aiReminderLog.create({
      data: {
        tenantId: ctx.tenant.id,
        customerPhone: bill.customerPhone,
        reminderType: "khata_bill",
        status: waResult.success ? "sent" : "failed",
        messageId: waResult.messageId || null,
        khataBillId: bill.id,
        customerId: bill.customerId,
      },
    }).catch(() => {})

    return json({ sent: true, billId: bill.id, whatsappResult: waResult })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to resend bill", 500)
  }
}
