// ─────────────────────────────────────────────────────────────────────────────
// real-estate-ai-tools.ts — chatbot AI tools for the Real Estate vertical.
// ─────────────────────────────────────────────────────────────────────────────
// 8 tools the AI agent loop can invoke during a WhatsApp/web conversation:
//
//   1. match_properties_for_lead  — AI semantic + rule-based property match
//   2. calculate_emi_estimate     — inline EMI formula (no external import)
//   3. schedule_site_visit        — create a CrmSiteVisit row
//   4. send_brochure              — log a CrmCommunicationLog (whatsapp|email)
//   5. check_unit_availability    — count available units in a project
//   6. get_project_details        — CrmProject + units summary
//   7. get_rera_info              — RERA number + state + portal link
//   8. create_lead                — create a CrmLead with scoreLead()
//
// Each tool returns the uniform shape { success, data, error? } used by the
// existing kirana-ai-tools.ts and salon-ai-tools.ts.
//
// Wired into src/lib/tool-registry.ts via registerTool() — see export
// getRealEstateAiTools() which returns the RegisteredTool[] array.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { matchLeadToProperties } from "@/lib/real-estate-ai"
import { scoreLead } from "@/lib/lead-scoring"
import type {
  RegisteredTool,
  ToolDefinition,
  ToolResult,
} from "@/lib/tool-registry"

// ─── Helpers ────────────────────────────────────────────────────────────────
function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

function round2(n: number): number { return Math.round((n + Number.EPSILON) * 100) / 100 }

// ─── Tool 1: match_properties_for_lead ──────────────────────────────────────
/**
 * Run AI property matching for a lead — embed lead requirements + each
 * property description, blend cosine similarity (40%) with rule-based score
 * (60%), and return the top 5 matches.
 */
export async function tool_match_properties_for_lead(
  tenantId: string,
  args: { leadId: string; topN?: number }
): Promise<ToolResult> {
  if (!args?.leadId) {
    return { success: false, data: null, error: "leadId is required" }
  }
  const result = await matchLeadToProperties(tenantId, args.leadId, args.topN ?? 5)
  return { success: true, data: result }
}

// ─── Tool 2: calculate_emi_estimate (inline) ───────────────────────────────
/**
 * Standard EMI formula: EMI = P × r × (1+r)^n / ((1+r)^n − 1)
 *   P = loan principal (propertyPrice × loanPct / 100)
 *   r = monthly interest rate (annual / 12 / 100)
 *   n = tenure in months
 *
 * This is the lightweight inline version. The full EMI engine lives in
 * src/lib/real-estate-emi.ts (when present) and includes state-wise stamp
 * duty, gender-based interest concessions, and prepayment modelling. We do
 * NOT import from there per the task spec — keep this minimal.
 */
