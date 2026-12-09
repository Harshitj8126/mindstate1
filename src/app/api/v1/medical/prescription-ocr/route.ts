import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { extractPrescription, type PrescriptionData } from "@/lib/ocr-service"
import { chunkText, termFrequency, getFileType } from "@/lib/text-processing"
import { invalidateTenantCache } from "@/lib/retrieval"

// Force server-side runtime — VLM is called from the backend only.
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_FILE_BYTES = 25 * 1024 * 1024 // 25 MB

// POST /api/v1/medical/prescription-ocr
//
// Accepts a multipart upload of a prescription photo (JPG / PNG / scanned PDF).
// The VLM extracts:
//   - patient name / age / gender
//   - doctor name + registration number
//   - diagnosis
//   - structured medication list (drug, dosage, frequency, duration, schedule)
//   - schedule H/H1/X drugs (require verification before dispensing)
//
// It then:
//   1. Persists a MedPrescription record with the structured data.
//   2. Builds a text snapshot of the prescription and indexes it as a
//      knowledge document (with chunks + BM25 term map) so the chatbot can
//      answer "Did Rahul's prescription include Azithromycin?" via RAG.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "medical_store") {
    return errorResponse("Pharmacy module is only available for medical store businesses", 403)
  }

  const formData = await req.formData().catch(() => null)
  if (!formData) return errorResponse("Expected multipart/form-data with a 'file' field", 400)

  const file = formData.get("file")
  const chatbotId = formData.get("chatbotId")?.toString()
  const patientPhoneOverride = formData.get("patientPhone")?.toString() || undefined
  const conversationId = formData.get("conversationId")?.toString() || undefined

  if (!file || !(file instanceof File)) return errorResponse("Prescription image file is required", 400)
  if (file.size > MAX_FILE_BYTES) return errorResponse("File too large (max 25 MB)", 413)

  // Need a chatbot for the RAG side of indexing. Fall back to tenant's first
  // chatbot if none was specified.
  let chatbotIdFinal = chatbotId
  if (!chatbotIdFinal) {
    const cb = await db.chatbot.findFirst({
      where: { tenantId: ctx.tenant.id, isActive: true },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    })
    chatbotIdFinal = cb?.id
  }

  const originalName = file.name || "prescription.jpg"
  const fileType = getFileType(originalName)
  if (fileType !== "image" && fileType !== "pdf") {
    return errorResponse("Prescription upload must be an image (JPG/PNG) or scanned PDF", 422)
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  const mime = fileType === "pdf" ? "application/pdf" : mimeFromExt(originalName)

  // ─── 1. VLM extraction ───────────────────────────────────────────────────
  let prescription: PrescriptionData
  try {
    prescription = await extractPrescription(buffer, mime)
  } catch (err: any) {
    console.error("[prescription-ocr] VLM extraction failed:", err)
    return errorResponse(`VLM OCR failed: ${err.message}`, 502)
  }

  if (!prescription.patientName && prescription.medications.length === 0) {
    return errorResponse(
      "Could not read patient name or medications from the prescription. Please upload a clearer image.",
      422,
    )
  }

  // ─── 2. Persist the MedPrescription record ──────────────────────────────
  const scheduleDrugsList = prescription.scheduleDrugs.length
    ? prescription.scheduleDrugs
    : prescription.medications
        .filter((m) => m.schedule && m.schedule !== "OTC")
        .map((m) => m.drugName)

  const medsJson = JSON.stringify(
    prescription.medications.map((m) => ({
      drugName: m.drugName,
      dosage: m.dosage || "",
      frequency: m.frequency || "",
      duration: m.duration || "",
      instructions: m.instructions || "",
      schedule: m.schedule || "OTC",
    })),
  )

  const medRecord = await db.medPrescription.create({
    data: {
      tenantId: ctx.tenant.id,
      patientName: prescription.patientName || "Unknown",
      patientPhone: patientPhoneOverride || "unknown",
      patientAge: prescription.patientAge ?? null,
      patientGender: prescription.patientGender || null,
      doctorName: prescription.doctorName || null,
      doctorRegNumber: prescription.doctorRegNumber || null,
      diagnosis: prescription.diagnosis || null,
      medications: medsJson,
      scheduleDrugs: scheduleDrugsList.length ? JSON.stringify(scheduleDrugsList) : null,
      status: scheduleDrugsList.length ? "pending" : "verified",
      notes: prescription.notes || null,
      conversationId: conversationId || null,
    },
  })

  // ─── 3. Index the prescription text in the RAG knowledge base ────────────
  // Build a compact text snapshot that the chatbot can retrieve. The format
  // mirrors how a customer / staff would phrase queries ("Rahul's prescription",
  // "Azithromycin dosage", "Dr. Verma reg number").
  const ragText = buildPrescriptionRagText(prescription, medRecord.id)

  let documentId: string | null = null
  let chunkCount = 0
  if (chatbotIdFinal) {
    try {
      const doc = await db.knowledgeDocument.create({
        data: {
          tenantId: ctx.tenant.id,
          chatbotId: chatbotIdFinal,
          filename: `${chatbotIdFinal}/${originalName}`,
          originalName: `Prescription: ${prescription.patientName} (${medRecord.id.slice(-6)})`,
          fileType,
          content: ragText,
          status: "processing",
          pageCount: 1,
          chunkCount: 0,
        },
      })
      documentId = doc.id

      const chunks = chunkText(ragText, 380, 60)
      if (chunks.length === 0) chunks.push(ragText)
      const chunkRows = chunks.map((text, idx) => ({
        documentId: doc.id,
        tenantId: ctx.tenant.id,
        chatbotId: chatbotIdFinal,
        chunkIndex: idx,
        text,
        terms: JSON.stringify(termFrequency(text)),
        wordCount: text.split(/\s+/).filter(Boolean).length,
      }))
      for (let i = 0; i < chunkRows.length; i += 100) {
        await db.documentChunk.createMany({ data: chunkRows.slice(i, i + 100) })
      }
      chunkCount = chunkRows.length
      await db.knowledgeDocument.update({
        where: { id: doc.id },
        data: { status: "active", chunkCount },
      })
      invalidateTenantCache(ctx.tenant.id)
    } catch (err: any) {
      console.error("[prescription-ocr] RAG indexing failed:", err.message)
    }
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    chatbotId: chatbotIdFinal || undefined,
    eventType: "med_prescription_ocr",
    properties: {
      prescriptionId: medRecord.id,
      documentId,
      chunkCount,
      medicationsCount: prescription.medications.length,
      scheduleDrugCount: scheduleDrugsList.length,
    },
  })

  return json({
    prescription: {
      id: medRecord.id,
      patientName: medRecord.patientName,
      patientPhone: medRecord.patientPhone,
      patientAge: medRecord.patientAge,
      patientGender: medRecord.patientGender,
      doctorName: medRecord.doctorName,
      doctorRegNumber: medRecord.doctorRegNumber,
      diagnosis: medRecord.diagnosis,
      status: medRecord.status,
      medications: prescription.medications,
      scheduleDrugs: scheduleDrugsList,
    },
    rag: documentId ? { documentId, chunkCount, indexed: true } : { indexed: false },
    rawText: prescription.rawText,
  }, 201)
}

