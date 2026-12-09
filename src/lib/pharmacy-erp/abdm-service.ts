// abdm-service.ts — Ayushman Bharat Digital Mission (ABDM) integration.
//
// P3 Pharmacy ERP Phase 3: ABHA (Ayushman Bharat Health Account) linking,
// health-record fetching, and dispense-record pushing.
//
// ABDM is the Indian government's national health record exchange. A patient
// with an ABHA number can consent to a pharmacy pushing dispense records to
// their personal health record (PHR) locker, and the pharmacy can fetch their
// past prescriptions + lab reports for safer dispensing.
//
// In dev/test mode this service mocks the ABDM API. In production, replace
// the mock calls with real ABDM Gateway API calls (requires an X-Token from
// the OTP-authenticated /auth/init API + a registered CM-bridged facility id).

import { db } from "../db"

// ─── ABHA QR parsing ──────────────────────────────────────────────────────────

/**
 * ABHA QR code format (per ABDM spec) is a pipe-delimited string:
 *   <abhaNumber>|<abhaAddress>|<name>|<gender>|<dob(YYYY-MM-DD)>|<mobile>|<healthId>
 * e.g. "1234-5678-9012-3456|patient@abdm|Ramesh Kumar|M|1990-05-15|9876543210|HFR-1234"
 */
export interface ParsedAbhaQR {
  abhaNumber: string
  abhaAddress?: string
  name?: string
  gender?: string
  dateOfBirth?: Date
  mobile?: string
  healthId?: string
  raw: string
}

export function scanAbhaQR(qrData: string): ParsedAbhaQR {
  if (!qrData || typeof qrData !== "string") {
    throw new Error("Empty QR data")
  }

  // Some ABHA QR codes are JSON (the newer format), others are pipe-delimited.
  // Try JSON first; fall back to pipe-delimited.
  if (qrData.trim().startsWith("{")) {
    try {
      const obj = JSON.parse(qrData)
      return {
        abhaNumber: obj.abhaNumber || obj.hidn || obj.abha || "",
        abhaAddress: obj.abhaAddress || obj.hid || undefined,
        name: obj.name || undefined,
        gender: obj.gender || undefined,
        dateOfBirth: obj.dob || obj.dateOfBirth ? new Date(obj.dob || obj.dateOfBirth) : undefined,
        mobile: obj.mobile || undefined,
        healthId: obj.healthId || undefined,
        raw: qrData,
      }
    } catch {
      // Fall through to pipe parser.
    }
  }

  const parts = qrData.split("|").map((s) => s.trim())
  if (parts.length < 1) throw new Error("Invalid ABHA QR format")

  return {
    abhaNumber: parts[0],
    abhaAddress: parts[1] || undefined,
    name: parts[2] || undefined,
    gender: parts[3] || undefined,
    dateOfBirth: parts[4] ? new Date(parts[4]) : undefined,
    mobile: parts[5] || undefined,
    healthId: parts[6] || undefined,
    raw: qrData,
  }
}

// ─── ABHA number validation ───────────────────────────────────────────────────

/**
 * Validate an ABHA number. The official ABHA is a 14-digit number (often
 * displayed with hyphens as 4-4-4-2). We accept both forms and normalize.
 *
 * @returns the normalized 14-digit ABHA (no hyphens) or throws on invalid.
 */
export function normalizeAbhaNumber(abha: string): string {
  if (!abha) throw new Error("ABHA number is required")
  // Strip spaces + hyphens.
  const cleaned = abha.replace(/[\s-]/g, "")
  if (!/^\d{14}$/.test(cleaned)) {
    throw new Error(`Invalid ABHA number "${abha}": must be 14 digits (hyphens ignored)`)
  }
  return cleaned
}

/**
 * Verify an ABHA number via the ABDM Gateway. In dev mode we mock: any
 * 14-digit ABHA is "verified" with a synthetic health-id.
 *
 * @returns { healthId, abhaAddress, name?, dateOfBirth?, gender? }
 */