export async function tool_calculate_emi_estimate(
  _tenantId: string,
  args: {
    propertyPrice: number
    state?: string
    gender?: string
    loanPct: number
    tenureMonths: number
    interestRate: number
  }
): Promise<ToolResult> {
  const price = Number(args.propertyPrice)
  if (!isFinite(price) || price <= 0) {
    return { success: false, data: null, error: "propertyPrice must be a positive number" }
  }
  const loanPct = Math.min(100, Math.max(0, Number(args.loanPct ?? 80)))
  const tenure = Math.min(360, Math.max(1, Math.round(Number(args.tenureMonths ?? 240))))
  let annualRate = Number(args.interestRate ?? 8.5)
  if (!isFinite(annualRate) || annualRate <= 0) annualRate = 8.5

  // Gender-based interest concession (some banks offer 5-10 bps to women
  // borrowers). Purely a heuristic for the inline estimate — the full engine
  // reads per-bank rate cards.
  const gender = String(args.gender || "").toLowerCase()
  if (gender === "female" || gender === "woman" || gender === "f") {
    annualRate = Math.max(0, annualRate - 0.05)
  }

  const principal = round2(price * loanPct / 100)
  const monthlyRate = annualRate / 12 / 100
  const n = tenure
  const pow = Math.pow(1 + monthlyRate, n)
  let emi: number
  if (monthlyRate === 0) {
    emi = round2(principal / n)
  } else {
    emi = round2((principal * monthlyRate * pow) / (pow - 1))
  }
  const totalPayment = round2(emi * n)
  const totalInterest = round2(totalPayment - principal)

  // Rough state-wise stamp-duty reference (₹ of propertyPrice, %).
  // Source: typical 2024 published rates — only used as an inline estimate
  // hint in the chatbot, not for legal quote.
  const stampDutyPct: Record<string, number> = {
    maharashtra: 6,
    karnataka: 5,
    delhi: 4,
    "nct of delhi": 4,
    tamil_nadu: 7,
    west_bengal: 5,
    gujarat: 4.9,
    rajasthan: 5,
    telangana: 7,
    uttar_pradesh: 7,
    haryana: 5,
    punjab: 5,
    kerala: 8,
  }
  const stateKey = (args.state || "").toLowerCase().replace(/\s+/g, "_")
  const stampPct = stampDutyPct[stateKey] ?? 6
  const stampDuty = round2(price * stampPct / 100)
  const registrationFee = round2(price * 1 / 100) // ~1% typical
  const totalUpfront = round2(price - principal + stampDuty + registrationFee)

  return {
    success: true,
    data: {
      loanPrincipal: principal,
      loanAmount: principal,
      emi,
      tenureMonths: n,
      interestRateAnnual: round2(annualRate),
      totalPayment,
      totalInterest,
      stampDutyPct: stampPct,
      stampDuty,
      registrationFee,
      totalUpfrontFromBorrower: totalUpfront,
      notes: "Inline estimate. Final EMI depends on CIBIL, bank rate card, and prepayment behaviour.",
    },
  }
}

// ─── Tool 3: schedule_site_visit ──────────────────────────────────────────────
/**
 * Create a CrmSiteVisit row for a lead + property. The chatbot uses this when
 * a customer says "I want to visit this Saturday" — the agent loops back the
 * details and the sales team confirms.
 */
export async function tool_schedule_site_visit(
  tenantId: string,
  args: {
    leadId: string
    propertyId: string
    scheduledAt: string
    duration?: number
    agentNotes?: string
    meetingMode?: string
  }
): Promise<ToolResult> {
  if (!args?.leadId) return { success: false, data: null, error: "leadId is required" }
  if (!args?.propertyId) return { success: false, data: null, error: "propertyId is required" }
  if (!args?.scheduledAt) return { success: false, data: null, error: "scheduledAt is required (ISO 8601)" }

  const scheduledAt = new Date(args.scheduledAt)
  if (isNaN(scheduledAt.getTime())) {
    return { success: false, data: null, error: "scheduledAt must be a valid ISO date" }
  }

  // Validate lead + property exist in this tenant
  const [lead, property] = await Promise.all([
    db.crmLead.findFirst({ where: { id: args.leadId, tenantId }, select: { id: true } }),
    db.crmProperty.findFirst({ where: { id: args.propertyId, tenantId }, select: { id: true } }),
  ])
  if (!lead) return { success: false, data: null, error: "Lead not found" }
  if (!property) return { success: false, data: null, error: "Property not found" }

  const visit = await db.crmSiteVisit.create({
    data: {
      tenantId,
      leadId: args.leadId,
      propertyId: args.propertyId,
      scheduledAt,
      duration: Math.min(240, Math.max(15, Math.round(args.duration ?? 60))),
      status: "scheduled",
      agentNotes: args.agentNotes || null,
      meetingMode: (args.meetingMode as any) || "physical",
    },
  })

  // Log as activity
  await db.crmActivity.create({
    data: {
      tenantId,
      leadId: args.leadId,
      type: "site_visit",
      title: `Site visit scheduled for ${scheduledAt.toISOString().slice(0, 16)}`,
      description: args.agentNotes || "Scheduled via chatbot AI tool.",
      scheduledAt,
      isAiGenerated: true,
    },
  }).catch(() => {})

  return {
    success: true,
    data: {
      visitId: visit.id,
      leadId: visit.leadId,
      propertyId: visit.propertyId,
      scheduledAt: visit.scheduledAt,
      duration: visit.duration,
      status: visit.status,
      meetingMode: visit.meetingMode,
    },
  }
}

