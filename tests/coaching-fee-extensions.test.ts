// tests/coaching-fee-extensions.test.ts
//
// Phase 2 — Coaching ERP Operations Core
// Tests: GST invoice (HSN 999293 tuition exempt), scholarship applied, late-fee
// auto-levy (T+7), refund creates credit note, refund reverses scholarship,
// Razorpay payment link generated, webhook updates fee status, WhatsApp fee
// reminder.
//
// Run via: `bun tests/coaching-fee-extensions.test.ts`

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  applyScholarship, calculateLateFee, refundFee, generateGstInvoice,
  createRazorpayLink, processPaymentWebhook,
} from "../src/lib/coaching-erp/fee-extension-service"
import { sendFeeReminder } from "../src/lib/coaching-erp/whatsapp-flows"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

async function run() {
  console.log("=== Phase 2 — Coaching Fee Extensions Test ===\n")

  const unique = Date.now()
  const tenant = await db.tenant.create({
    data: { name: `P2-Fee ${unique}`, businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `p2-fee-${unique}@test.com`, name: "P2 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const _token = signToken({ userId: user.id, tenantId: tenant.id, role: user.role })
  console.log(`  Tenant: ${tenant.id}`)

  let batch, student, fee
  try {
    // ─── Setup ────────────────────────────────────────────────────────────
    console.log("\nSetup: batch + student + pending fee...")
    batch = await db.coachingBatch.create({
      data: { tenantId: tenant.id, name: `P2-FeeB ${unique}`, course: "JEE Main", startDate: new Date(), timing: "07:00-10:00" },
    })
    student = await db.coachingStudent.create({
      data: { tenantId: tenant.id, name: "Fee Test Student", phone: "+919876550001", parentName: "Parent", parentPhone: "+919876550002", batchId: batch.id, courseName: "JEE Main" },
    })
    fee = await db.coachingFeeRecord.create({
      data: {
        tenantId: tenant.id, studentId: student.id, amount: 50000, paymentDate: new Date(),
        paymentMode: "upi", installmentNumber: 1, status: "pending",
        dueDate: new Date(Date.now() + 7 * 24 * 3600 * 1000), // due in 7 days
        notes: "Tuition only",
      },
    })

    // ─── 1. GST invoice auto-generated with HSN 999293 (tuition exempt) ──
    console.log("1. generateGstInvoice — HSN 999293 (tuition exempt, 0% GST)...")
    {
      const result = await generateGstInvoice(tenant.id, fee.id)
      assert(!!result.invoice.id, "generateGstInvoice returns invoice")
      assertEqual(result.invoice.kind, "invoice", "UniversalInvoice kind = invoice")

      // Verify HSN 999293 line item
      const items = await db.universalInvoiceItem.findMany({
        where: { invoiceId: result.invoice.id },
      })
      const tuitionItem = items.find((i) => i.hsnOrSac === "999293")
      assert(!!tuitionItem, "Invoice has HSN 999293 line item (tuition exempt)")
      assertEqual(tuitionItem?.name, "Tuition Fee", "Line item name = 'Tuition Fee'")
      assertEqual(tuitionItem?.gstRate, 0, "Tuition GST rate = 0 (exempt)")
      assertEqual(tuitionItem?.totalAmount, 50000, "Tuition total = 50000")

      // Fee record linked + gstAmount = 0 (no GST on tuition)
      const feeAfter = await db.coachingFeeRecord.findUnique({ where: { id: fee.id } })
      assertEqual(feeAfter?.invoiceId, result.invoice.id, "Fee record linked to invoice")
      assertEqual(feeAfter?.gstRate, 0, "Fee gstRate = 0 (pure tuition)")
      assertEqual(feeAfter?.gstAmount, 0, "Fee gstAmount = 0 (pure tuition)")

      // Invoice grandTotal = 50000 (no GST)
      assertEqual(result.invoice.grandTotal, 50000, "Invoice grandTotal = 50000 (no GST added)")
    }
    console.log()

    // ─── 2. Scholarship applied reduces fee ─────────────────────────────
    console.log("2. applyScholarship — scholarshipAmount set + fee.amount reduced...")
    {
      const scholarship = await db.coachScholarship.create({
        data: { tenantId: tenant.id, studentId: student.id, type: "merit", percentage: 20, validFrom: new Date(), status: "active" },
      })
      const result = await applyScholarship(tenant.id, fee.id, scholarship.id)
      assert(!!result.scholarshipId, "applyScholarship returns scholarship")
      assertEqual(result.percentage, 20, "Scholarship percentage = 20")
      // scholarshipAmount = 50000 * 20% = 10000
      assertEqual(result.scholarshipAmount, 10000, "Scholarship amount = 10000 (50000 × 20%)")

      const feeAfter = await db.coachingFeeRecord.findUnique({ where: { id: fee.id } })
      assertEqual(feeAfter?.scholarshipId, scholarship.id, "Fee.scholarshipId linked")
      assertEqual(feeAfter?.scholarshipAmount, 10000, "Fee.scholarshipAmount = 10000")
      // Per Fix 2 (MASTER-PROMPT Step 2.2.10): applyScholarship now reduces
      // fee.amount by the scholarship value. Original 50000 − 10000 = 40000.
      assertEqual(feeAfter?.amount, 40000, "Fee.amount reduced to 40000 (50000 − 10000 scholarship)")
    }
    console.log()

    // ─── 3. Late-fee auto-levy after T+7 ─────────────────────────────────
    console.log("3. calculateLateFee — ₹100/day, max ₹1000 — T+7 grace...")
    {
      // Create 3 separate fee records with different overdue durations
      // Case A: dueDate + 10 days ago (3 days overdue, since T+7 grace)
      const feeA = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 10000, paymentDate: new Date(),
          status: "pending",
          dueDate: new Date(Date.now() - 10 * 24 * 3600 * 1000), // 10 days ago → 3 days overdue
          installmentNumber: 2,
        },
      })
      const rA = await calculateLateFee(tenant.id, feeA.id)
      assertEqual(rA.daysOverdue, 3, "Case A: 3 days overdue")
      assertEqual(rA.lateFeeAmount, 300, "Case A: lateFee = 300 (3 × 100)")

      // Case B: dueDate + 22 days ago (15 days overdue → capped at 1000)
      const feeB = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 10000, paymentDate: new Date(),
          status: "pending",
          dueDate: new Date(Date.now() - 22 * 24 * 3600 * 1000), // 22 days ago → 15 days overdue
          installmentNumber: 3,
        },
      })
      const rB = await calculateLateFee(tenant.id, feeB.id)
      assertEqual(rB.daysOverdue, 15, "Case B: 15 days overdue")
      assertEqual(rB.lateFeeAmount, 1000, "Case B: lateFee capped at 1000 (15 × 100 capped)")

      // Case C: dueDate in the future → no late fee
      const feeC = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 10000, paymentDate: new Date(),
          status: "pending",
          dueDate: new Date(Date.now() + 5 * 24 * 3600 * 1000), // 5 days in future
          installmentNumber: 4,
        },
      })
      const rC = await calculateLateFee(tenant.id, feeC.id)
      assertEqual(rC.lateFeeAmount, 0, "Case C: 0 late fee (due in future)")
      assertEqual(rC.daysOverdue, 0, "Case C: 0 days overdue")
    }
    console.log()

    // ─── 4. Refund creates credit note (full refund → scholarship reversed) ──
    console.log("4. refundFee — full refund (ratio > 0.5) creates credit note + reverses scholarship...")
    {
      // Use the original fee with scholarship applied. After Fix 2, fee.amount = 40000.
      // Full refund of the post-scholarship amount (40000) → refundRatio = 1.0 > 0.5 →
      // scholarship reversed (recorded in notes for audit).
      const refundResult = await refundFee(tenant.id, fee.id, 40000, "Full refund — student dropped out", "upi")

      // Credit note invoice
      assertEqual(refundResult.invoice.kind, "credit_note", "UniversalInvoice kind = credit_note")
      assertEqual(refundResult.invoice.grandTotal, -40000, "Credit note grandTotal = -40000 (negative)")
      assert(!!refundResult.invoice.parentId, "Credit note parentId linked to original invoice")

      // Negative fee record
      assertEqual(refundResult.refundFeeRecord.amount, -40000, "Refund fee record amount = -40000")
      assertEqual(refundResult.refundFeeRecord.refundOf, fee.id, "Refund fee record linked to original (refundOf)")
      assertEqual(refundResult.refundFeeRecord.status, "paid", "Refund fee record status = paid")

      // Scholarship reversed (refundRatio = 1.0 > 0.5)
      assertEqual(refundResult.refundFeeRecord.scholarshipAmount, 0, "Full refund: scholarshipAmount = 0 (reversed)")
      assertEqual(refundResult.refundFeeRecord.scholarshipId, null, "Full refund: scholarshipId = null (reversed)")
      // Audit: notes contain the refundRatio + reversal flag
      assert(/refundRatio=1\.000/.test(refundResult.refundFeeRecord.notes || ""), "Refund record notes contain refundRatio=1.000")
      assert(/reversed/.test(refundResult.refundFeeRecord.notes || ""), "Refund record notes indicate 'reversed' for full refund")
    }
    console.log()

    // ─── 4b. Refund with small partial amount (≤50%) → scholarship NOT reversed ──
    console.log("4b. refundFee — small partial refund (ratio ≤ 0.5) does NOT reverse scholarship...")
    {
      // Create a fresh fee with no scholarship (amount = 50000).
      // Refund 5000 of 50000 → refundRatio = 0.1 ≤ 0.5 → scholarship not reversed.
      const feePartial = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 50000, paymentDate: new Date(),
          paymentMode: "upi", installmentNumber: 8, status: "paid",
        },
      })
      const partialRefund = await refundFee(tenant.id, feePartial.id, 5000, "Small partial refund — discount adjustment", "upi")

      // Credit note for the small refund
      assertEqual(partialRefund.invoice.kind, "credit_note", "Partial: UniversalInvoice kind = credit_note")
      assertEqual(partialRefund.invoice.grandTotal, -5000, "Partial: Credit note grandTotal = -5000")
      assertEqual(partialRefund.refundFeeRecord.amount, -5000, "Partial: Refund fee record amount = -5000")
      assertEqual(partialRefund.refundFeeRecord.status, "paid", "Partial: Refund fee record status = paid")

      // Scholarship NOT reversed (refundRatio = 0.1 ≤ 0.5). The refund record is
      // a credit note — scholarshipId stays null, scholarshipAmount stays at the
      // default 0 (no original scholarship was carried over to begin with).
      assertEqual(partialRefund.refundFeeRecord.scholarshipAmount, 0, "Partial refund (≤50%): scholarshipAmount = 0 (default, NOT explicitly reversed)")
      assertEqual(partialRefund.refundFeeRecord.scholarshipId, null, "Partial refund (≤50%): scholarshipId = null (default, NOT explicitly reversed)")
      // Audit: notes contain the refundRatio + non-reversal flag
      assert(/refundRatio=0\.100/.test(partialRefund.refundFeeRecord.notes || ""), "Partial refund notes contain refundRatio=0.100")
      assert(/not reversed/.test(partialRefund.refundFeeRecord.notes || ""), "Partial refund notes indicate 'not reversed' for partial ≤50%")
    }
    console.log()

    // ─── 5. Razorpay payment link generated ────────────────────────────
    console.log("5. createRazorpayLink — returns paymentUrl (dev mode fake URL)...")
    {
      // Create a fresh fee for the Razorpay test (since the previous fee has a refund)
      const feePay = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 25000, paymentDate: new Date(),
          status: "pending", dueDate: new Date(Date.now() + 14 * 24 * 3600 * 1000),
          installmentNumber: 5,
        },
      })
      const result = await createRazorpayLink(tenant.id, feePay.id)
      assert(!!result.paymentUrl, "createRazorpayLink returns paymentUrl")
      assert(result.paymentUrl.length > 0, `paymentUrl is non-empty (got ${result.paymentUrl.length} chars)`)
      assertEqual(result.amount, 25000, "Amount passed = 25000")
      assert(result.razorpayOrderId.startsWith("order_"), `razorpayOrderId starts with 'order_' (got: ${result.razorpayOrderId})`)

      // Verify the GST invoice was auto-created if it didn't exist
      const feeAfter = await db.coachingFeeRecord.findUnique({ where: { id: feePay.id } })
      assert(!!feeAfter?.invoiceId, "Fee record linked to invoice (auto-generated)")
    }
    console.log()

    // ─── 6. Webhook updates fee status ──────────────────────────────────
    console.log("6. processPaymentWebhook — fee status → paid + UniversalPayment created...")
    {
      // Create a pending fee for the webhook test
      const feeWebhook = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 15000, paymentDate: new Date(),
          status: "pending", dueDate: new Date(Date.now() + 7 * 24 * 3600 * 1000),
          installmentNumber: 6,
        },
      })

      // Mock Razorpay webhook payload
      const mockPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_test_webhook_" + Date.now(),
              amount: 15000 * 100, // in paise
              status: "captured",
              method: "upi",
              notes: {
                feeId: feeWebhook.id,
                tenantId: tenant.id,
              },
            },
          },
        },
      })
      const mockSignature = "mock_signature_for_dev_mode"

      const result = await processPaymentWebhook(tenant.id, mockPayload, mockSignature)
      assertEqual(result.success, true, "processPaymentWebhook returns success=true")
      assertEqual(result.status, 200, "Returns HTTP 200")
      assertEqual(result.feeId, feeWebhook.id, "Returns feeId")
      assert(!!result.paymentId, "Returns paymentId")
      assert(!!result.razorpayPaymentId, "Returns razorpayPaymentId")

      // Verify fee status updated
      const feeAfter = await db.coachingFeeRecord.findUnique({ where: { id: feeWebhook.id } })
      assertEqual(feeAfter?.status, "paid", "Fee status updated to 'paid'")
      assertEqual(feeAfter?.razorpayPaymentId, result.razorpayPaymentId, "Fee.razorpayPaymentId set")

      // Verify UniversalPayment created
      const payment = await db.universalPayment.findFirst({
        where: { tenantId: tenant.id, id: result.paymentId },
      })
      assert(!!payment, "UniversalPayment row created")
      assertEqual(payment?.amount, 15000, "Payment amount = 15000 (converted from paise)")
      assertEqual(payment?.status, "captured", "Payment status = captured")
      assertEqual(payment?.method, "upi", "Payment method = upi (from webhook)")
    }
    console.log()

    // ─── 7. WhatsApp fee reminder sent on T-0 ──────────────────────────
    console.log("7. sendFeeReminder — WhatsApp template called + AiActionProposal created for audit...")
    {
      const feeReminder = await db.coachingFeeRecord.create({
        data: {
          tenantId: tenant.id, studentId: student.id, amount: 12000, paymentDate: new Date(),
          status: "pending", dueDate: new Date(), // due today
          installmentNumber: 7,
        },
      })
      const result = await sendFeeReminder(tenant.id, feeReminder.id, "T-0")
      assert(!!result.proposalId, "sendFeeReminder returns proposalId")
      // In dev mode, success=true + dev=true
      assertEqual(result.dev, true, "Dev mode → dev=true")
      assertEqual(result.success, true, "Dev mode → success=true")
      assert(!!result.messageId, "MessageId returned (mock)")

      // Verify AiActionProposal was created for audit
      const proposal = await db.aiActionProposal.findFirst({
        where: { tenantId: tenant.id, id: result.proposalId },
      })
      assert(!!proposal, "AiActionProposal row created")
      assertEqual(proposal?.proposalType, "reminder", "proposalType = reminder")
      assertEqual(proposal?.roleId, "R6", "roleId = R6")
      assertEqual(proposal?.status, "executed", "Proposal status = executed (after WhatsApp dispatch)")

      // Verify actionData contains the expected fields
      const actionData = JSON.parse(proposal?.actionData || "{}")
      assertEqual(actionData.feeId, feeReminder.id, "actionData.feeId set")
      assertEqual(actionData.stage, "T-0", "actionData.stage = T-0")
      assertEqual(actionData.templateName, "coaching_fee_reminder", "actionData.templateName = coaching_fee_reminder")
    }
    console.log()

    // ─── 8. sendFeeReminder on non-existent fee ─────────────────────────
    console.log("8. sendFeeReminder on non-existent fee → error...")
    {
      const result = await sendFeeReminder(tenant.id, "nonexistent-fee-id", "T-0")
      assertEqual(result.success, false, "sendFeeReminder returns success=false for non-existent fee")
      assert(/Fee not found/.test(result.error || ""), `Returns 'Fee not found' error (got: ${result.error})`)
    }
    console.log()

    // ─── 9. refundFee with zero amount ──────────────────────────────────
    console.log("9. refundFee with zero amount → error...")
    {
      try {
        await refundFee(tenant.id, fee.id, 0, "zero refund", "upi")
        assert(false, "Should throw on zero refund")
      } catch (e: any) {
        assert(/must be positive/.test(e.message), `Throws 'must be positive' (got: ${e.message})`)
      }
    }
    console.log()

    // ─── 10. applyScholarship on non-active scholarship ──────────────────
    console.log("10. applyScholarship on expired scholarship → error...")
    {
      const expiredScholarship = await db.coachScholarship.create({
        data: { tenantId: tenant.id, studentId: student.id, type: "merit", percentage: 10, validFrom: new Date(), status: "expired" },
      })
      try {
        await applyScholarship(tenant.id, fee.id, expiredScholarship.id)
        assert(false, "Should throw on expired scholarship")
      } catch (e: any) {
        assert(/not active/.test(e.message), `Throws 'not active' (got: ${e.message})`)
      }
    }
    console.log()

  } finally {
    console.log("\nCleanup...")
    const cleanupStart = Date.now()
    await db.coachScholarship.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingFeeRecord.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoiceItem.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalInvoice.deleteMany({ where: { tenantId: tenant.id } })
    await db.universalPayment.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingStudent.deleteMany({ where: { tenantId: tenant.id } })
    await db.coachingBatch.deleteMany({ where: { tenantId: tenant.id } })
    await db.aiActionProposal.deleteMany({ where: { tenantId: tenant.id } })
    await db.analyticsEvent.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log(`  Cleanup done in ${Date.now() - cleanupStart}ms`)
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch((e) => {
  console.error("Test crashed:", e)
  process.exit(1)
})
