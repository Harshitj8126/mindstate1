// prescription-service.ts — prescription capture, OCR, linking, validity, refill scheduling.
//
// P3 Pharmacy ERP Phase 1.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

/**
 * Capture a prescription: upload image, run OCR/VLM to extract drug names,
 * create a MedPrescription row.
 */
export async function capturePrescription(
  tenantId: string,
  data: {
    image: string  // base64-encoded image
    customerName?: string
    doctorName?: string
    doctorRegNumber?: string
    patientName: string
    patientPhone?: string
    patientAge?: number
    patientGender?: string
    diagnosis?: string
  },
): Promise<{ prescriptionId: string; extractedDrugs: any[] }> {
  // Run VLM to extract drug names from the prescription image.
  const extractedDrugs = await extractDrugsFromPrescription(data.image)

  // Create the prescription record.
  const prescription = await db.medPrescription.create({
    data: {
      tenantId,
      patientName: data.patientName,
      patientPhone: data.patientPhone || "",
      patientAge: data.patientAge || null,
      patientGender: data.patientGender || null,
      doctorName: data.doctorName || null,
      doctorRegNumber: data.doctorRegNumber || null,
      diagnosis: data.diagnosis || null,
      medications: JSON.stringify(extractedDrugs),
      scheduleDrugs: JSON.stringify(extractedDrugs.filter((d: any) => d.schedule && d.schedule !== "OTC")),
      status: "verified",
      verifiedAt: new Date(),
      prescriptionDate: new Date(),
      validUntil: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000), // 90 days validity
    },
  })

  return { prescriptionId: prescription.id, extractedDrugs }
}

/**
 * Extract drug names from a prescription image using the Z.AI VLM.
 * Returns an array of { drugName, dosage, frequency, duration, schedule }.
 */
export async function extractDrugsFromPrescription(imageBase64: string): Promise<any[]> {
  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `You are a pharmacy prescription reader. Look at this prescription image and extract ALL drugs mentioned. For each drug, return:
- drugName (the brand or generic name as written)
- dosage (e.g. "500mg", "1-0-1")
- frequency (e.g. "twice daily", "BD")
- duration (e.g. "5 days", "2 weeks")
- schedule (your best guess: "OTC" for over-the-counter, "H" for prescription, "H1" for antibiotics, "X" for psychotropic)

Return ONLY a JSON array. If no drugs are visible, return [].

Prescription image:`,
            },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imageBase64}` } },
          ],
        },
      ],
      temperature: 0,
    })
    const text = completion.choices[0]?.message?.content || "[]"
    const jsonText = text.replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
    const start = jsonText.indexOf("[")
    const end = jsonText.lastIndexOf("]")
    if (start === -1 || end === -1) return []
    return JSON.parse(jsonText.slice(start, end + 1))
  } catch (err: any) {
    console.error("[prescription-service] OCR extraction failed:", err?.message)
    return []
  }
}

/**
 * Link a prescription to a Contact/Customer.
 */
export async function linkPrescriptionToCustomer(prescriptionId: string, customerId: string) {
  return db.medPrescription.update({
    where: { id: prescriptionId },
    data: { customerId },
  })
}

/**
 * Check if a prescription is still valid (not past validUntil date).
 */
export async function checkPrescriptionValidity(prescriptionId: string): Promise<{ valid: boolean; reason?: string }> {
  const prescription = await db.medPrescription.findUnique({
    where: { id: prescriptionId },
    select: { validUntil: true, status: true },
  })
  if (!prescription) return { valid: false, reason: "Prescription not found" }
  if (prescription.status === "rejected") return { valid: false, reason: "Prescription was rejected" }
  if (prescription.validUntil && prescription.validUntil < new Date()) {
    return { valid: false, reason: `Prescription expired on ${prescription.validUntil.toISOString().slice(0, 10)}` }
  }
  return { valid: true }
}

/**
 * Schedule the next refill reminder for a chronic prescription.
 * Sets nextRefillDate = now + refillFrequency days.
 */
export async function scheduleRefillReminder(prescriptionId: string): Promise<void> {
  const prescription = await db.medPrescription.findUnique({
    where: { id: prescriptionId },
    select: { refillFrequency: true, isChronic: true },
  })
  if (!prescription || !prescription.isChronic || !prescription.refillFrequency) return

  const nextRefillDate = new Date(Date.now() + prescription.refillFrequency * 24 * 60 * 60 * 1000)
  await db.medPrescription.update({
    where: { id: prescriptionId },
    data: { nextRefillDate },
  })
}

/**
 * Get prescriptions for a tenant, optionally filtered by status.
 */
export async function getPrescriptions(tenantId: string, status?: string) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.medPrescription.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, patientName: true, patientPhone: true, doctorName: true,
      diagnosis: true, medications: true, status: true, prescriptionDate: true,
      validUntil: true, isChronic: true, refillFrequency: true, nextRefillDate: true,
      customerId: true, createdAt: true,
    },
  })
}

/**
 * Get a single prescription with its linked refills.
 */
export async function getPrescriptionDetail(prescriptionId: string) {
  const prescription = await db.medPrescription.findUnique({
    where: { id: prescriptionId },
    select: {
      id: true, tenantId: true, patientName: true, patientPhone: true, patientAge: true,
      patientGender: true, doctorName: true, doctorRegNumber: true, diagnosis: true,
      medications: true, scheduleDrugs: true, imageId: true, status: true,
      verifiedBy: true, verifiedAt: true, notes: true, conversationId: true,
      customerId: true, prescriptionDate: true, validUntil: true,
      isChronic: true, refillFrequency: true, nextRefillDate: true,
      createdAt: true, updatedAt: true,
    },
  })
  if (!prescription) return null

  // Get linked refills.
  const refills = await db.medRefill.findMany({
    where: { prescriptionId },
    orderBy: { refillDate: "desc" },
  })

  return { ...prescription, refills }
}