// ─── Tool 4: send_brochure ─────────────────────────────────────────────────────
/**
 * Log a brochure-send intent on the CrmCommunicationLog. The actual brochure
 * file (PDF) is delivered out-of-band by the sales team; this tool records
 * the intent so the lead's timeline stays accurate.
 */
export async function tool_send_brochure(
  tenantId: string,
  args: {
    leadId: string
    propertyId: string
    channel: "whatsapp" | "email"
  }
): Promise<ToolResult> {
  if (!args?.leadId) return { success: false, data: null, error: "leadId is required" }
  if (!args?.propertyId) return { success: false, data: null, error: "propertyId is required" }
  if (args.channel !== "whatsapp" && args.channel !== "email") {
    return { success: false, data: null, error: "channel must be 'whatsapp' or 'email'" }
  }

  const [lead, property] = await Promise.all([
    db.crmLead.findFirst({ where: { id: args.leadId, tenantId }, select: { id: true, name: true, phone: true, email: true } }),
    db.crmProperty.findFirst({ where: { id: args.propertyId, tenantId }, select: { id: true, title: true } }),
  ])
  if (!lead) return { success: false, data: null, error: "Lead not found" }
  if (!property) return { success: false, data: null, error: "Property not found" }

  const log = await db.crmCommunicationLog.create({
    data: {
      tenantId,
      leadId: args.leadId,
      channel: args.channel,
      direction: "outbound",
      subject: `Brochure: ${property.title}`,
      message: `Brochure for ${property.title} sent to ${lead.name || lead.phone || lead.email || "lead"} via ${args.channel}.`,
      templateUsed: "property_brochure",
      status: "sent",
    },
  })

  await db.crmActivity.create({
    data: {
      tenantId,
      leadId: args.leadId,
      type: args.channel === "email" ? "email" : "whatsapp",
      title: `Brochure sent (${args.channel})`,
      description: `Brochure for ${property.title} dispatched.`,
      completedAt: new Date(),
      isAiGenerated: true,
    },
  }).catch(() => {})

  return { success: true, data: { logId: log.id, channel: log.channel, sentAt: log.createdAt } }
}

// ─── Tool 5: check_unit_availability ──────────────────────────────────────────
/**
 * Query CrmProjectUnit with status="available" for a given project, optionally
 * filtered by configuration (e.g. "2BHK"). Returns count + first 5 unit numbers.
 */
export async function tool_check_unit_availability(
  tenantId: string,
  args: { projectId: string; configuration?: string }
): Promise<ToolResult> {
  if (!args?.projectId) return { success: false, data: null, error: "projectId is required" }
  const project = await db.crmProject.findFirst({ where: { id: args.projectId, tenantId }, select: { id: true, name: true } })
  if (!project) return { success: false, data: null, error: "Project not found" }

  const where: any = { tenantId, projectId: args.projectId, status: "available" }
  if (args.configuration) where.configuration = { contains: args.configuration }

  const [count, units] = await Promise.all([
    db.crmProjectUnit.count({ where }),
    db.crmProjectUnit.findMany({
      where,
      orderBy: { unitNumber: "asc" },
      take: 5,
      select: { id: true, unitNumber: true, wing: true, floor: true, configuration: true, carpetArea: true, basePrice: true, facing: true },
    }),
  ])

  return {
    success: true,
    data: {
      projectId: project.id,
      projectName: project.name,
      configurationFilter: args.configuration || null,
      availableCount: count,
      sampleUnits: units.map((u) => ({
        id: u.id,
        unitNumber: u.unitNumber,
        wing: u.wing,
        floor: u.floor,
        configuration: u.configuration,
        carpetArea: u.carpetArea,
        basePrice: u.basePrice,
        facing: u.facing,
      })),
    },
  }
}

