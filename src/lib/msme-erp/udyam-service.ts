// udyam-service.ts — Udyam registration profile CRUD + mock verification.
//
// MSME ERP Phase 1.
//
// Udyam Registration Number format: UDYAM-XX-XX-XXXXXXXX (19 chars total)
//   - UDYAM- prefix (5 chars)
//   - State code (2 chars, e.g. MH, DL)
//   - District code (2 digits)
//   - 8-digit serial
//
// In dev mode, verifyUdyamNumber() always returns verified=true for any
// format-valid number. In production, replace the mock with a real call to the
// Udyam Assist Platform API.

import { db } from "../db"
import { computeClassification } from "./activity-profile-service"

const UDYAM_REGEX = /^UDYAM-[A-Z]{2}-\d{2}-\d{8}$/

// ─── Validation ──────────────────────────────────────────────────────────────────

export function isValidUdyamFormat(udyamNumber: string): boolean {
  return UDYAM_REGEX.test(udyamNumber)
}

// ─── CRUD ────────────────────────────────────────────────────────────────────────

export interface UdyamProfileInput {
  udyamNumber: string
  enterpriseName: string
  activityType: "manufacturing" | "trading" | "services"
  investmentCr: number  // ₹ crore
  turnoverCr: number    // ₹ crore
  employmentCount: number
  sectorCode?: string   // NIC 5-digit
  sectorName?: string
}

export async function setUdyamProfile(
  tenantId: string,
  input: UdyamProfileInput,
) {
  if (!isValidUdyamFormat(input.udyamNumber)) {
    throw new Error(`Invalid Udyam number format "${input.udyamNumber}". Expected format: UDYAM-XX-XX-XXXXXXXX (e.g. UDYAM-MH-00-12345678)`)
  }

  // Convert investment + turnover from ₹ crore to ₹ for classification.
  const investmentInr = input.investmentCr * 1_00_00_000
  const turnoverInr = input.turnoverCr * 1_00_00_000
  const classification = computeClassification(investmentInr, turnoverInr)

  return db.msmeUdyamProfile.upsert({
    where: { tenantId },
    create: {
      tenantId,
      udyamNumber: input.udyamNumber,
      enterpriseName: input.enterpriseName,
      activityType: input.activityType,
      classification,
      sectorCode: input.sectorCode || null,
      sectorName: input.sectorName || null,
      investmentCr: input.investmentCr,
      turnoverCr: input.turnoverCr,
      employmentCount: input.employmentCount,
      udyamRegisteredAt: new Date(),
      lastSyncedAt: new Date(),
    },
    update: {
      udyamNumber: input.udyamNumber,
      enterpriseName: input.enterpriseName,
      activityType: input.activityType,
      classification,
      sectorCode: input.sectorCode || null,
      sectorName: input.sectorName || null,
      investmentCr: input.investmentCr,
      turnoverCr: input.turnoverCr,
      employmentCount: input.employmentCount,
      lastSyncedAt: new Date(),
    },
  })
}

export async function getUdyamProfile(tenantId: string) {
  return db.msmeUdyamProfile.findUnique({
    where: { tenantId },
  })
}

// ─── Verification (mock in dev) ─────────────────────────────────────────────────

export interface VerifyUdyamResult {
  verified: boolean
  nameFromPortal?: string
  activityFromPortal?: string
  error?: string
}

export async function verifyUdyamNumber(udyamNumber: string): Promise<VerifyUdyamResult> {
  if (!isValidUdyamFormat(udyamNumber)) {
    return {
      verified: false,
      error: `Invalid Udyam number format. Expected UDYAM-XX-XX-XXXXXXXX.`,
    }
  }

  // Check if this Udyam number is already linked to a tenant (uniqueness).
  const existing = await db.msmeUdyamProfile.findUnique({
    where: { udyamNumber },
    select: { enterpriseName: true, activityType: true, tenantId: true },
  })
  if (existing) {
    // Dev mode: any 19-char format-valid number is "verified" + we surface the
    // portal-registered enterprise name + activity type from the existing record.
    return {
      verified: true,
      nameFromPortal: existing.enterpriseName,
      activityFromPortal: existing.activityType,
    }
  }

  // Mock: synthesize the verified name + activity from the Udyam number suffix.
  // Real implementation: POST to https://udyam.msm.gov.in/api/verify with the
  // Udyam number + an OAuth token from the Udyam Assist Platform.
  const stateCode = udyamNumber.slice(6, 8)
  return {
    verified: true,
    nameFromPortal: `Enterprise ${udyamNumber.slice(-6)}`,
    activityFromPortal: stateCode === "MH" ? "manufacturing" : "trading",
  }
}

// ─── Sync from portal ────────────────────────────────────────────────────────

export async function syncFromUdyamPortal(tenantId: string) {
  const profile = await db.msmeUdyamProfile.findUnique({ where: { tenantId } })
  if (!profile) throw new Error(`No Udyam profile found for tenant ${tenantId}`)

  // Dev mode: just update lastSyncedAt. Prod: re-fetch latest data from Udyam portal API.
  const verified = await verifyUdyamNumber(profile.udyamNumber)
  const updated = await db.msmeUdyamProfile.update({
    where: { tenantId },
    data: {
      lastSyncedAt: new Date(),
      ...(verified.nameFromPortal ? { enterpriseName: verified.nameFromPortal } : {}),
      ...(verified.activityFromPortal ? { activityType: verified.activityFromPortal } : {}),
    },
  })
  return updated
}
