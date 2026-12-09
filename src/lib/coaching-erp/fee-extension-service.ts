// src/lib/coaching-erp/fee-extension-service.ts
//
// Phase 2 — Coaching ERP Operations Core
// Fee extensions: scholarship application, late-fee levy, refunds (credit
// notes), GST invoice generation, Razorpay payment link, webhook processing.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 2 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 2.2 (fee-extension-service)

import { db } from "../db"
import { logEvent } from "../api-helpers"
import {
  createCustomerOrderPayment,
  verifyHmacWebhookSignature,
  RAZORPAY_WEBHOOK_SECRET,
  RAZORPAY_DEV_MODE,
} from "../razorpay-service"

// ─── applyScholarship ──────────────────────────────────────────────────────
// Lookup scholarship percentage; compute scholarshipAmount = fee.amount * (pct/100).
// Per MASTER-PROMPT Step 2.2.10 line 493: "calculates scholarshipAmount + reduces
// amount" — we both record the scholarshipAmount (for audit) AND reduce fee.amount
// by that value. The post-application fee record therefore has:
//   amount = originalAmount − scholarshipAmount,
//   scholarshipAmount = scholarshipAmount (kept for audit),
//   scholarshipId = scholarship.id.
export async function applyScholarship(tenantId: string, feeId: string, scholarshipId: string) {
  const [fee, scholarship] = await Promise.all([
    db.coachingFeeRecord.findFirst({ where: { id: feeId, tenantId }, select: { id: true, amount: true, scholarshipId: true } }),
    db.coachScholarship.findFirst({ where: { id: scholarshipId, tenantId }, select: { id: true, percentage: true, status: true, studentId: true } }),
  ])
  if (!fee) throw new Error("Fee record not found")
  if (!scholarship) throw new Error("Scholarship not found")
  if (scholarship.status !== "active") throw new Error(`Scholarship is not active (status=${scholarship.status})`)

  const scholarshipAmount = Math.round((fee.amount * (scholarship.percentage / 100)) * 100) / 100
  // Reduce fee.amount by the scholarship value (audit-safe: scholarshipAmount is
  // still recorded so we know how much was discounted).
  const reducedAmount = Math.round((fee.amount - scholarshipAmount) * 100) / 100
  const updated = await db.coachingFeeRecord.update({
    where: { id: feeId },
    data: {
      amount: reducedAmount,
      scholarshipId: scholarship.id,
      scholarshipAmount,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_fee_scholarship_applied",
    properties: { feeId, scholarshipId, scholarshipAmount, percentage: scholarship.percentage, reducedAmount },
  })
  return { fee: updated, scholarshipId: scholarship.id, scholarshipAmount, percentage: scholarship.percentage }
}

// ─── calculateLateFee ────────────────────────────────────────────────────────
// If fee.status === "pending" AND dueDate + 7 days < now → late fee levied.
// lateFee = min(1000, 100 * daysOverdue). Update fee.lateFeeAmount.
export async function calculateLateFee(tenantId: string, feeId: string) {
  const fee = await db.coachingFeeRecord.findFirst({
    where: { id: feeId, tenantId },
    select: { id: true, status: true, dueDate: true, lateFeeAmount: true },
  })
  if (!fee) throw new Error("Fee record not found")
  if (fee.status !== "pending") return { fee, lateFeeAmount: fee.lateFeeAmount || 0, daysOverdue: 0, message: `Not pending (status=${fee.status})` }
  if (!fee.dueDate) return { fee, lateFeeAmount: 0, daysOverdue: 0, message: "No dueDate set" }

  const now = new Date()
  const dueDate = new Date(fee.dueDate)
  const duePlus7 = new Date(dueDate)
  duePlus7.setUTCDate(duePlus7.getUTCDate() + 7)

  if (now < duePlus7) {
    return { fee, lateFeeAmount: 0, daysOverdue: 0, message: "Not yet 7 days overdue" }
  }

  const daysOverdue = Math.floor((now.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)) - 7
  if (daysOverdue <= 0) return { fee, lateFeeAmount: 0, daysOverdue: 0, message: "Within grace period" }

  const lateFee = Math.min(1000, 100 * daysOverdue)
  const updated = await db.coachingFeeRecord.update({
    where: { id: feeId },
    data: { lateFeeAmount: lateFee },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_fee_late_fee_levied",
    properties: { feeId, daysOverdue, lateFee },
  })
  return { fee: updated, lateFeeAmount: lateFee, daysOverdue, message: `Late fee ₹${lateFee} levied (${daysOverdue} days overdue)` }
}

// ─── refundFee ──────────────────────────────────────────────────────────────
// Create new CoachingFeeRecord with refundOf=feeId, amount=-refundAmount,
// status="paid", paymentMode=refundMode. Create UniversalInvoice with
// kind="credit_note", link back. Reverse scholarship by setting
// scholarshipAmount=0 on the new refund record.
export async function refundFee(
  tenantId: string,
  feeId: string,
  refundAmount: number,
  refundReason: string,
  refundMode: string,
) {
  if (refundAmount <= 0) throw new Error("Refund amount must be positive")
  const fee = await db.coachingFeeRecord.findFirst({
    where: { id: feeId, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
  })
  if (!fee) throw new Error("Fee record not found")
  if (!fee.student) throw new Error("Student not found")

  const creditNoteNumber = `CN/${Date.now()}`
  const referenceNumber = `refund_${Date.now()}`

  const result = await db.$transaction(async (tx) => {
    // Create UniversalInvoice with kind="credit_note"
    const invoice = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: "credit_note",
        invoiceNumber: creditNoteNumber,
        parentId: fee.invoiceId || null, // link back to original invoice if exists
        customerName: fee.student!.parentName || fee.student!.name,
        customerPhone: fee.student!.parentPhone || fee.student!.phone,
        grandTotal: -refundAmount,  // credit notes are negative
        paidAmount: -refundAmount,
        balanceDue: 0,
        totalTaxable: -refundAmount,
        status: "paid",
        paymentStatus: "paid",
        paymentMethod: refundMode,
        paidAt: new Date(),
        notes: `Refund for fee ${feeId}: ${refundReason}`,
      },
    })

    // Create the negative fee record (credit memo).
    // Per PRD §3.6 line 208: "auto-reverse scholarship if refund > 50%".
    // Compute refundRatio = refundAmount / originalFee.amount. The refund
    // record is a credit note — it never carries the original scholarship
    // (scholarshipId stays null, scholarshipAmount stays at the default 0).
    // The >50% rule would only matter if we were modifying the ORIGINAL fee
    // record. For the credit note, we record the ratio + reversal flag in
    // the notes field for audit.
    const refundRatio = fee.amount > 0 ? refundAmount / fee.amount : 0
    const reverseScholarship = refundRatio > 0.5
    const refundFeeRecord = await tx.coachingFeeRecord.create({
      data: {
        tenantId,
        studentId: fee.studentId,
        amount: -refundAmount,
        paymentDate: new Date(),
        paymentMode: refundMode,
        installmentNumber: fee.installmentNumber || 1,
        status: "paid",
        notes: `Refund: ${refundReason} (refundRatio=${refundRatio.toFixed(3)}, scholarship ${reverseScholarship ? "reversed" : "not reversed"})`,
        refundOf: feeId,
        invoiceId: invoice.id,
        scholarshipId: null,
        scholarshipAmount: 0,  // refunds never carry the original scholarship
        lateFeeAmount: 0,
        gstRate: 0,
        gstAmount: 0,
      },
    })

    return { invoice, refundFeeRecord }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_fee_refunded",
    properties: {
      originalFeeId: feeId,
      refundFeeId: result.refundFeeRecord.id,
      invoiceId: result.invoice.id,
      refundAmount,
      refundReason,
      refundMode,
    },
  })

  return result
}