// ─── Tool 6: get_project_details ───────────────────────────────────────────────
/**
 * Return the full CrmProject record plus a unit-status breakdown (available /
 * booked / sold / hold / blocked) and the totalUnits counter.
 */
export async function tool_get_project_details(
  tenantId: string,
  args: { projectId: string }
): Promise<ToolResult> {
  if (!args?.projectId) return { success: false, data: null, error: "projectId is required" }

  const project = await db.crmProject.findFirst({
    where: { id: args.projectId, tenantId, isActive: true },
  })
  if (!project) return { success: false, data: null, error: "Project not found" }

  const unitStatusGroups = await db.crmProjectUnit.groupBy({
    by: ["status"],
    where: { tenantId, projectId: args.projectId },
    _count: true,
  })
  const totalUnits = unitStatusGroups.reduce((sum, g) => sum + g._count, 0)
  const statusBreakdown: Record<string, number> = {}
  for (const g of unitStatusGroups) statusBreakdown[g.status] = g._count

  return {
    success: true,
    data: {
      id: project.id,
      name: project.name,
      description: project.description,
      type: project.type,
      reraNumber: project.reraNumber,
      location: project.location,
      city: project.city,
      state: project.state,
      pincode: project.pincode,
      projectStatus: project.projectStatus,
      possessionDate: project.possessionDate,
      amenities: safeJsonParse<string[]>(project.amenities, []),
      brochures: safeJsonParse<string[]>(project.brochures, []),
      floorPlans: safeJsonParse<string[]>(project.floorPlans, []),
      images: safeJsonParse<string[]>(project.images, []),
      units: {
        total: totalUnits,
        statusBreakdown,
      },
    },
  }
}

// ─── Tool 7: get_rera_info ─────────────────────────────────────────────────────
/**
 * Return RERA registration number + state + validity + portal deep-link for
 * a project or a property. Builds a deep link to the state's RERA portal if
 * the RERA number is present.
 */
export async function tool_get_rera_info(
  tenantId: string,
  args: { projectId?: string; propertyId?: string }
): Promise<ToolResult> {
  if (!args?.projectId && !args?.propertyId) {
    return { success: false, data: null, error: "Provide projectId or propertyId" }
  }

  let reraNumber: string | null = null
  let state: string | null = null
  let projectName: string | null = null
  let propertyTitle: string | null = null
  let reraRegistered = false

  if (args.projectId) {
    const project = await db.crmProject.findFirst({ where: { id: args.projectId, tenantId }, select: { name: true, reraNumber: true, state: true } })
    if (!project) return { success: false, data: null, error: "Project not found" }
    reraNumber = project.reraNumber
    state = project.state
    projectName = project.name
    reraRegistered = Boolean(reraNumber)
  } else if (args.propertyId) {
    const property = await db.crmProperty.findFirst({ where: { id: args.propertyId, tenantId }, select: { title: true, reraNumber: true, reraRegistered: true } })
    if (!property) return { success: false, data: null, error: "Property not found" }
    reraNumber = property.reraNumber
    propertyTitle = property.title
    reraRegistered = property.reraRegistered
  }

  // Build a portal deep link. State-specific URL templates (best-effort; the
  // real portals vary). Returns null if state unknown.
  const portalLink = reraNumber && state
    ? buildReraPortalLink(reraNumber, state)
    : null

  return {
    success: true,
    data: {
      projectName,
      propertyTitle,
      reraNumber,
      reraRegistered,
      state,
      portalLink,
      // Validity note — the exact registration validity is held by the state
      // RERA authority; not stored in our schema.
      validTill: null,
      disclaimer: "Verify on the state RERA portal before quoting to the customer.",
    },
  }
}

