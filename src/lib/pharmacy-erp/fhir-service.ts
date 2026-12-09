// fhir-service.ts — FHIR R4 MedicationRequest emit/consume for ABDM interop.
//
// P3 Pharmacy ERP Phase 3.
//
// FHIR (Fast Healthcare Interoperability Resources) is the global standard
// for exchanging healthcare data. ABDM's e-prescription spec is built on
// FHIR R4 MedicationRequest resources. This service:
//
//   1. convertPrescriptionToFHIR(prescriptionId) — exports a MedPrescription
//      (created in Phase 1 by the prescription OCR capture flow) as a FHIR
//      Bundle of MedicationRequest resources (one per medication line).
//   2. parseFHIRPrescription(fhirJson) — accepts a FHIR Bundle (or single
//      MedicationRequest) from a doctor's e-prescription portal, parses
//      out the drug + dosage + patient + prescriber, and creates a
//      MedPrescription row.
//
// FHIR R4 MedicationRequest reference:
//   https://hl7.org/fhir/R4/medicationrequest.html

import { db } from "../db"

// ─── Helpers ───────────────────────────────────────────────────────────────────

function getExtension(json: any, url: string): any | undefined {
  if (!Array.isArray(json?.extension)) return undefined
  return json.extension.find((e: any) => e.url === url)
}

function getCodeDisplay(code: any): string | undefined {
  if (!code) return undefined
  if (typeof code === "string") return code
  if (code.coding && code.coding[0]) return code.coding[0].display || code.coding[0].code
  return code.code
}

function getCodingSystem(code: any): string | undefined {
  if (!code?.coding?.[0]?.system) return undefined
  return code.coding[0].system
}

// ─── FHIR export ──────────────────────────────────────────────────────────────

/**
 * Convert a MedPrescription to a FHIR R4 Bundle of MedicationRequest
 * resources. One MedicationRequest per medication line in the prescription.
 *
 * @returns a FHIR Bundle JSON object with resourceType: "Bundle" and
 *          entry[] of MedicationRequest resources.
 */
export async function convertPrescriptionToFHIR(
  prescriptionId: string,
): Promise<{
  resourceType: "Bundle"
  type: "collection"
  timestamp: string
  entry: Array<{ resource: any }>
}> {
  const prescription = await db.medPrescription.findUnique({
    where: { id: prescriptionId },
  })
  if (!prescription) throw new Error(`Prescription ${prescriptionId} not found`)

  let medications: Array<{
    drugId?: string
    drugName: string
    dosage?: string
    frequency?: string
    duration?: string
    schedule?: string
  }> = []
  try {
    medications = JSON.parse(prescription.medications)
  } catch {
    medications = []
  }

  const patientRef = `Patient/${prescription.customerId || "unknown"}`
  const prescriberRef = `Practitioner/${prescription.doctorRegNumber || "unknown"}`

  const entries = medications.map((med, idx) => {
    const requestId = `medicationrequest-${idx + 1}`
    return {
      resource: {
        resourceType: "MedicationRequest",
        id: requestId,
        status: "active",
        intent: "order",
        subject: { reference: patientRef, display: prescription.patientName },
        requester: { reference: prescriberRef, display: prescription.doctorName || undefined },
        authoredOn: (prescription.prescriptionDate || prescription.createdAt).toISOString(),
        medicationCodeableConcept: {
          text: med.drugName,
          coding: [
            {
              system: "http://snomed.info/sct",
              code: "Medication",
              display: med.drugName,
            },
          ],
        },
        dosageInstruction: [
          {
            text: [med.dosage, med.frequency, med.duration].filter(Boolean).join(", "),
            timing: {
              repeat: {
                frequency: med.frequency ? undefined : 1,
                period: 1,
                periodUnit: "d",
              },
              code: {
                text: med.frequency,
              },
            },
            doseAndRate: med.dosage
              ? [{ doseQuantity: { value: 1, unit: med.dosage } }]
              : undefined,
          },
        ],
        // India-specific extension for Schedule H/H1/X classification.
        extension: med.schedule && med.schedule !== "OTC"
          ? [
              {
                url: "https://nha.gov.in/abdm/fhir/StructureDefinition/DrugSchedule",
                valueString: med.schedule,
              },
            ]
          : undefined,
        // Validity extension (prescription expiry).
        // ABDM uses the "dispenseRequest.validityPeriod" for this.
        dispenseRequest: {
          validityPeriod: {
            start: (prescription.prescriptionDate || prescription.createdAt).toISOString(),
            end: prescription.validUntil
              ? prescription.validUntil.toISOString()
              : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
          },
          numberOfRepeatsAllowed: prescription.isChronic && prescription.refillFrequency
            ? Math.floor(90 / prescription.refillFrequency)
            : 1,
          quantity: { value: 1, unit: "pack" },
        },
      },
    }
  })

  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp: new Date().toISOString(),
    entry: entries,
  }
}

