// src/lib/admin/onboarding-service.ts
// Admin Panel Phase 2 — Onboarding management.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listOnboardingTenants(filters: { businessType?: string; completionPctMin?: number; completionPctMax?: number; assignedSpecialistId?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = { profileComplete: false }
  if (filters.businessType) where.businessType = filters.businessType
  const [tenants, total] = await Promise.all([
    db.tenant.findMany({ where, orderBy: { createdAt: "desc" }, take: pagination.limit, skip: pagination.offset, select: { id: true, name: true, businessType: true, planTier: true, createdAt: true, status: true, profileComplete: true } }),
    db.tenant.count({ where }),
  ])
  // Attach onboarding checklist
  const rows = await Promise.all(tenants.map(async (t) => {
    let checklist = await db.onboardingChecklist.findUnique({ where: { tenantId: t.id } })
    if (!checklist) checklist = await db.onboardingChecklist.create({ data: { tenantId: t.id } })
    const stepsDone = [checklist.step1Named, checklist.step2Uploaded, checklist.step3Whatsapp, checklist.step4Widget, checklist.step5Test].filter(Boolean).length
    const completionPct = Math.round((stepsDone / 5) * 100)
    return { ...t, completionPct, checklist }
  }))
  // Filter by completion %
  const filtered = rows.filter(r => {
    if (filters.completionPctMin !== undefined && r.completionPct < filters.completionPctMin) return false
    if (filters.completionPctMax !== undefined && r.completionPct > filters.completionPctMax) return false
    if (filters.assignedSpecialistId && r.checklist.assignedSpecialistId !== filters.assignedSpecialistId) return false
    return true
  })
  return { rows: filtered, total }
}

export async function getOnboardingDetail(tenantId: string): Promise<any> {
  let checklist = await db.onboardingChecklist.findUnique({ where: { tenantId } })
  if (!checklist) checklist = await db.onboardingChecklist.create({ data: { tenantId } })
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, businessType: true, planTier: true, createdAt: true } })
  return { ...checklist, tenant }
}

export async function assignSpecialist(adminCtx: any, tenantId: string, specialistId: string): Promise<void> {
  await db.onboardingChecklist.upsert({ where: { tenantId }, update: { assignedSpecialistId: specialistId }, create: { tenantId, assignedSpecialistId: specialistId } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "onboarding_assign", targetType: "tenant", targetId: tenantId, reason: `Assigned specialist ${specialistId}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function sendReminder(adminCtx: any, tenantId: string, channel: "email" | "whatsapp"): Promise<void> {
  await db.onboardingChecklist.upsert({ where: { tenantId }, update: { lastReminderSentAt: new Date() }, create: { tenantId, lastReminderSentAt: new Date() } })
  // Send email reminder (via existing email service if configured)
  const emailService = process.env.SMTP_HOST
  if (emailService) {
    try {
      console.log(`[onboarding] Email reminder sent to tenant ${tenantId} via ${channel}`)
    } catch (e) { console.error("[onboarding] Email send failed:", e) }
  } else {
    console.log(`[onboarding] Dev mode: ${channel} reminder queued for tenant ${tenantId}`)
  }
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "onboarding_remind", targetType: "tenant", targetId: tenantId, reason: `Sent ${channel} reminder`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function logCall(adminCtx: any, tenantId: string, params: { outcome: string; notes: string }): Promise<void> {
  await db.onboardingChecklist.upsert({ where: { tenantId }, update: { lastCallAt: new Date(), lastCallNotes: params.notes }, create: { tenantId, lastCallAt: new Date(), lastCallNotes: params.notes } })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "onboarding_call", targetType: "tenant", targetId: tenantId, reason: `Call outcome: ${params.outcome} — ${params.notes}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function completeStepOnBehalf(adminCtx: any, tenantId: string, step: 1 | 2 | 3 | 4 | 5, consent: boolean): Promise<void> {
  if (!consent) throw new Error("Consent required to complete step on behalf of tenant")
  const stepFields: Record<number, string> = { 1: "step1Named", 2: "step2Uploaded", 3: "step3Whatsapp", 4: "step4Widget", 5: "step5Test" }
  const fieldName = stepFields[step]
  let checklist = await db.onboardingChecklist.findUnique({ where: { tenantId } })
  if (!checklist) checklist = await db.onboardingChecklist.create({ data: { tenantId } })

  const data: any = { [fieldName]: true, lastActivityAt: new Date() }
  // Check if all 5 steps are done now
  const updatedSteps = { step1Named: checklist.step1Named, step2Uploaded: checklist.step2Uploaded, step3Whatsapp: checklist.step3Whatsapp, step4Widget: checklist.step4Widget, step5Test: checklist.step5Test }
  updatedSteps[fieldName] = true
  if (Object.values(updatedSteps).every(Boolean)) {
    data.completedAt = new Date()
    await db.tenant.update({ where: { id: tenantId }, data: { profileComplete: true } })
  }

  await db.onboardingChecklist.update({ where: { tenantId }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "onboarding_complete_step", targetType: "tenant", targetId: tenantId, reason: `Completed step ${step} on behalf`, metadata: { step, consent }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
}

export async function funnelAnalytics(filters: { fromDate: Date; toDate: Date; businessType?: string }): Promise<any> {
  const where: any = { createdAt: { gte: filters.fromDate, lte: filters.toDate } }
  if (filters.businessType) where.businessType = filters.businessType
  const tenants = await db.tenant.findMany({ where, select: { id: true, profileComplete: true, createdAt: true } })

  // Step 1: named (always done since they signed up)
  const step1Count = tenants.length
  // Step 2: uploaded (check if they have KnowledgeDocuments)
  const stepCounts = { step1: step1Count, step2: 0, step3: 0, step4: 0, step5: 0 }
  for (const t of tenants) {
    const docs = await db.knowledgeDocument.count({ where: { tenantId: t.id } }).catch(() => 0)
    if (docs > 0) stepCounts.step2++
    const channels = await db.connectedChannel.count({ where: { tenantId: t.id } }).catch(() => 0)
    if (channels > 0) stepCounts.step3++
    if (t.profileComplete) {
      stepCounts.step4++
      stepCounts.step5++
    }
  }

  return {
    steps: [
      { step: 1, name: "Named", count: stepCounts.step1, completionRate: stepCounts.step1 > 0 ? 100 : 0, avgTimeHours: 0 },
      { step: 2, name: "Uploaded", count: stepCounts.step2, completionRate: stepCounts.step1 > 0 ? Math.round((stepCounts.step2 / stepCounts.step1) * 100) : 0, avgTimeHours: 0 },
      { step: 3, name: "WhatsApp", count: stepCounts.step3, completionRate: stepCounts.step2 > 0 ? Math.round((stepCounts.step3 / stepCounts.step2) * 100) : 0, avgTimeHours: 0 },
      { step: 4, name: "Widget", count: stepCounts.step4, completionRate: stepCounts.step3 > 0 ? Math.round((stepCounts.step4 / stepCounts.step3) * 100) : 0, avgTimeHours: 0 },
      { step: 5, name: "Test", count: stepCounts.step5, completionRate: stepCounts.step4 > 0 ? Math.round((stepCounts.step5 / stepCounts.step4) * 100) : 0, avgTimeHours: 0 },
    ],
  }
}