function buildReraPortalLink(reraNumber: string, state: string): string | null {
  const s = state.toLowerCase()
  const enc = encodeURIComponent(reraNumber)
  const portals: Record<string, string> = {
    maharashtra: `https://maharera.maharashtra.gov.in/projects/search?q=${enc}`,
    karnataka: `https://rera.karnataka.gov.in/projects?q=${enc}`,
    gujarat: `https://gujrera.gujarat.gov.in/projects?q=${enc}`,
    delhi: `https://reradelhi.delhi.gov.in/projects?q=${enc}`,
    "nct of delhi": `https://reradelhi.delhi.gov.in/projects?q=${enc}`,
    tamil_nadu: `https://tnrera.tn.gov.in/projects?q=${enc}`,
    telangana: `https://reratelangana.telangana.gov.in/projects?q=${enc}`,
    uttar_pradesh: `https://up-rera.in/projects?q=${enc}`,
    rajasthan: `https://rerarajasthan.rajasthan.gov.in/projects?q=${enc}`,
    west_bengal: `https://hprera.wb.gov.in/projects?q=${enc}`,
    haryana: `https://haryanarera.in/projects?q=${enc}`,
    punjab: `https://punjabrera.gov.in/projects?q=${enc}`,
    kerala: `https://rerakerala.kerala.gov.in/projects?q=${enc}`,
  }
  return portals[s] || null
}

// ─── Tool 8: create_lead ─────────────────────────────────────────────────────
/**
 * Create a new CrmLead from a chatbot conversation, with auto-qualification
 * scoring via scoreLead(). Returns the lead with the computed qualification
 * score.
 */
