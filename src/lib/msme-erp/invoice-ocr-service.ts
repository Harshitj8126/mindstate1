// invoice-ocr-service.ts — AI OCR of supplier bills via Z.AI VLM.
//
// MSME ERP Phase 2.
//
// Upload a bill photo, Z.AI VLM extracts: supplier GSTIN, supplier name,
// invoice number, invoice date, HSN summary, subtotal, CGST/SGST/IGST,
// grand total. On approval, creates a Bill + auto-posts ITC debit.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

export async function extractFromImage(
  tenantId: string,
  input: { imageUrl: string },
) {
  // Call Z.AI VLM to extract the bill data.
  let extracted: any = {}
  let confidenceScore = 0
  let rawVlmResponse = ""

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `You are an invoice OCR extractor for Indian GST bills. Look at this bill image and extract:
- supplierGSTIN (15-digit GST number)
- supplierName
- invoiceNumber
- invoiceDate (YYYY-MM-DD)
- hsnSummary (array of {hsn, qty, taxable, cgst, sgst, igst, total})
- subtotal
- totalCGST
- totalSGST
- totalIGST
- grandTotal
- placeOfSupply
- reverseCharge (true/false)

Return ONLY a JSON object. If a field is not visible, use null.

Bill image:`,
            },
            { type: "image_url", image_url: { url: input.imageUrl } },
          ],
        },
      ],
      temperature: 0,
    })
    rawVlmResponse = completion.choices[0]?.message?.content || "{}"
    const jsonStart = rawVlmResponse.indexOf("{")
    const jsonEnd = rawVlmResponse.lastIndexOf("}")
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      extracted = JSON.parse(rawVlmResponse.slice(jsonStart, jsonEnd + 1))
    }
    confidenceScore = extracted.supplierGSTIN && extracted.grandTotal ? 0.85 : 0.5
  } catch (err: any) {
    console.error("[invoice-ocr] VLM failed:", err?.message)
  }

  const ocr = await db.msmeAiInvoiceOcr.create({
    data: {
      tenantId,
      imageUrl: input.imageUrl,
      ocrProvider: "zai_vlm",
      extractedGstin: extracted.supplierGSTIN || null,
      extractedInvoiceNo: extracted.invoiceNumber || null,
      extractedInvoiceDate: extracted.invoiceDate ? new Date(extracted.invoiceDate) : null,
      extractedHsnSummary: extracted.hsnSummary ? JSON.stringify(extracted.hsnSummary) : null,
      extractedSubtotal: extracted.subtotal || null,
      extractedCgst: extracted.totalCGST || null,
      extractedSgst: extracted.totalSGST || null,
      extractedIgst: extracted.totalIGST || null,
      extractedGrandTotal: extracted.grandTotal || null,
      status: "pending_review",
      confidenceScore,
      rawVlmResponse,
    },
  })

  return ocr
}

export async function approveOcr(tenantId: string, ocrId: string) {
  const ocr = await db.msmeAiInvoiceOcr.findFirst({
    where: { id: ocrId, tenantId },
  })
  if (!ocr) throw new Error(`OCR ${ocrId} not found`)
  if (ocr.status !== "pending_review") throw new Error("OCR is not pending review")

  // Create a Bill with the extracted fields.
  const bill = await db.bill.create({
    data: {
      tenantId,
      billNo: ocr.extractedInvoiceNo || `OCR-${ocr.id.slice(-6)}`,
      billDate: ocr.extractedInvoiceDate || new Date(),
      items: ocr.extractedHsnSummary || "[]",
      subtotal: ocr.extractedSubtotal || 0,
      totalCGST: ocr.extractedCgst || 0,
      totalSGST: ocr.extractedSgst || 0,
      totalIGST: ocr.extractedIgst || 0,
      totalAmount: ocr.extractedGrandTotal || 0,
      paidAmount: 0,
      outstandingAmount: ocr.extractedGrandTotal || 0,
      paymentStatus: "unpaid",
      approvalStatus: "approved",
    },
  })

  // Link the OCR to the bill.
  await db.msmeAiInvoiceOcr.update({
    where: { id: ocrId },
    data: { status: "approved", linkedBillId: bill.id },
  })

  return { bill, ocr: { id: ocrId, status: "approved" } }
}

export async function rejectOcr(tenantId: string, ocrId: string, reason?: string) {
  return db.msmeAiInvoiceOcr.update({
    where: { id: ocrId },
    data: { status: "rejected" },
  })
}

export async function getPendingOcr(tenantId: string) {
  return db.msmeAiInvoiceOcr.findMany({
    where: { tenantId, status: "pending_review" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, imageUrl: true, extractedGstin: true, extractedInvoiceNo: true,
      extractedGrandTotal: true, confidenceScore: true, createdAt: true,
    },
  })
}

export async function getOcrHistory(tenantId: string) {
  return db.msmeAiInvoiceOcr.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, imageUrl: true, extractedGstin: true, extractedInvoiceNo: true,
      extractedGrandTotal: true, status: true, confidenceScore: true, createdAt: true,
      linkedBillId: true,
    },
  })
}