function mimeFromExt(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase() || ""
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    pdf: "application/pdf",
  }
  return map[ext] || "image/jpeg"
}

function buildPrescriptionRagText(d: PrescriptionData, recordId: string): string {
  const lines: string[] = []
  lines.push("PRESCRIPTION RECORD")
  lines.push(`Prescription ID: ${recordId}`)
  if (d.patientName) lines.push(`Patient: ${d.patientName}`)
  if (d.patientAge != null) lines.push(`Age: ${d.patientAge}`)
  if (d.patientGender) lines.push(`Gender: ${d.patientGender}`)
  if (d.doctorName) lines.push(`Doctor: ${d.doctorName}`)
  if (d.doctorRegNumber) lines.push(`Doctor Reg. No.: ${d.doctorRegNumber}`)
  if (d.diagnosis) lines.push(`Diagnosis: ${d.diagnosis}`)
  if (d.date) lines.push(`Date: ${d.date}`)
  if (d.medications.length > 0) {
    lines.push("Medications:")
    for (const m of d.medications) {
      const parts: string[] = []
      if (m.drugName) parts.push(m.drugName)
      if (m.dosage) parts.push(`dose ${m.dosage}`)
      if (m.frequency) parts.push(m.frequency)
      if (m.duration) parts.push(`for ${m.duration}`)
      if (m.instructions) parts.push(`(${m.instructions})`)
      if (m.schedule && m.schedule !== "OTC") parts.push(`[Schedule ${m.schedule}]`)
      lines.push(`  - ${parts.join(" · ")}`)
    }
  }
  if (d.scheduleDrugs.length > 0) {
    lines.push(`Schedule H/H1/X drugs requiring verification: ${d.scheduleDrugs.join(", ")}`)
  }
  if (d.notes) lines.push(`Notes: ${d.notes}`)
  return lines.join("\n")
}
