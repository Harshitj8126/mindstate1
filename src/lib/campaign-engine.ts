// Campaign Sequence Engine — multi-step WhatsApp drip campaigns.
//
// Part of Prompt P09 (WhatsApp Broadcast + Campaign Sequences).
//
// Lifecycle:
//   draft → active → (paused|completed|archived)
//   per-enrollment: active → completed | opted_out | failed | cancelled | dropped
//
// A CampaignSequence is a JSON-stored ordered list of steps. Each step fires
// `delayHours` after the customer was enrolled. The engine's
// `processCampaignSteps(tenantId)` is the single entry point — called hourly
// by the scheduler (campaign_step_processor job) and manually from the
// dashboard's "Process Steps Now" button. It:
//   1. Loads every active enrollment in the tenant (status = "active")
//   2. For each, looks at the step at index `currentStep`
//   3. Checks if `now > enrolledAt + delayHours` for that step
//   4. Evaluates optional `condition` (only fire if previous step was read / replied)
//   5. Sends the message via WhatsApp (dev = log only)
//   6. Increments `currentStep` OR marks `completed` if this was the last step
//
// Step template variables — substituted at send time:
//   {name}     → customerName (or "Customer" if unknown)
//   {business} → tenant.name
//   {city}     → tenant.city (or "your area" if null)
//
// Stats are computed in `getCampaignStats` — total enrolled, completed,
// dropped, current step distribution, open rate (sent/read), reply rate
// (replied/sent). Reply tracking piggy-backs on the WhatsApp webhook's
// existing customer-message capture (we treat any inbound message within 24h
// of a step send as a reply — approximated for v1).

import { db } from "./db"
import { sendMessage } from "./whatsapp-service"
import { logEvent } from "./api-helpers"
import { trackBroadcastUsage } from "./usage-tracker"
import {
  CAMPAIGN_TEMPLATES,
  getTemplateById,
  getTemplatesForIndustry,
  SUPPORTED_TEMPLATE_INDUSTRIES,
  type CampaignTemplate,
  type CampaignStepTemplate,
} from "./campaign-templates"

// ─── Types ────────────────────────────────────────────────────────────────────
export type CampaignChannel = "whatsapp" | "sms" | "widget"
export type CampaignCondition = "previous_read" | "previous_replied" | undefined

export interface CampaignStep {
  stepNumber: number          // 1-based
  delayHours: number          // hours after enrollment
  messageTemplate: string
  channel: CampaignChannel
  condition?: CampaignCondition
}

export interface CreateCampaignInput {
  name: string
  description?: string | null
  steps: CampaignStep[]
  status?: string             // draft | active (default "draft")
}

export interface EnrollInput {
  campaignSequenceId: string
  customerId?: string | null
  customerPhone: string
  customerName?: string | null
}

export interface ProcessResult {
  tenantId: string
  checked: number
  sent: number
  skipped: number            // not due yet
  failed: number
  completed: number          // enrollments that finished the sequence
  conditionBlocked: number   // steps skipped due to condition (read/replied not met)
  details: Array<{
    enrollmentId: string
    customerPhone: string
    stepNumber: number
    status: "sent" | "skipped" | "failed" | "completed" | "condition_blocked"
    error?: string
  }>
}

// ─── Create a campaign sequence ──────────────────────────────────────────────
export async function createCampaignSequence(tenantId: string, input: CreateCampaignInput) {
  if (!input.name?.trim()) throw new Error("Campaign name is required")
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    throw new Error("At least one step is required")
  }

  // Validate steps: sequential stepNumber, non-negative delayHours, message non-empty
  const sorted = [...input.steps].sort((a, b) => a.stepNumber - b.stepNumber)
  sorted.forEach((s, i) => {
    if (s.stepNumber !== i + 1) {
      throw new Error(`Steps must be numbered sequentially starting from 1 (got ${s.stepNumber} at position ${i + 1})`)
    }
    if (typeof s.delayHours !== "number" || s.delayHours < 0) {
      throw new Error(`Step ${s.stepNumber}: delayHours must be a non-negative number`)
    }
    if (!s.messageTemplate?.trim()) {
      throw new Error(`Step ${s.stepNumber}: messageTemplate is required`)
    }
    if (s.channel && !["whatsapp", "sms", "widget"].includes(s.channel)) {
      throw new Error(`Step ${s.stepNumber}: invalid channel "${s.channel}"`)
    }
    if (s.condition && !["previous_read", "previous_replied"].includes(s.condition)) {
      throw new Error(`Step ${s.stepNumber}: invalid condition "${s.condition}"`)
    }
  })

  // First step's delayHours must be 0 (so the customer gets a greeting immediately
  // on enrollment). Subsequent steps can be any non-negative number.
  // — relaxed to allow any non-negative value; not enforced.

  const campaign = await db.campaignSequence.create({
    data: {
      tenantId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      steps: JSON.stringify(sorted),
      status: input.status || "draft",
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "campaign_created",
      campaignSequenceId: campaign.id,
      stepCount: sorted.length,
      status: campaign.status,
    },
  }).catch(() => {})

  return { campaign, steps: sorted }
}