// ─── FHIR import ──────────────────────────────────────────────────────────────

export interface ParsedFHIRBundle {
  patientName?: string
  patientPhone?: string
  patientAge?: number
  patientGender?: string
  prescriberName?: string
  prescriberRegNumber?: string
  diagnosis?: string
  medications: Array<{
    drugName: string
    dosage?: string
    frequency?: string
    duration?: string
    schedule?: string
  }>
  prescriptionDate?: Date
  validUntil?: Date
  isChronic?: boolean
  refillFrequency?: number
}

/**
 * Parse a FHIR Bundle (or a single MedicationRequest) from a doctor's
 * e-prescription portal → create a MedPrescription row.
 *
 * The FHIR input is expected to be a Bundle of MedicationRequest resources
 * (the ABDM e-prescription format). We extract:
 *   - patient name from the subject.display
 *   - prescriber name from the requester.display
 *   - prescriber reg number from the requester.reference (Practitioner/<reg>)
 *   - drug name from medicationCodeableConcept.text
 *   - dosage + frequency from dosageInstruction
 *   - validity from dispenseRequest.validityPeriod.end
 *   - chronic flag + refill frequency from numberOfRepeatsAllowed (if > 1)
 *
 * @returns { prescriptionId, parsed } — the created MedPrescription + the
 *          parsed FHIR bundle (for the dashboard UI to display).
 */
export async function parseFHIRPrescription(
  tenantId: string,
  fhirJson: any,
): Promise<{ prescriptionId: string; parsed: ParsedFHIRBundle }> {
  if (!fhirJson || typeof fhirJson !== "object") {
    throw new Error("Invalid FHIR JSON: expected a Bundle or MedicationRequest object")
  }

  const parsed = parseFHIRBundle(fhirJson)

  if (parsed.medications.length === 0) {
    throw new Error("FHIR bundle contains no MedicationRequest entries")
  }

  // Create the MedPrescription row.
  const prescription = await db.medPrescription.create({
    data: {
      tenantId,
      patientName: parsed.patientName || "Unknown patient",
      patientPhone: parsed.patientPhone || "",
      patientAge: parsed.patientAge || null,
      patientGender: parsed.patientGender || null,
      doctorName: parsed.prescriberName || null,
      doctorRegNumber: parsed.prescriberRegNumber || null,
      diagnosis: parsed.diagnosis || null,
      medications: JSON.stringify(parsed.medications),
      scheduleDrugs: JSON.stringify(parsed.medications.filter((m) => m.schedule && m.schedule !== "OTC")),
      status: "verified",
      verifiedAt: new Date(),
      prescriptionDate: parsed.prescriptionDate || new Date(),
      validUntil: parsed.validUntil || new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
      isChronic: parsed.isChronic || false,
      refillFrequency: parsed.refillFrequency || null,
    },
  })

  return { prescriptionId: prescription.id, parsed }
}

/**
 * Parse a FHIR Bundle or a single MedicationRequest into a normalized
 * object that maps onto MedPrescription fields.
 */
