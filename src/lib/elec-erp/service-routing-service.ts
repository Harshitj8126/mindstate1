// service-routing-service.ts — Z.AI LLM technician assignment.
//
// Electronics ERP Phase 2.
//
// When a service request lands, the dealer needs to route it to the right
// technician: speciality match, zone, current load, rating, avg response /
// resolution time. Phase 2 calls Z.AI LLM to recommend the top 3 technicians
// with reasoning. If `autoApply=true`, the top-recommended technician is
// assigned via the Phase 1 `assignTechnician` (creates ElecServiceAssignment
// + bumps the technician's openJobs count).

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"
import { findAvailableTechnician } from "./technician-service"
import { assignTechnician } from "./service-request-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RouteOptions {
  autoApply?: boolean // default false — owner reviews + confirms
  assignedBy?: string // userId of the staff member (or "ai-router")
  topK?: number // default 3
}

export interface RoutingRecommendation {
  technicianId: string
  technicianName: string
  score: number
  reasons: string[]
}

export interface RoutingResult {
  recommendations: RoutingRecommendation[]
  rawText: string
  selectedTechnicianId: string | null
  isAutoApplied: boolean
}

export interface RoutingStatsResult {
  totalRouted: number
  aiAutoApplied: number
  humanOverridden: number // AI suggested tech A, dealer picked tech B
  aiAcceptanceRate: number // % where AI top-1 == selected
  aiRecommendedAvgResolutionMins: number
  humanSelectedAvgResolutionMins: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const PROMPT_VERSION = "service-routing-v1"
const DEFAULT_MODEL = "glm-4-flash"

const SYSTEM_PROMPT = `You are a service-routing AI for an Indian electronics service center.
Given a service request + a list of candidate technicians, recommend the top K technicians ranked by suitability.

Inputs you'll receive:
- serviceRequest: { issueCategory, customerZone, priority, slaDeadline }
- candidates: [{ id, name, specialities[], zones[], rating, currentLoad, avgResponseMins, avgResolutionMins }]
- topK: integer (default 3)

Score each candidate on:
- speciality match with issueCategory (most important)
- zone match with customerZone
- current load (lower is better)
- rating (higher is better)
- avg response + resolution time (lower is better, especially for high-priority + tight SLA)

Return STRICT JSON only — no markdown, no commentary:
{
  "recommendations": [
    {
      "technicianId": string,
      "score": number,         // 0-100
      "reasons": string[]      // 2-4 short reasons
    }
  ]
}`

// ─── routeServiceRequest ───────────────────────────────────────────────────────

export async function routeServiceRequest(
  tenantId: string,
  serviceRequestId: string,
  options: RouteOptions = {},
): Promise<RoutingResult> {
  const req = await db.elecServiceRequest.findFirst({
    where: { id: serviceRequestId, tenantId },
    select: {
      id: true, issueCategory: true, priority: true, slaDeadline: true,
      customerPhone: true, productBrand: true, productModel: true,
      issueDescription: true,
    },
  })
  if (!req) throw new Error(`Service request ${serviceRequestId} not found`)

  const speciality = req.issueCategory || "general"
  const customerZone = await inferCustomerZone(tenantId, req.customerPhone)
  const topK = Math.min(Math.max(options.topK ?? 3, 1), 10)

  // Find candidate technicians. findAvailableTechnician takes a preferredDate
  // + preferredSlot — for routing we use "now" + a generic "AM" slot.
  const candidates = await findAvailableTechnician(tenantId, {
    speciality,
    zone: customerZone,
    preferredDate: new Date(),
    preferredSlot: "AM",
  })

  if (candidates.length === 0) {
    // No candidates — still log the (empty) routing for stats.
    await db.elecAiServiceRouting.create({
      data: {
        tenantId,
        serviceRequestId,
        suggestedTechnicianIds: JSON.stringify([]),
        selectedTechnicianId: null,
        reasoningJson: JSON.stringify({ error: "no_candidate_technicians" }),
        modelUsed: DEFAULT_MODEL,
        promptVersion: PROMPT_VERSION,
        isAutoApplied: false,
        errorMessage: "No candidate technicians for the requested speciality/zone",
      },
    })
    return { recommendations: [], rawText: "", selectedTechnicianId: null, isAutoApplied: false }
  }

  // Take the top 10 candidates (by Phase 1 score) to send to the LLM.
  const topCandidates = candidates.slice(0, 10).map((c) => ({
    id: c.id,
    name: c.name,
    specialities: safeParse(c.specialities, []),
    zones: safeParse(c.zones, []),
    rating: c.rating ?? 0,
    currentLoad: c.totalJobsOpen ?? 0,
    avgResponseMins: (c as any).avgResponseMins ?? 240,
    avgResolutionMins: (c as any).avgResolutionMins ?? 1440,
  }))

  const userInput = JSON.stringify({
    serviceRequest: {
      issueCategory: speciality,
      customerZone: customerZone || "unknown",
      priority: req.priority || "normal",
      slaDeadline: req.slaDeadline ? req.slaDeadline.toISOString() : null,
    },
    candidates: topCandidates,
    topK,
  })

  let recommendations: RoutingRecommendation[] = []
  let rawText = ""
  let errorMessage: string | null = null

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      model: DEFAULT_MODEL,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: userInput },
      ],
      temperature: 0.1,
    })
    rawText = completion.choices?.[0]?.message?.content || ""
    const parsed = extractJson(rawText)
    const recs = Array.isArray(parsed?.recommendations) ? parsed.recommendations : []
    recommendations = recs
      .filter((r: any) => r && r.technicianId)
      .slice(0, topK)
      .map((r: any) => {
        const tech = topCandidates.find((t) => t.id === r.technicianId)
        return {
          technicianId: String(r.technicianId),
          technicianName: tech?.name ?? "",
          score: typeof r.score === "number" ? r.score : 0,
          reasons: Array.isArray(r.reasons) ? r.reasons.map(String) : [],
        }
      })
  } catch (err: any) {
    errorMessage = err?.message || String(err)
  }

  // Auto-apply if requested + we have at least one recommendation.
  let selectedTechnicianId: string | null = null
  let isAutoApplied = false
  if (options.autoApply && recommendations.length > 0) {
    try {
      const top = recommendations[0]
      await assignTechnician(tenantId, serviceRequestId, top.technicianId, options.assignedBy ?? "ai-router")
      selectedTechnicianId = top.technicianId
      isAutoApplied = true
    } catch (err: any) {
      errorMessage = `auto-apply failed: ${err?.message || err}`
    }
  }

  // Persist the routing log.
  await db.elecAiServiceRouting.create({
    data: {
      tenantId,
      serviceRequestId,
      suggestedTechnicianIds: JSON.stringify(recommendations.map((r) => r.technicianId)),
      selectedTechnicianId,
      reasoningJson: JSON.stringify({ recommendations, candidates: topCandidates }),
      modelUsed: DEFAULT_MODEL,
      promptVersion: PROMPT_VERSION,
      isAutoApplied,
      errorMessage,
    },
  })

  return { recommendations, rawText, selectedTechnicianId, isAutoApplied }
}