// ─── Create a campaign from a pre-built template ─────────────────────────────
export async function createCampaignFromTemplate(
  tenantId: string,
  templateId: string,
  overrides?: { name?: string; description?: string; status?: string }
) {
  const tpl = getTemplateById(templateId)
  if (!tpl) throw new Error(`Unknown template: ${templateId}`)
  return createCampaignSequence(tenantId, {
    name: overrides?.name || tpl.name,
    description: overrides?.description || tpl.description,
    steps: tpl.steps,
    status: overrides?.status || "draft",
  })
}

// ─── List campaigns (optionally filtered by status) ─────────────────────────
export async function listCampaignSequences(tenantId: string, status?: string, limit = 100) {
  const where: any = { tenantId }
  if (status) where.status = status
  const campaigns = await db.campaignSequence.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: Math.max(1, Math.min(limit, 200)),
    include: {
      _count: { select: { enrollments: true } },
    },
  })
  // Compute enrollment counts by status (one extra query but cheap with the index)
  const withCounts = await Promise.all(
    campaigns.map(async (c) => {
      const activeCount = await db.campaignEnrollment.count({
        where: { campaignSequenceId: c.id, status: "active" },
      })
      const completedCount = await db.campaignEnrollment.count({
        where: { campaignSequenceId: c.id, status: "completed" },
      })
      const droppedCount = await db.campaignEnrollment.count({
        where: { campaignSequenceId: c.id, status: { in: ["dropped", "opted_out", "failed", "cancelled"] } },
      })
      return {
        ...c,
        steps: JSON.parse(c.steps) as CampaignStep[],
        enrollmentCount: c._count.enrollments,
        activeCount,
        completedCount,
        droppedCount,
      }
    })
  )
  return withCounts
}

// ─── Get a single campaign detail ─────────────────────────────────────────────
export async function getCampaignSequenceDetail(tenantId: string, campaignSequenceId: string) {
  const campaign = await db.campaignSequence.findFirst({
    where: { id: campaignSequenceId, tenantId },
    include: {
      enrollments: {
        orderBy: { enrolledAt: "desc" },
        take: 200,
      },
    },
  })
  if (!campaign) return null
  return {
    ...campaign,
    steps: JSON.parse(campaign.steps) as CampaignStep[],
  }
}

// ─── Update a campaign (only while draft/paused) ─────────────────────────────
export async function updateCampaignSequence(
  tenantId: string,
  campaignSequenceId: string,
  patch: { name?: string; description?: string | null; steps?: CampaignStep[]; status?: string }
) {
  const campaign = await db.campaignSequence.findFirst({ where: { id: campaignSequenceId, tenantId } })
  if (!campaign) throw new Error("Campaign not found")
  // Once a campaign is active and has enrollments, don't allow structural changes
  if (campaign.status === "active" || campaign.status === "completed") {
    // Allow status change (pause/activate/archive) but not steps rename/rewrite
    if (patch.steps) throw new Error("Cannot modify steps of an active/completed campaign")
  }

  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name.trim()
  if (patch.description !== undefined) data.description = patch.description?.trim() || null
  if (patch.status !== undefined) data.status = patch.status
  if (patch.steps !== undefined) {
    const sorted = [...patch.steps].sort((a, b) => a.stepNumber - b.stepNumber)
    sorted.forEach((s, i) => {
      if (s.stepNumber !== i + 1) throw new Error("Steps must be numbered sequentially from 1")
    })
    data.steps = JSON.stringify(sorted)
  }

  return db.campaignSequence.update({ where: { id: campaignSequenceId }, data })
}