export function parseFHIRBundle(fhir: any): ParsedFHIRBundle {
  // Accept either a Bundle of MedicationRequests or a single MedicationRequest.
  let requests: any[] = []
  let patientDisplay: string | undefined
  let patientRef: string | undefined
  let prescriberDisplay: string | undefined
  let prescriberRef: string | undefined
  let authoredOn: string | undefined
  let validUntil: string | undefined
  let isChronic = false
  let refillFrequency: number | undefined

  if (fhir.resourceType === "Bundle" && Array.isArray(fhir.entry)) {
    for (const e of fhir.entry) {
      if (e?.resource?.resourceType === "MedicationRequest") {
        requests.push(e.resource)
      }
    }
  } else if (fhir.resourceType === "MedicationRequest") {
    requests.push(fhir)
  } else {
    throw new Error(`Unsupported FHIR resourceType: "${fhir.resourceType || "(none)"}"`)
  }

  if (requests.length === 0) {
    throw new Error("FHIR bundle has no MedicationRequest entries")
  }

  // Use the first request's subject + requester (assume they're the same across requests).
  const first = requests[0]
  if (first.subject) {
    patientDisplay = first.subject.display
    patientRef = first.subject.reference
  }
  if (first.requester) {
    prescriberDisplay = first.requester.display
    prescriberRef = first.requester.reference
  }
  if (first.authoredOn) authoredOn = first.authoredOn
  if (first.dispenseRequest?.validityPeriod?.end) validUntil = first.dispenseRequest.validityPeriod.end
  if (first.dispenseRequest?.numberOfRepeatsAllowed && first.dispenseRequest.numberOfRepeatsAllowed > 1) {
    isChronic = true
    // Approximate refillFrequency = 90 days / numberOfRepeatsAllowed
    refillFrequency = Math.round(90 / first.dispenseRequest.numberOfRepeatsAllowed)
  }

  const medications = requests.map((req) => {
    const drugName = getCodeDisplay(req.medicationCodeableConcept) || req.medicationCodeableConcept?.text || "(unknown drug)"

    // Pull dosage + frequency + duration from dosageInstruction[0].
    const di = req.dosageInstruction?.[0]
    let dosage: string | undefined
    let frequency: string | undefined
    let duration: string | undefined

    if (di) {
      if (di.doseAndRate?.[0]?.doseQuantity?.unit) {
        dosage = `${di.doseAndRate[0].doseQuantity.value} ${di.doseAndRate[0].doseQuantity.unit}`
      }
      if (di.timing?.code?.text) frequency = di.timing.code.text
      else if (di.text) {
        // Try to parse "1-0-1, 5 days" → frequency="1-0-1", duration="5 days"
        const text = di.text as string
        const parts = text.split(",").map((s) => s.trim())
        if (parts.length >= 1) {
          if (!dosage) dosage = parts[0]
          if (parts.length >= 2) frequency = parts[1]
          if (parts.length >= 3) duration = parts[2]
        }
      }
    }

    // Schedule H/H1/X from the ABDM extension.
    let schedule = "OTC"
    const ext = getExtension(req, "https://nha.gov.in/abdm/fhir/StructureDefinition/DrugSchedule")
    if (ext?.valueString) schedule = ext.valueString

    return { drugName, dosage, frequency, duration, schedule }
  })

  // Try to extract patient age + gender from extensions on the subject (if any).
  let patientAge: number | undefined
  let patientGender: string | undefined
  // Some FHIR bundles include a Patient resource alongside the MedicationRequest.
  if (fhir.resourceType === "Bundle" && Array.isArray(fhir.entry)) {
    const patientResource = fhir.entry.find(
      (e: any) => e?.resource?.resourceType === "Patient",
    )?.resource
    if (patientResource) {
      if (patientResource.gender) patientGender = patientResource.gender
      if (patientResource.birthDate) {
        const dob = new Date(patientResource.birthDate)
        patientAge = Math.floor((Date.now() - dob.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
      }
      if (!patientDisplay && patientResource.name?.[0]) {
        patientDisplay = `${patientResource.name[0].given?.join(" ") || ""} ${patientResource.name[0].family || ""}`.trim()
      }
    }
  }

  return {
    patientName: patientDisplay,
    patientAge,
    patientGender,
    prescriberName: prescriberDisplay,
    prescriberRegNumber: prescriberRef?.replace("Practitioner/", ""),
    medications,
    prescriptionDate: authoredOn ? new Date(authoredOn) : undefined,
    validUntil: validUntil ? new Date(validUntil) : undefined,
    isChronic,
    refillFrequency,
  }
}

// ─── Validate FHIR ───────────────────────────────────────────────────────────

/**
 * Basic structural validation of a FHIR Bundle. Returns the first error or null.
 */
export function validateFHIRBundle(fhir: any): string | null {
  if (!fhir || typeof fhir !== "object") return "FHIR input is not an object"
  if (!fhir.resourceType) return "Missing resourceType"
  if (fhir.resourceType !== "Bundle" && fhir.resourceType !== "MedicationRequest") {
    return `Unsupported resourceType: "${fhir.resourceType}"`
  }
  if (fhir.resourceType === "Bundle") {
    if (!Array.isArray(fhir.entry)) return "Bundle.entry must be an array"
    if (fhir.entry.length === 0) return "Bundle.entry is empty"
    for (let i = 0; i < fhir.entry.length; i++) {
      const e = fhir.entry[i]
      if (!e?.resource?.resourceType) return `Bundle.entry[${i}] has no resource.resourceType`
      if (e.resource.resourceType !== "MedicationRequest" && e.resource.resourceType !== "Patient") {
        return `Bundle.entry[${i}] is ${e.resource.resourceType}, only MedicationRequest + Patient supported`
      }
    }
  }
  return null
}
