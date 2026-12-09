// src/lib/grievance-officer-service.ts
//
// Grievance Officer service — per-tenant compliance officer config.
// Mandatory per Consumer Protection (E-Commerce) Rules 2020.

import { db } from "./db"

// ─── Upsert grievance officer (one per tenant) ──────────────────────────────

export async function setGrievanceOfficer(tenantId: string, data: {
  name: string
  email: string
  phone: string
  designation?: string
  responseSLAHours?: number
  resolutionSLADays?: number
  adminUserId?: string
}) {
  const existing = await db.grievanceOfficer.findUnique({ where: { tenantId } })
  if (existing) {
    return db.grievanceOfficer.update({
      where: { tenantId },
      data: {
        name: data.name,
        email: data.email,
        phone: data.phone,
        designation: data.designation ?? existing.designation,
        responseSLAHours: data.responseSLAHours ?? existing.responseSLAHours,
        resolutionSLADays: data.resolutionSLADays ?? existing.resolutionSLADays,
        adminUserId: data.adminUserId ?? existing.adminUserId,
      },
    })
  }
  return db.grievanceOfficer.create({
    data: {
      tenantId,
      name: data.name,
      email: data.email,
      phone: data.phone,
      designation: data.designation ?? "Grievance Officer",
      responseSLAHours: data.responseSLAHours ?? 48,
      resolutionSLADays: data.resolutionSLADays ?? 30,
      adminUserId: data.adminUserId,
    },
  })
}

// ─── Get tenant's grievance officer ──────────────────────────────────────────

export async function getGrievanceOfficer(tenantId: string) {
  return db.grievanceOfficer.findUnique({ where: { tenantId } })
}

// ─── Return formatted string for storefront footer ─────────────────────────

export async function displayOnStorefront(tenantId: string): Promise<string | null> {
  const officer = await getGrievanceOfficer(tenantId)
  if (!officer) return null
  return `Grievance Officer: ${officer.name} — ${officer.email} — ${officer.phone}`
}

// ─── Get grievance officer by storefront slug (public, no auth) ──────────────

export async function getGrievanceOfficerBySlug(slug: string) {
  const storefront = await db.assetStorefront.findUnique({ where: { slug } })
  if (!storefront) return null
  return getGrievanceOfficer(storefront.tenantId)
}