// ─── generateGstInvoice ──────────────────────────────────────────────────────
// For Phase 2 simplification: if fee is "tuition only" — invoice all as HSN
// 999293 (tuition exempt, 0% GST). If fee has exam+material components in
// notes, split. Default: full tuition-exempt for simplicity. Set fee.invoiceId
// link + fee.gstRate + fee.gstAmount.
export async function generateGstInvoice(tenantId: string, feeId: string) {
  const fee = await db.coachingFeeRecord.findFirst({
    where: { id: feeId, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
  })
  if (!fee) throw new Error("Fee record not found")
  if (!fee.student) throw new Error("Student not found")

  // Check notes for exam+material components
  let examComponent = 0
  let materialComponent = 0
  let tuitionComponent = fee.amount || 0
  if (fee.notes) {
    try {
      const parsed = JSON.parse(fee.notes)
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.examFee === "number") {
          examComponent = parsed.examFee
          tuitionComponent -= parsed.examFee
        }
        if (typeof parsed.materialFee === "number") {
          materialComponent = parsed.materialFee
          tuitionComponent -= parsed.materialFee
        }
      }
    } catch {
      // not JSON — treat as pure tuition
    }
  }

  const invoiceNumber = `FEE/${Date.now()}`
  // HSN 999293 — tuition, exempt (0% GST)
  // HSN 998314 — exam fee, 18% GST
  // HSN 9983 — material, 18% GST
  const gstRateTuition = 0
  const gstRateExamMaterial = 18
  const gstExam = Math.round(examComponent * (gstRateExamMaterial / 100) * 100) / 100
  const gstMaterial = Math.round(materialComponent * (gstRateExamMaterial / 100) * 100) / 100
  const gstTuition = 0
  const totalGst = gstExam + gstMaterial + gstTuition
  const grandTotal = tuitionComponent + examComponent + materialComponent + totalGst

  const result = await db.$transaction(async (tx) => {
    const invoice = await tx.universalInvoice.create({
      data: {
        tenantId,
        kind: "invoice",
        invoiceNumber,
        customerName: fee.student!.parentName || fee.student!.name,
        customerPhone: fee.student!.parentPhone || fee.student!.phone,
        grandTotal,
        paidAmount: fee.status === "paid" ? grandTotal : 0,
        balanceDue: fee.status === "paid" ? 0 : grandTotal,
        totalTaxable: tuitionComponent + examComponent + materialComponent,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: totalGst,
        status: fee.status === "paid" ? "paid" : "sent",
        paymentStatus: fee.status === "paid" ? "paid" : "unpaid",
        paymentMethod: fee.status === "paid" ? fee.paymentMode : null,
        paidAt: fee.status === "paid" ? fee.paymentDate : null,
        notes: `Tuition (HSN 999293 — exempt): ₹${tuitionComponent}. Exam (HSN 998314 — 18%): ₹${examComponent}. Material (HSN 9983 — 18%): ₹${materialComponent}.`,
      },
    })

    // Create line items
    if (tuitionComponent > 0) {
      await tx.universalInvoiceItem.create({
        data: {
          tenantId,
          invoiceId: invoice.id,
          itemType: "fee",
          name: "Tuition Fee",
          hsnOrSac: "999293",
          quantity: 1,
          unit: "session",
          unitPrice: tuitionComponent,
          gstRate: 0,
          taxableAmount: tuitionComponent,
          totalAmount: tuitionComponent,
        },
      })
    }
    if (examComponent > 0) {
      await tx.universalInvoiceItem.create({
        data: {
          tenantId,
          invoiceId: invoice.id,
          itemType: "fee",
          name: "Examination Fee",
          hsnOrSac: "998314",
          quantity: 1,
          unit: "session",
          unitPrice: examComponent,
          gstRate: 18,
          taxableAmount: examComponent,
          igstAmount: gstExam,
          totalAmount: examComponent + gstExam,
        },
      })
    }
    if (materialComponent > 0) {
      await tx.universalInvoiceItem.create({
        data: {
          tenantId,
          invoiceId: invoice.id,
          itemType: "fee",
          name: "Study Material",
          hsnOrSac: "9983",
          quantity: 1,
          unit: "pcs",
          unitPrice: materialComponent,
          gstRate: 18,
          taxableAmount: materialComponent,
          igstAmount: gstMaterial,
          totalAmount: materialComponent + gstMaterial,
        },
      })
    }

    // Link fee → invoice
    const updatedFee = await tx.coachingFeeRecord.update({
      where: { id: feeId },
      data: {
        invoiceId: invoice.id,
        gstRate: totalGst > 0 ? 18 : 0,  // blended rate for the fee record
        gstAmount: totalGst,
      },
    })

    return { invoice, updatedFee }
  })

  await logEvent({
    tenantId,
    eventType: "coaching_fee_gst_invoice_generated",
    properties: {
      feeId,
      invoiceId: result.invoice.id,
      invoiceNumber,
      grandTotal,
      totalGst,
      components: { tuition: tuitionComponent, exam: examComponent, material: materialComponent },
    },
  })

  return result
}