export async function tool_create_lead(
  tenantId: string,
  args: {
    name: string
    phone: string
    email?: string
    budget?: string
    preferredLocation?: string
    propertyType?: string
    bHKPreference?: string
    furnishingPreference?: string
    timeline?: string
    loanRequired?: boolean
    notes?: string
    source?: string
  }
): Promise<ToolResult> {
  if (!args?.name || !args.name.trim()) return { success: false, data: null, error: "name is required" }
  if (!args?.phone || !args.phone.trim()) return { success: false, data: null, error: "phone is required" }

  const lead = await db.crmLead.create({
    data: {
      tenantId,
      name: args.name.trim(),
      phone: args.phone.trim(),
      email: args.email?.trim() || null,
      budget: args.budget || null,
      preferredLocation: args.preferredLocation || null,
      propertyType: args.propertyType || null,
      bHKPreference: args.bHKPreference || null,
      furnishingPreference: args.furnishingPreference || null,
      timeline: args.timeline || null,
      loanRequired: Boolean(args.loanRequired),
      notes: args.notes || null,
      source: args.source || "chat",
      status: "new",
      priority: "medium",
      qualificationScore: 0,
    },
  })

  const score = scoreLead({
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    budget: lead.budget,
    preferredLocation: lead.preferredLocation,
    propertyType: lead.propertyType,
    bHKPreference: lead.bHKPreference,
    furnishingPreference: lead.furnishingPreference,
    timeline: lead.timeline,
    loanRequired: lead.loanRequired,
    notes: lead.notes,
  })

  const updated = await db.crmLead.update({
    where: { id: lead.id },
    data: { qualificationScore: score.totalScore, priority: score.priority },
  })

  return {
    success: true,
    data: {
      id: updated.id,
      name: updated.name,
      phone: updated.phone,
      qualificationScore: updated.qualificationScore,
      priority: updated.priority,
      status: updated.status,
    },
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────
export type RealEstateToolName =
  | "match_properties_for_lead"
  | "calculate_emi_estimate"
  | "schedule_site_visit"
  | "send_brochure"
  | "check_unit_availability"
  | "get_project_details"
  | "get_rera_info"
  | "create_lead"

export async function executeReAiTool(
  tenantId: string,
  toolName: RealEstateToolName,
  args: any
): Promise<ToolResult> {
  switch (toolName) {
    case "match_properties_for_lead":
      return tool_match_properties_for_lead(tenantId, args)
    case "calculate_emi_estimate":
      return tool_calculate_emi_estimate(tenantId, args)
    case "schedule_site_visit":
      return tool_schedule_site_visit(tenantId, args)
    case "send_brochure":
      return tool_send_brochure(tenantId, args)
    case "check_unit_availability":
      return tool_check_unit_availability(tenantId, args)
    case "get_project_details":
      return tool_get_project_details(tenantId, args)
    case "get_rera_info":
      return tool_get_rera_info(tenantId, args)
    case "create_lead":
      return tool_create_lead(tenantId, args)
    default:
      return { success: false, data: null, error: `Unknown RE AI tool: ${toolName}` }
  }
}

// ─── Tool definitions (for the AI system prompt) ─────────────────────────────
export function getRealEstateAiToolDefinitions(): Array<{ name: RealEstateToolName; description: string; argsDescription: string }> {
  return [
    {
      name: "match_properties_for_lead",
      description: "Run AI property matching for a lead — embed the lead's requirements and each property description, blend cosine similarity with a 7-factor rule-based score (budget/location/BHK/furnishing/type/price/RERA), and return the top 5 ranked matches. Use this when a customer says 'show me properties matching my requirements' or 'what do you have in my budget'.",
      argsDescription: '{"leadId": string, "topN"?: number}',
    },
    {
      name: "calculate_emi_estimate",
      description: "Calculate a monthly EMI estimate for a home loan. Returns EMI, total interest, principal, and approximate stamp duty + registration based on state. Inline formula — not a bank quote. Use when a customer asks 'what will the EMI be' or 'how much will I pay per month'.",
      argsDescription: '{"propertyPrice": number, "state"?: string, "gender"?: "male|female", "loanPct"?: number (default 80), "tenureMonths"?: number (default 240), "interestRate"?: number (annual %, default 8.5)}',
    },
    {
      name: "schedule_site_visit",
      description: "Schedule a site visit for a lead at a specific property on a specific date/time. Creates a CrmSiteVisit row in 'scheduled' status. Use AFTER the customer confirms the date+time verbally.",
      argsDescription: '{"leadId": string, "propertyId": string, "scheduledAt": "ISO 8601", "duration"?: number (minutes, 15-240, default 60), "agentNotes"?: string, "meetingMode"?: "physical|virtual|hybrid"}',
    },
    {
      name: "send_brochure",
      description: "Log a brochure-send intent on the communication log for a lead+property via WhatsApp or email. The actual PDF is delivered out-of-band. Use when a customer says 'send me the brochure' or 'email me the details'.",
      argsDescription: '{"leadId": string, "propertyId": string, "channel": "whatsapp|email"}',
    },
    {
      name: "check_unit_availability",
      description: "Check how many units are available in a project, optionally filtered by configuration (e.g. '2BHK'). Returns count + first 5 unit numbers with carpet area + base price. ALWAYS call this before telling a customer a unit is available.",
      argsDescription: '{"projectId": string, "configuration"?: string}',
    },
    {
      name: "get_project_details",
      description: "Return full project details (name, type, location, RERA, amenities, brochures, floor plans, images) plus a unit-status breakdown (available/booked/sold/hold). Use when a customer asks 'tell me about this project' or 'what amenities does it have'.",
      argsDescription: '{"projectId": string}',
    },
    {
      name: "get_rera_info",
      description: "Return RERA registration number + state + portal deep-link for a project or property. Use when a customer asks 'is this RERA registered?' or 'what's the RERA number?'. Always include the disclaimer that the customer should verify on the state portal.",
      argsDescription: '{"projectId"?: string, "propertyId"?: string} — exactly one of the two',
    },
    {
      name: "create_lead",
      description: "Create a new CRM lead from a chat conversation with auto-qualification scoring. Use when a customer provides their contact details and you've confirmed intent. ALWAYS confirm with the customer before creating.",
      argsDescription: '{"name": string, "phone": string, "email"?: string, "budget"?: string, "preferredLocation"?: string, "propertyType"?: string, "bHKPreference"?: string, "furnishingPreference"?: string, "timeline"?: string, "loanRequired"?: boolean, "notes"?: string, "source"?: string (default "chat")}',
    },
  ]
}

// ─── RegisteredTool[] (for tool-registry.ts to import + register) ────────────
/**
 * Returns the 8 RE AI tools in the tool-registry's RegisteredTool shape so
 * the unified agent loop can dispatch them. All tools are scoped to
 * businessType === "real_estate".
 */
export function getRealEstateAiTools(): RegisteredTool[] {
  const defs = getRealEstateAiToolDefinitions()
  const executors: Record<RealEstateToolName, (tenantId: string, args: any) => Promise<ToolResult>> = {
    match_properties_for_lead: tool_match_properties_for_lead,
    calculate_emi_estimate: tool_calculate_emi_estimate,
    schedule_site_visit: tool_schedule_site_visit,
    send_brochure: tool_send_brochure,
    check_unit_availability: tool_check_unit_availability,
    get_project_details: tool_get_project_details,
    get_rera_info: tool_get_rera_info,
    create_lead: tool_create_lead,
  }
  const parameterSchemas: Record<RealEstateToolName, ToolDefinition["parameters"]> = {
    match_properties_for_lead: {
      leadId: { type: "string", description: "Lead ID", required: true },
      topN: { type: "number", description: "Number of matches to return (default 5, max 20)" },
    },
    calculate_emi_estimate: {
      propertyPrice: { type: "number", description: "Property price in INR", required: true },
      state: { type: "string", description: "Indian state (e.g. Maharashtra) for stamp duty" },
      gender: { type: "string", description: "Borrower gender (female gets a small interest concession in this estimate)", enum: ["male", "female"] },
      loanPct: { type: "number", description: "Loan-to-value percentage (default 80)" },
      tenureMonths: { type: "number", description: "Tenure in months (default 240, max 360)" },
      interestRate: { type: "number", description: "Annual interest rate % (default 8.5)" },
    },
    schedule_site_visit: {
      leadId: { type: "string", description: "Lead ID", required: true },
      propertyId: { type: "string", description: "Property ID", required: true },
      scheduledAt: { type: "string", description: "ISO 8601 date-time for the visit", required: true },
      duration: { type: "number", description: "Duration in minutes (15-240, default 60)" },
      agentNotes: { type: "string", description: "Optional notes for the agent" },
      meetingMode: { type: "string", description: "physical|virtual|hybrid (default physical)", enum: ["physical", "virtual", "hybrid"] },
    },
    send_brochure: {
      leadId: { type: "string", description: "Lead ID", required: true },
      propertyId: { type: "string", description: "Property ID", required: true },
      channel: { type: "string", description: "Delivery channel", enum: ["whatsapp", "email"], required: true },
    },
    check_unit_availability: {
      projectId: { type: "string", description: "Project ID", required: true },
      configuration: { type: "string", description: "Optional configuration filter (e.g. '2BHK')" },
    },
    get_project_details: {
      projectId: { type: "string", description: "Project ID", required: true },
    },
    get_rera_info: {
      projectId: { type: "string", description: "Project ID (provide one of projectId or propertyId)" },
      propertyId: { type: "string", description: "Property ID (provide one of projectId or propertyId)" },
    },
    create_lead: {
      name: { type: "string", description: "Lead name", required: true },
      phone: { type: "string", description: "Lead phone", required: true },
      email: { type: "string", description: "Lead email (optional)" },
      budget: { type: "string", description: "Budget string e.g. '1-1.5 Cr'" },
      preferredLocation: { type: "string", description: "Preferred location/area" },
      propertyType: { type: "string", description: "Property type e.g. '2BHK', 'Villa', 'Plot'" },
      bHKPreference: { type: "string", description: "BHK preference e.g. '2BHK'" },
      furnishingPreference: { type: "string", description: "Furnished|Semi-furnished|Unfurnished" },
      timeline: { type: "string", description: "Timeline e.g. '3 months', 'immediate'" },
      loanRequired: { type: "boolean", description: "Loan required (true|false)" },
      notes: { type: "string", description: "Free-form notes" },
      source: { type: "string", description: "Source (default 'chat')" },
    },
  }
  return defs.map((d) => ({
    definition: {
      name: d.name,
      description: d.description,
      parameters: parameterSchemas[d.name],
    },
    executor: executors[d.name],
    industries: ["real_estate"],
  }))
}