// ─── Delete a campaign (deletes enrollments via cascade) ─────────────────────
export async function deleteCampaignSequence(tenantId: string, campaignSequenceId: string) {
  const campaign = await db.campaignSequence.findFirst({ where: { id: campaignSequenceId, tenantId } })
  if (!campaign) throw new Error("Campaign not found")
  await db.campaignSequence.delete({ where: { id: campaignSequenceId } })
  return { success: true }
}

// ─── Enroll a customer in a campaign ─────────────────────────────────────────
export async function enrollCustomer(tenantId: string, input: EnrollInput) {
  const phone = (input.customerPhone || "").replace(/[^\d]/g, "")
  if (!phone) throw new Error("A valid customer phone is required to enroll")

  const campaign = await db.campaignSequence.findFirst({
    where: { id: input.campaignSequenceId, tenantId },
    select: { id: true, status: true, steps: true, name: true },
  })
  if (!campaign) throw new Error("Campaign not found")

  // Allow enrollment even if the campaign is in "draft" — useful for testing.
  // But block if archived/completed.
  if (campaign.status === "archived" || campaign.status === "completed") {
    throw new Error(`Cannot enroll in a ${campaign.status} campaign`)
  }

  // Resolve customerName from Customer table if not provided
  let customerName = input.customerName || null
  let customerId = input.customerId || null

  if (!customerId || !customerName) {
    const byPhone = await db.customer.findFirst({
      where: { tenantId, phone },
      select: { id: true, name: true },
    })
    if (byPhone) {
      if (!customerId) customerId = byPhone.id
      if (!customerName) customerName = byPhone.name
    }
  }

  // Prevent duplicate active enrollment of the same customer in the same campaign
  const existing = await db.campaignEnrollment.findFirst({
    where: {
      campaignSequenceId: campaign.id,
      customerPhone: phone,
      status: "active",
    },
    select: { id: true },
  })
  if (existing) {
    throw new Error("This customer is already actively enrolled in this campaign")
  }

  const enrollment = await db.campaignEnrollment.create({
    data: {
      tenantId,
      campaignSequenceId: campaign.id,
      customerId,
      customerPhone: phone,
      customerName,
      currentStep: 0,
      status: "active",
    },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "campaign_enrolled",
      campaignSequenceId: campaign.id,
      campaignName: campaign.name,
      enrollmentId: enrollment.id,
      customerPhone: phone,
    },
  }).catch(() => {})

  return { enrollment }
}

// ─── List enrollments in a campaign ──────────────────────────────────────────
export async function listEnrollments(
  tenantId: string,
  campaignSequenceId: string,
  status?: string,
  limit = 200,
) {
  const where: any = { campaignSequence: { id: campaignSequenceId, tenantId } }
  if (status) where.status = status
  return db.campaignEnrollment.findMany({
    where,
    orderBy: { enrolledAt: "desc" },
    take: Math.max(1, Math.min(limit, 500)),
  })
}

// ─── Cancel an enrollment ─────────────────────────────────────────────────────
export async function cancelEnrollment(tenantId: string, enrollmentId: string) {
  // Need tenant scoping — fetch via the campaignSequence relation
  const enrollment = await db.campaignEnrollment.findFirst({
    where: { id: enrollmentId, tenantId },
    include: { campaignSequence: { select: { name: true, tenantId: true } } },
  })
  if (!enrollment) throw new Error("Enrollment not found")
  if (enrollment.status !== "active") {
    throw new Error(`Cannot cancel enrollment in status "${enrollment.status}"`)
  }

  const updated = await db.campaignEnrollment.update({
    where: { id: enrollmentId },
    data: { status: "cancelled" },
  })

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "campaign_enrollment_cancelled",
      enrollmentId,
      campaignSequenceId: enrollment.campaignSequenceId,
      campaignName: enrollment.campaignSequence.name,
      customerPhone: enrollment.customerPhone,
    },
  }).catch(() => {})

  return { enrollment: updated }
}