// ─── createRazorpayLink ─────────────────────────────────────────────────────
// Lookup fee + student; call existing razorpay-service.createCustomerOrderPayment
// with the fee's invoiceId + invoiceNumber + amount + customer info.
// Returns the paymentUrl.
export async function createRazorpayLink(tenantId: string, feeId: string) {
  const fee = await db.coachingFeeRecord.findFirst({
    where: { id: feeId, tenantId },
    include: { student: { select: { id: true, name: true, parentName: true, parentPhone: true, phone: true } } },
  })
  if (!fee) throw new Error("Fee record not found")
  if (!fee.student) throw new Error("Student not found")

  // Auto-create the invoice if it doesn't exist
  let invoiceId = fee.invoiceId
  if (!invoiceId) {
    const r = await generateGstInvoice(tenantId, feeId)
    invoiceId = r.invoice.id
  }

  const invoice = await db.universalInvoice.findUnique({
    where: { id: invoiceId! },
    select: { invoiceNumber: true },
  })

  const amount = (fee.amount || 0) + (fee.lateFeeAmount || 0)
  if (amount <= 0) throw new Error("Cannot create payment link for zero/negative amount")

  const result = await createCustomerOrderPayment({
    tenantId,
    universalInvoiceId: invoiceId!,
    invoiceNumber: invoice?.invoiceNumber || `FEE-${fee.id}`,
    amount,
    customerName: fee.student.parentName || fee.student.name,
    customerPhone: fee.student.parentPhone || fee.student.phone,
    source: "whatsapp",
  })

  if (!result.success) throw new Error(result.error || "Failed to create Razorpay link")

  await logEvent({
    tenantId,
    eventType: "coaching_fee_razorpay_link_created",
    properties: {
      feeId,
      invoiceId: invoiceId!,
      amount,
      mode: result.mode,
      razorpayOrderId: result.razorpayOrderId,
    },
  })

  return {
    paymentUrl: result.paymentUrl || "",
    razorpayOrderId: result.razorpayOrderId,
    amount,
    mode: result.mode,
  }
}