// ─── getRoutingStats ───────────────────────────────────────────────────────────

export async function getRoutingStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<RoutingStatsResult> {
  const routings = await db.elecAiServiceRouting.findMany({
    where: {
      tenantId,
      processedAt: { gte: dateRange.from, lte: dateRange.to },
    },
    select: {
      id: true,
      serviceRequestId: true,
      suggestedTechnicianIds: true,
      selectedTechnicianId: true,
      isAutoApplied: true,
      errorMessage: true,
    },
  })

  const totalRouted = routings.length
  if (totalRouted === 0) {
    return {
      totalRouted: 0, aiAutoApplied: 0, humanOverridden: 0, aiAcceptanceRate: 0,
      aiRecommendedAvgResolutionMins: 0, humanSelectedAvgResolutionMins: 0,
    }
  }

  let aiAutoApplied = 0
  let humanOverridden = 0
  let aiTopMatched = 0
  let aiResolvedCount = 0
  let aiResolvedSum = 0
  let humanResolvedCount = 0
  let humanResolvedSum = 0

  for (const r of routings) {
    const suggested: string[] = r.suggestedTechnicianIds
      ? safeParse(r.suggestedTechnicianIds, [])
      : []
    const aiTop = suggested[0] ?? null

    // Pull the final assigned technician on the service request — that's the
    // "human truth" (the dealer's actual pick).
    const req = await db.elecServiceRequest.findUnique({
      where: { id: r.serviceRequestId },
      select: {
        technicianId: true,
        assignments: {
          where: { status: { in: ["completed", "re_assigned"] } },
          orderBy: { assignedAt: "desc" },
          take: 1,
          include: { visit: { select: { arrivedAt: true, completedAt: true } } },
        },
      },
    })

    if (r.isAutoApplied) aiAutoApplied++

    if (req?.technicianId) {
      if (aiTop && req.technicianId === aiTop) {
        aiTopMatched++
      } else if (aiTop && req.technicianId !== aiTop) {
        humanOverridden++
      }

      // Compute resolution mins from the latest completed visit.
      const visit = req.assignments?.[0]?.visit
      if (visit?.arrivedAt && visit?.completedAt) {
        const mins = (visit.completedAt.getTime() - visit.arrivedAt.getTime()) / 60000
        if (req.technicianId === aiTop) {
          aiResolvedCount++
          aiResolvedSum += mins
        } else {
          humanResolvedCount++
          humanResolvedSum += mins
        }
      }
    }
  }

  return {
    totalRouted,
    aiAutoApplied,
    humanOverridden,
    aiAcceptanceRate: totalRouted ? Math.round((aiTopMatched / totalRouted) * 1000) / 10 : 0,
    aiRecommendedAvgResolutionMins: aiResolvedCount
      ? Math.round(aiResolvedSum / aiResolvedCount)
      : 0,
    humanSelectedAvgResolutionMins: humanResolvedCount
      ? Math.round(humanResolvedSum / humanResolvedCount)
      : 0,
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function inferCustomerZone(tenantId: string, customerPhone: string): Promise<string> {
  if (!customerPhone) return ""
  // Best-effort: pull the customer's most recent install booking (customerZone
  // column) or AMC contract (customerZone). Falls back to "" if nothing found.
  const install = await db.elecInstallBooking.findFirst({
    where: { tenantId, customerPhone },
    orderBy: { preferredDate: "desc" },
    select: { customerZone: true },
  })
  if (install?.customerZone) return install.customerZone

  const amc = await db.elecAmcContract.findFirst({
    where: { tenantId, customerPhone },
    orderBy: { createdAt: "desc" },
    select: { customerZone: true },
  })
  return amc?.customerZone ?? ""
}

function extractJson(text: string): any {
  const cleaned = (text || "").replace(/```json\s*/g, "").replace(/```\s*/g, "").trim()
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start === -1 || end === -1 || end <= start) return null
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    return null
  }
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