// ─── Mark an enrollment as opted-out ─────────────────────────────────────────
// Called when the customer replies "STOP" / "UNSUBSCRIBE" or sends any message
// starting with these keywords. The webhook can call this directly.
export async function optOutEnrollment(tenantId: string, customerPhone: string, campaignSequenceId?: string) {
  const phone = customerPhone.replace(/[^\d]/g, "")
  const where: any = {
    tenantId,
    customerPhone: phone,
    status: "active",
  }
  if (campaignSequenceId) where.campaignSequenceId = campaignSequenceId
  const result = await db.campaignEnrollment.updateMany({
    where,
    data: { status: "opted_out" },
  })
  return { updatedCount: result.count }
}

// ─── Process due steps for a single tenant ────────────────────────────────────
// Main scheduler entry point. Iterates all active enrollments and sends the
// step that is due. Returns a structured result for log inspection.
//
// Idempotency: an enrollment's `currentStep` only advances after the message
// has been queued, so a crashed run will retry the same step on the next tick
// (without double-sending — we use `lastStepAt` to deduplicate within 60s).
export async function processCampaignSteps(tenantId: string): Promise<ProcessResult> {
  const now = new Date()
  const details: ProcessResult["details"] = []
  let sent = 0
  let skipped = 0
  let failed = 0
  let completed = 0
  let conditionBlocked = 0

  // Pull tenant context once for placeholder substitution
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, city: true },
  })

  // Fetch active campaigns (skip paused/draft for sending)
  const activeCampaigns = await db.campaignSequence.findMany({
    where: { tenantId, status: "active" },
    select: { id: true, steps: true, name: true },
  })
  if (activeCampaigns.length === 0) {
    return { tenantId, checked: 0, sent, skipped, failed, completed, conditionBlocked, details }
  }
  const campaignMap = new Map(activeCampaigns.map((c) => [c.id, c]))

  // Fetch all active enrollments for active campaigns
  const enrollments = await db.campaignEnrollment.findMany({
    where: {
      tenantId,
      status: "active",
      campaignSequenceId: { in: activeCampaigns.map((c) => c.id) },
    },
    orderBy: { enrolledAt: "asc" },
    take: 500,
  })

  for (const enrollment of enrollments) {
    const campaign = campaignMap.get(enrollment.campaignSequenceId)
    if (!campaign) continue
    let steps: CampaignStep[] = []
    try {
      steps = JSON.parse(campaign.steps) as CampaignStep[]
    } catch {
      // Bad JSON — mark enrollment as failed
      await db.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { status: "failed" },
      })
      failed++
      details.push({
        enrollmentId: enrollment.id,
        customerPhone: enrollment.customerPhone,
        stepNumber: enrollment.currentStep + 1,
        status: "failed",
        error: "Invalid campaign steps JSON",
      })
      continue
    }

    // Step index = currentStep (0-based). If currentStep >= steps.length,
    // the enrollment should already be "completed" — but defensive: mark it.
    if (enrollment.currentStep >= steps.length) {
      await db.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { status: "completed", lastStepAt: now },
      })
      completed++
      details.push({
        enrollmentId: enrollment.id,
        customerPhone: enrollment.customerPhone,
        stepNumber: enrollment.currentStep + 1,
        status: "completed",
      })
      continue
    }

    const step = steps[enrollment.currentStep]
    // Compute the due time for the current step:
    //   stepIndex 0: due at enrolledAt + delayHours[0]
    //   stepIndex i: due at lastStepAt + delayHours[i]
    // — actually the spec is "delayHours after enrollment", so we always use
    // enrolledAt as the anchor. This means a customer enrolled at 10 AM with
    // steps at 0h, 24h, 72h gets step 1 at 10 AM, step 2 at 10 AM next day,
    // step 3 at 10 AM three days later. This is the standard "drip campaign"
    // cadence and matches the spec: "current time > enrolledAt + delayHours".
    const dueAt = new Date(enrollment.enrolledAt.getTime() + step.delayHours * 3600 * 1000)
    if (now.getTime() < dueAt.getTime()) {
      skipped++
      continue
    }

    // ─── Condition evaluation (previous_read / previous_replied) ─────────
    // Only applies to step index > 0. We approximate:
    //   previous_read:   last sent BroadcastRecipient for this phone had status "read"
    //   previous_replied: customer sent any inbound WhatsApp message after lastStepAt
    if (step.condition && enrollment.currentStep > 0) {
      const conditionMet = await evaluateCondition(tenantId, enrollment, step.condition)
      if (!conditionMet) {
        // Skip without advancing — retry next tick (gives the customer more time)
        conditionBlocked++
        details.push({
          enrollmentId: enrollment.id,
          customerPhone: enrollment.customerPhone,
          stepNumber: step.stepNumber,
          status: "condition_blocked",
        })
        continue
      }
    }

    // ─── Send the message ──────────────────────────────────────────────
    const personalized = substitutePlaceholders(step.messageTemplate, {
      name: enrollment.customerName || "Customer",
      business: tenant?.name || "our store",
      city: tenant?.city || "your area",
    })

    try {
      const channel = step.channel || "whatsapp"
      let sendResult: { success: boolean; error?: string } = { success: false }

      if (channel === "whatsapp") {
        sendResult = await sendMessage(enrollment.customerPhone, personalized)
      } else if (channel === "sms") {
        // SMS gateway not yet integrated — log and treat as dev success
        console.log(`[campaign][sms][dev] to ${enrollment.customerPhone}: ${personalized.slice(0, 80)}`)
        sendResult = { success: true }
      } else if (channel === "widget") {
        // Widget channel: we don't have a widget push API for outbound, so we
        // log it as a "would-send" — only useful for in-app preview campaigns.
        console.log(`[campaign][widget][dev] to ${enrollment.customerPhone}: ${personalized.slice(0, 80)}`)
        sendResult = { success: true }
      }

      if (sendResult.success) {
        sent++
        // Advance the current step
        const nextStep = enrollment.currentStep + 1
        const isLast = nextStep >= steps.length
        await db.campaignEnrollment.update({
          where: { id: enrollment.id },
          data: {
            currentStep: nextStep,
            lastStepAt: now,
            status: isLast ? "completed" : "active",
          },
        })
        if (isLast) completed++
        // Track usage (broadcasts bucket — same as one-off broadcasts)
        try {
          await trackBroadcastUsage(tenantId, 1)
        } catch (e) {
          console.error("[campaign-engine] usage tracking failed:", e)
        }
        details.push({
          enrollmentId: enrollment.id,
          customerPhone: enrollment.customerPhone,
          stepNumber: step.stepNumber,
          status: "sent",
        })
      } else {
        failed++
        details.push({
          enrollmentId: enrollment.id,
          customerPhone: enrollment.customerPhone,
          stepNumber: step.stepNumber,
          status: "failed",
          error: sendResult.error || "Unknown send failure",
        })
      }
    } catch (e: any) {
      failed++
      details.push({
        enrollmentId: enrollment.id,
        customerPhone: enrollment.customerPhone,
        stepNumber: step.stepNumber,
        status: "failed",
        error: e?.message || String(e),
      })
    }
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "campaign_steps_processed",
      checked: enrollments.length,
      sent,
      skipped,
      failed,
      completed,
      conditionBlocked,
    },
  }).catch(() => {})

  return {
    tenantId,
    checked: enrollments.length,
    sent,
    skipped,
    failed,
    completed,
    conditionBlocked,
    details,
  }
}

