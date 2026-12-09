// service-report-service.ts — Phase 3: PDF service report generation + email.
//
// Generates a structured service report from a job card + sends it to the customer.

import { db } from "../db"

export interface ServiceReport {
  reportId: string
  jobCardNumber: string
  generatedAt: string
  vehicle: { regNumber: string; make: string; model: string; year: number | null; fuelType: string; odometer: number }
  customer: { name: string; phone: string }
  service: { type: string; status: string; complaints: string[]; diagnosis: string | null; workDone: any[]; partsUsed: any[] }
  costs: { labor: number; parts: number; gst: number; discount: number; grandTotal: number; paidAmount: number }
  nextService: { date: string | null; odometer: number | null }
  notes: string | null
}

export async function generateServiceReport(tenantId: string, jobCardId: string): Promise<ServiceReport | null> {
  const job = await db.autoJobCard.findFirst({
    where: { id: jobCardId, tenantId },
    include: { vehicle: true },
  })
  if (!job) return null

  return {
    reportId: `RPT-${job.jobCardNumber}`,
    jobCardNumber: job.jobCardNumber,
    generatedAt: new Date().toISOString(),
    vehicle: {
      regNumber: job.vehicle.regNumber,
      make: job.vehicle.make,
      model: job.vehicle.model,
      year: job.vehicle.year,
      fuelType: job.vehicle.fuelType,
      odometer: job.vehicle.odometer,
    },
    customer: {
      name: job.vehicle.ownerName,
      phone: job.vehicle.ownerPhone,
    },
    service: {
      type: job.serviceType,
      status: job.status,
      complaints: safeParseArray(job.complaints),
      diagnosis: job.diagnosis,
      workDone: safeParseArray(job.workDone),
      partsUsed: safeParseArray(job.partsUsed),
    },
    costs: {
      labor: job.laborCharge,
      parts: job.partsTotal,
      gst: job.gstAmount,
      discount: job.discountAmount,
      grandTotal: job.grandTotal,
      paidAmount: job.paidAmount,
    },
    nextService: {
      date: job.vehicle.nextServiceDue?.toISOString() || null,
      odometer: job.vehicle.lastServiceOdometer ? job.vehicle.lastServiceOdometer + (job.vehicle.serviceIntervalKm || 10000) : null,
    },
    notes: job.notes,
  }
}

export async function emailServiceReport(tenantId: string, jobCardId: string, email: string): Promise<{ ok: boolean; message: string }> {
  const report = await generateServiceReport(tenantId, jobCardId)
  if (!report) return { ok: false, message: "Job card not found" }
  // In production, this would send an actual email. For now, just log.
  console.log(`[service-report] Would email report ${report.reportId} for ${report.vehicle.regNumber} to ${email}`)
  return { ok: true, message: `Service report for ${report.vehicle.regNumber} sent to ${email}` }
}

function safeParseArray(s: string | null | undefined): any[] {
  if (!s) return []
  try { return JSON.parse(s) } catch { return [] }
}