async function verifyAbha(abhaNumber: string): Promise<{
  healthId: string
  abhaAddress: string
  name?: string
  dateOfBirth?: Date
  gender?: string
}> {
  const normalized = normalizeAbhaNumber(abhaNumber)
  // DEV MODE: mock the ABDM /abha/verify API call.
  // In production, replace with: POST https://abdm.gov.in/api/v1/abha/verifyV2
  // with the OTP-authenticated X-Token header + the ABHA number body.
  return {
    healthId: `HFR-${normalized.slice(0, 8)}`,
    abhaAddress: `patient${normalized.slice(-4)}@abdm`,
    name: undefined,
    dateOfBirth: undefined,
    gender: undefined,
  }
}

// ─── Link ABHA ────────────────────────────────────────────────────────────────

export interface LinkAbhaInput {
  customerId: string
  abhaNumber: string
  abhaAddress?: string
  name?: string
  dateOfBirth?: Date
  gender?: string
}

/**
 * Link a patient's ABHA to their Contact/Customer record in this tenant.
 *
 * Steps:
 * 1. Verify the ABHA number via ABDM (mock in dev).
 * 2. Check no other MedAbhaLink exists for the same ABHA (unique per patient).
 * 3. Create the MedAbhaLink row with the verified fields + lastSyncedAt.
 *
 * @returns the created MedAbhaLink record (id + abhaNumber + abhaAddress + healthId).
 */
export async function linkAbha(tenantId: string, input: LinkAbhaInput) {
  const normalized = normalizeAbhaNumber(input.abhaNumber)
  const verified = await verifyAbha(normalized)

  // Check for an existing link (ABHA is globally unique — one link per patient).
  const existing = await db.medAbhaLink.findUnique({
    where: { abhaNumber: normalized },
    select: { id: true, tenantId: true, customerId: true, isActive: true },
  })
  if (existing) {
    if (!existing.isActive) {
      // Reactivate the link if it was deactivated.
      return db.medAbhaLink.update({
        where: { id: existing.id },
        data: {
          tenantId,
          customerId: input.customerId,
          abhaAddress: input.abhaAddress || verified.abhaAddress,
          healthId: verified.healthId,
          name: input.name || null,
          dateOfBirth: input.dateOfBirth || null,
          gender: input.gender || null,
          lastSyncedAt: new Date(),
          isActive: true,
        },
      })
    }
    if (existing.tenantId === tenantId && existing.customerId === input.customerId) {
      // Re-linking the same patient → just refresh.
      return db.medAbhaLink.update({
        where: { id: existing.id },
        data: {
          abhaAddress: input.abhaAddress || verified.abhaAddress,
          healthId: verified.healthId,
          name: input.name || null,
          dateOfBirth: input.dateOfBirth || null,
          gender: input.gender || null,
          lastSyncedAt: new Date(),
        },
      })
    }
    throw new Error(`ABHA ${normalized} is already linked to another patient in this tenant.`)
  }

  return db.medAbhaLink.create({
    data: {
      tenantId,
      customerId: input.customerId,
      abhaNumber: normalized,
      abhaAddress: input.abhaAddress || verified.abhaAddress,
      healthId: verified.healthId,
      name: input.name || null,
      dateOfBirth: input.dateOfBirth || null,
      gender: input.gender || null,
      lastSyncedAt: new Date(),
    },
  })
}

// ─── Fetch health records ─────────────────────────────────────────────────────

export interface AbdmHealthRecord {
  type: "prescription" | "lab_report" | "discharge_summary" | "vaccination"
  date: string // ISO date
  title: string
  issuer: string // hospital / clinic
  summary?: string
  artifacts?: Array<{ name: string; url: string }>
}

/**
 * Fetch a patient's health records from the ABDM PHR locker.
 * In dev mode, returns mock records so the pharmacist UI can render.
 *
 * In production, this calls the ABDM /phr/records API with the patient's
 * consent token. The patient must have granted consent via the ABHA app
 * BEFORE this call will return data (we mock consent as always-granted in dev).
 */