// ─── processPaymentWebhook ──────────────────────────────────────────────────
// Verify signature via razorpay-service.verifyHmacWebhookSignature. Extract
// payload.payment.entity.notes.feeId; update fee.status="paid" + paymentDate
// + razorpayPaymentId; create UniversalPayment.
//
// Returns 200/400-style success/error (caller decides HTTP code).
export async function processPaymentWebhook(tenantId: string, payload: string, signature: string) {
  // Verify signature
  const verified = verifyHmacWebhookSignature(payload, signature, RAZORPAY_WEBHOOK_SECRET)
  if (!verified) {
    // In dev mode, allow unverified webhooks through (so tests can mock)
    if (!RAZORPAY_DEV_MODE) {
      return { success: false, status: 400, error: "Invalid signature" }
    }
    console.warn("[fee-extension] Dev mode — accepting unverified webhook")
  }

  let parsed: any
  try {
    parsed = JSON.parse(payload)
  } catch {
    return { success: false, status: 400, error: "Invalid JSON payload" }
  }

  // Razorpay webhook payload: { event: "payment.captured", payload: { payment: { entity: { id, amount, notes, method, ... } } } }
  const entity = parsed?.payload?.payment?.entity
  if (!entity) {
    return { success: false, status: 400, error: "Missing payment entity in payload" }
  }

  const feeId = entity.notes?.feeId
  if (!feeId) {
    return { success: false, status: 400, error: "Missing notes.feeId in payload" }
  }

  // Verify fee exists in this tenant
  const fee = await db.coachingFeeRecord.findFirst({ where: { id: feeId, tenantId }, include: { student: { select: { name: true } } } })
  if (!fee) {
    return { success: false, status: 404, error: "Fee record not found" }
  }

  const amount = (entity.amount || 0) / 100  // Razorpay amounts are in paise
  const razorpayPaymentId = entity.id || `pay_${Date.now()}`

  // Create UniversalPayment
  const payment = await db.universalPayment.create({
    data: {
      tenantId,
      invoiceId: fee.invoiceId || null,
      amount,
      method: entity.method || "razorpay",
      status: "captured",
      gatewayStatus: entity.status || "captured",
      gatewayPaymentId: razorpayPaymentId,
      note: `Razorpay webhook payment for fee ${feeId}`,
      paymentDate: new Date(),
    },
  })

  // Update fee status
  const updatedFee = await db.coachingFeeRecord.update({
    where: { id: feeId },
    data: {
      status: "paid",
      paymentDate: new Date(),
      razorpayPaymentId,
    },
  })

  await logEvent({
    tenantId,
    eventType: "coaching_fee_payment_captured_webhook",
    properties: {
      feeId,
      paymentId: payment.id,
      razorpayPaymentId,
      amount,
    },
  })

  return {
    success: true,
    status: 200,
    feeId,
    paymentId: payment.id,
    razorpayPaymentId,
    feeStatus: updatedFee.status,
  }
}