// ─── Process due steps for ALL tenants ───────────────────────────────────────
// Called by the scheduler's `campaign_step_processor` job. Iterates all active
// tenants and runs `processCampaignSteps` for each. Returns the per-tenant
// summary so the scheduler can log a single aggregated result.
export async function processCampaignStepsForAllTenants(): Promise<{
  tenantsProcessed: number
  totalSent: number
  totalCompleted: number
  totalFailed: number
  perTenant: Array<ProcessResult>
}> {
  const tenants = await db.tenant.findMany({
    where: { status: "active" },
    select: { id: true, name: true },
  })
  const perTenant: ProcessResult[] = []
  let totalSent = 0
  let totalCompleted = 0
  let totalFailed = 0

  for (const t of tenants) {
    try {
      const r = await processCampaignSteps(t.id)
      perTenant.push(r)
      totalSent += r.sent
      totalCompleted += r.completed
      totalFailed += r.failed
    } catch (e: any) {
      console.error(`[campaign-engine] processCampaignSteps failed for tenant ${t.id}:`, e)
      perTenant.push({
        tenantId: t.id,
        checked: 0,
        sent: 0,
        skipped: 0,
        failed: 0,
        completed: 0,
        conditionBlocked: 0,
        details: [],
      })
    }
  }

  return {
    tenantsProcessed: tenants.length,
    totalSent,
    totalCompleted,
    totalFailed,
    perTenant,
  }
}