export async function fetchPatientHealthRecords(abhaNumber: string): Promise<{
  abhaNumber: string
  records: AbdmHealthRecord[]
}> {
  const normalized = normalizeAbhaNumber(abhaNumber)

  // DEV MODE: mock the ABDM PHR fetch.
  return {
    abhaNumber: normalized,
    records: [
      {
        type: "prescription",
        date: "2025-09-15",
        title: "Hypertension follow-up — Metformin 500mg",
        issuer: "City Care Clinic, Dr. S. Mehta",
        summary: "Metformin 500mg BD × 30 days. BP 138/86. Continue Telma 40.",
      },
      {
        type: "lab_report",
        date: "2025-08-22",
        title: "Fasting Blood Glucose + HbA1c",
        issuer: "Metropolis Lab",
        summary: "FBS 142 mg/dL (high), HbA1c 7.1% (borderline).",
      },
      {
        type: "vaccination",
        date: "2025-06-10",
        title: "Influenza vaccine (quadrivalent)",
        issuer: "PHC Ward 12",
      },
    ],
  }
}

// ─── Push dispense record ─────────────────────────────────────────────────────

export interface DispenseRecordInput {
  drugName: string
  genericName?: string
  strength?: string
  quantity: number
  unit?: string // "strip", "bottle", "tablet"
  batchNumber?: string
  expiryDate?: string
  dispenseDate?: string
  pharmacistName?: string
  pharmacistRegNumber?: string
  prescriptionId?: string
  notes?: string
}

/**
 * Push a dispense record to the patient's ABHA-linked health record (PHR locker).
 * In dev mode, this is a no-op that returns success.
 *
 * In production, this calls the ABDM /phr/dispose API with the patient's
 * consent token. The pharmacy's HIP (Health Information Provider) registration
 * is required to push records.
 */
export async function pushDispenseRecord(
  abhaNumber: string,
  dispense: DispenseRecordInput,
): Promise<{ success: boolean; abdmReference?: string; error?: string }> {
  const normalized = normalizeAbhaNumber(abhaNumber)

  // Verify the link exists.
  const link = await db.medAbhaLink.findUnique({
    where: { abhaNumber: normalized },
    select: { id: true, isActive: true },
  })
  if (!link) return { success: false, error: `ABHA ${normalized} not linked to any patient` }
  if (!link.isActive) return { success: false, error: `ABHA ${normalized} link is deactivated` }

  // DEV MODE: mock the ABDM push. Generate a synthetic reference id.
  const abdmReference = `ABDM-DISP-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`

  // Update the lastSyncedAt on the link.
  await db.medAbhaLink.update({
    where: { id: link.id },
    data: { lastSyncedAt: new Date() },
  })

  return { success: true, abdmReference }
}

// ─── Get / list links ─────────────────────────────────────────────────────────

export async function getAbhaLink(abhaNumber: string) {
  const normalized = normalizeAbhaNumber(abhaNumber)
  return db.medAbhaLink.findUnique({
    where: { abhaNumber: normalized },
    select: {
      id: true, tenantId: true, customerId: true, abhaNumber: true,
      abhaAddress: true, healthId: true, name: true, dateOfBirth: true,
      gender: true, linkedAt: true, lastSyncedAt: true, isActive: true,
    },
  })
}

export async function getAbhaLinks(tenantId: string) {
  return db.medAbhaLink.findMany({
    where: { tenantId },
    orderBy: { linkedAt: "desc" },
    select: {
      id: true, customerId: true, abhaNumber: true, abhaAddress: true,
      name: true, dateOfBirth: true, gender: true,
      linkedAt: true, lastSyncedAt: true, isActive: true,
    },
  })
}

/**
 * Deactivate an ABHA link (e.g. when a patient revokes consent).
 * The row is kept for audit; isActive=false means future pushes fail.
 */
export async function revokeAbhaLink(abhaNumber: string): Promise<void> {
  const normalized = normalizeAbhaNumber(abhaNumber)
  await db.medAbhaLink.update({
    where: { abhaNumber: normalized },
    data: { isActive: false },
  })
}