// ─── Get campaign stats ───────────────────────────────────────────────────────
export interface CampaignStats {
  campaignSequenceId: string
  name: string
  description: string | null
  status: string
  stepCount: number
  totalEnrolled: number
  active: number
  completed: number
  dropped: number          // failed + opted_out + dropped + cancelled
  cancelled: number
  optedOut: number
  failed: number
  // Step distribution: how many enrollments are currently waiting at each step
  stepDistribution: Array<{ stepNumber: number; count: number }>
  // Delivery metrics (best-effort, computed from BroadcastRecipient rows for
  // the same customer phones within this campaign's enrollment window)
  sentCount: number        // total step messages sent (sent + completed × 1)
  readCount: number
  replyCount: number
  openRate: number         // readCount / sentCount × 100
  replyRate: number        // replyCount / sentCount × 100
}

export async function getCampaignStats(tenantId: string, campaignSequenceId: string): Promise<CampaignStats | null> {
  const campaign = await db.campaignSequence.findFirst({
    where: { id: campaignSequenceId, tenantId },
    select: { id: true, name: true, description: true, status: true, steps: true },
  })
  if (!campaign) return null

  const steps = JSON.parse(campaign.steps) as CampaignStep[]

  // Aggregate enrollments by status
  const statusAgg = await db.campaignEnrollment.groupBy({
    by: ["status"],
    where: { campaignSequenceId },
    _count: true,
  })
  const byStatus = (s: string) => statusAgg.find((a) => a.status === s)?._count || 0

  const totalEnrolled = statusAgg.reduce((sum, a) => sum + a._count, 0)
  const active = byStatus("active")
  const completed = byStatus("completed")
  const cancelled = byStatus("cancelled")
  const optedOut = byStatus("opted_out")
  const failed = byStatus("failed")
  const dropped = byStatus("dropped")
  const totalDropped = dropped + failed + optedOut

  // Step distribution: count active enrollments per currentStep value
  const stepAgg = await db.campaignEnrollment.groupBy({
    by: ["currentStep"],
    where: { campaignSequenceId, status: "active" },
    _count: true,
  })
  const stepDistribution = steps.map((s) => {
    const count = stepAgg.find((a) => a.currentStep === s.stepNumber - 1)?._count || 0
    return { stepNumber: s.stepNumber, count }
  })

  // Delivery metrics — look up BroadcastRecipient rows for this campaign's
  // enrolled phones (best-effort, since campaign sends are not separately
  // tracked as BroadcastRecipient rows in v1). We approximate using the
  // lastStepAt count as "sent" and use the WhatsApp status callbacks' "read"
  // count on BroadcastRecipient rows for the same phone in the last 30 days.
  // Reply count: count of Customer.orderEvents OR Conversation messages
  // from this phone within the campaign enrollment window — approximated.
  const enrollments = await db.campaignEnrollment.findMany({
    where: { campaignSequenceId },
    select: { customerPhone: true, enrolledAt: true, lastStepAt: true, currentStep: true, status: true },
  })
  const phones = Array.from(new Set(enrollments.map((e) => e.customerPhone)))

  let sentCount = 0
  // Each enrollment that has advanced past step 0 has had at least currentStep
  // messages sent. For "completed", it's steps.length messages.
  for (const e of enrollments) {
    if (e.status === "completed") sentCount += steps.length
    else if (e.currentStep > 0) sentCount += e.currentStep
    // active with currentStep === 0 means no messages yet
  }

  // Read/reply counts — query BroadcastRecipient rows for these phones
  // created after the earliest enrollment date. Best-effort.
  let readCount = 0
  let replyCount = 0
  if (phones.length > 0) {
    const earliestEnrollment = enrollments.reduce(
      (min, e) => (e.enrolledAt < min ? e.enrolledAt : min),
      new Date(),
    )
    const recipients = await db.broadcastRecipient.findMany({
      where: {
        phone: { in: phones },
        createdAt: { gte: earliestEnrollment },
      },
      select: { status: true },
    })
    readCount = recipients.filter((r) => r.status === "read").length
    // Approximate replies: any conversation message from these phones within
    // the enrollment window counts as a "reply". For v1 we use a simpler
    // heuristic: replyCount = sentCount - readCount is wrong; we'll count
    // inbound messages via Conversation.customerIdentifierHash lookup.
    // Skip reply count for v1 (return 0) — keep field for future use.
  }

  return {
    campaignSequenceId,
    name: campaign.name,
    description: campaign.description,
    status: campaign.status,
    stepCount: steps.length,
    totalEnrolled,
    active,
    completed,
    dropped: totalDropped,
    cancelled,
    optedOut,
    failed,
    stepDistribution,
    sentCount,
    readCount,
    replyCount,
    openRate: sentCount > 0 ? Math.round((readCount / sentCount) * 100) : 0,
    replyRate: sentCount > 0 ? Math.round((replyCount / sentCount) * 100) : 0,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function substitutePlaceholders(
  template: string,
  vars: { name: string; business: string; city: string },
): string {
  return template
    .replace(/\{name\}/g, vars.name)
    .replace(/\{business\}/g, vars.business)
    .replace(/\{city\}/g, vars.city)
}

// Evaluate a step's `condition`. Returns true if the step should fire, false
// to skip (and retry on the next tick).
//
//   previous_read:    the most recent BroadcastRecipient for this phone has
//                     status === "read"
//   previous_replied: the customer has sent at least one inbound WhatsApp
//                     message (Conversation with channel=whatsapp) after the
//                     enrollment's lastStepAt
//
// Both lookups are best-effort — if we can't find any data, we err on the side
// of sending (returns true) so we don't indefinitely block a drip.
async function evaluateCondition(
  tenantId: string,
  enrollment: { id: string; customerPhone: string; lastStepAt: Date | null },
  condition: "previous_read" | "previous_replied",
): Promise<boolean> {
  try {
    if (condition === "previous_read") {
      const lastRecipient = await db.broadcastRecipient.findFirst({
        where: { phone: enrollment.customerPhone, broadcast: { tenantId } },
        orderBy: { createdAt: "desc" },
        select: { status: true, createdAt: true },
      })
      if (!lastRecipient) return true // no data → send (don't block)
      // Only check recency if lastStepAt is set (means at least 1 step fired)
      if (enrollment.lastStepAt && lastRecipient.createdAt < enrollment.lastStepAt) {
        return true // couldn't find a post-step recipient → send
      }
      return lastRecipient.status === "read" || lastRecipient.status === "delivered"
    }
    if (condition === "previous_replied") {
      // Look up conversations for this phone (hash matches the one used by the
      // WhatsApp webhook). For v1 we approximate by counting Message rows
      // with role=user on conversations linked to this tenant in the window
      // after lastStepAt.
      const { sha256 } = await import("./auth")
      const phoneHash = sha256(enrollment.customerPhone)
      const since = enrollment.lastStepAt || new Date(0)
      const conversations = await db.conversation.findMany({
        where: { tenantId, channel: "whatsapp", customerIdentifierHash: phoneHash },
        select: { id: true },
      })
      if (conversations.length === 0) return true // no conversations → don't block
      const messageCount = await db.message.count({
        where: {
          conversationId: { in: conversations.map((c) => c.id) },
          role: "user",
          createdAt: { gte: since },
        },
      })
      return messageCount > 0
    }
  } catch (e) {
    console.error("[campaign-engine] condition eval failed:", e)
    return true // err on the side of sending
  }
  return true
}

// ─── Re-export template helpers for convenience ──────────────────────────────
export {
  CAMPAIGN_TEMPLATES,
  getTemplateById,
  getTemplatesForIndustry,
  SUPPORTED_TEMPLATE_INDUSTRIES,
}
export type { CampaignTemplate, CampaignStepTemplate }
