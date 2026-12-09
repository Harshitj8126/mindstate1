// ─────────────────────────────────────────────────────────────────────────────
// real-estate-rera.ts — RERA compliance service layer
// ─────────────────────────────────────────────────────────────────────────────
// Implements India's Real Estate (Regulation and Development) Act, 2016
// compliance tooling for builders/developers:
//
//   1. State-wise RERA portal deep-links (MahaRERA, UPRERA, TNRERA, KarRERA, ...)
//   2. Quarterly update lifecycle (generate → submit → acknowledged) with the
//      per-project CrmReraQuarterlyUpdate audit row.
//   3. RERA project registration number format validation (state-coded).
//   4. RERA agent (broker) registration validity check.
//
// RERA Quarterly Update Rule (Sec 4(2)(iii)):
//   Promoters must upload construction-status updates to the state RERA
//   portal every quarter (or more frequently for projects > 500 units).
//   Default due date = end of the quarter + 30 days.
//
// RERA Number Format (canonical example — MahaRERA):
//   P + 2-digit state code + 4-digit year + 6-digit serial
//     e.g. P51700001234 → P (project) + 17 (Maharashtra) + 0000 (year) + 01234
//   Agent registration uses A prefix and same length.
//
// Used by:
//   - POST /api/v1/crm/rera/quarterly-updates/generate
//   - POST /api/v1/crm/rera/quarterly-updates/[id]/submit
//   - GET  /api/v1/crm/rera/quarterly-updates
//   - GET  /api/v1/crm/rera/portals
//   - GET  /api/v1/crm/rera/projects/[id]/status
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import type { CrmReraQuarterlyUpdate, CrmConstructionMilestone } from "@prisma/client"

export type ServiceResult<T = unknown> = { success: true; data: T } | { success: false; error: string }

// ─── State-wise RERA portals ─────────────────────────────────────────────────
// Source: https://india.gov.in State RERA portals + state RERA official sites.
// `url` is the public project-search portal; `agentPortal` is the agent
// registration portal; `quarterlyPortal` is the promoter quarterly-update portal.
export const RERA_PORTALS: Record<string, {
  name: string
  url: string
  agentPortal?: string
  quarterlyPortal?: string
}> = {
  "Maharashtra": {
    name: "MahaRERA",
    url: "https://maharera.maharashtra.gov.in",
    agentPortal: "https://maharera.maharashtra.gov.in/agentRegistration",
    quarterlyPortal: "https://maharera.maharashtra.gov.in/promoterLogin",
  },
  "Uttar Pradesh": {
    name: "UPRERA",
    url: "https://up-rera.in",
    agentPortal: "https://up-rera.in/Agents",
    quarterlyPortal: "https://up-rera.in/PromoterLogin",
  },
  "Tamil Nadu": {
    name: "TNRERA",
    url: "https://tnrera.tn.gov.in",
    agentPortal: "https://tnrera.tn.gov.in/agentRegistration",
    quarterlyPortal: "https://tnrera.tn.gov.in/promoterLogin",
  },
  "Karnataka": {
    name: "KarRERA",
    url: "https://rera.karnataka.gov.in",
    agentPortal: "https://rera.karnataka.gov.in/agentRegistration",
    quarterlyPortal: "https://rera.karnataka.gov.in/promoterLogin",
  },
  "Gujarat": {
    name: "GujRERA",
    url: "https://gujrera.gujarat.gov.in",
    agentPortal: "https://gujrera.gujarat.gov.in/agentRegistration",
    quarterlyPortal: "https://gujrera.gujarat.gov.in/promoterLogin",
  },
  "Telangana": {
    name: "TelanganaRERA",
    url: "https://rerait.telangana.gov.in",
    agentPortal: "https://rerait.telangana.gov.in/agentRegistration",
    quarterlyPortal: "https://rerait.telangana.gov.in/promoterLogin",
  },
  "Rajasthan": {
    name: "RJRERA",
    url: "https://rera.rajasthan.gov.in",
    agentPortal: "https://rera.rajasthan.gov.in/agentRegistration",
    quarterlyPortal: "https://rera.rajasthan.gov.in/promoterLogin",
  },
  "Kerala": {
    name: "KeralaRERA",
    url: "https://keralarerait.kerala.gov.in",
    agentPortal: "https://keralarerait.kerala.gov.in/agentRegistration",
    quarterlyPortal: "https://keralarerait.kerala.gov.in/promoterLogin",
  },
  "Punjab": {
    name: "PBRERA",
    url: "https://pbrera.gov.in",
    agentPortal: "https://pbrera.gov.in/agentRegistration",
    quarterlyPortal: "https://pbrera.gov.in/promoterLogin",
  },
  "Haryana": {
    name: "HBRERA",
    url: "https://haryanarera.gov.in",
    agentPortal: "https://haryanarera.gov.in/agentRegistration",
    quarterlyPortal: "https://haryanarera.gov.in/promoterLogin",
  },
  "Madhya Pradesh": {
    name: "MPRERA",
    url: "https://mphreda.gov.in",
    agentPortal: "https://mphreda.gov.in/agentRegistration",
    quarterlyPortal: "https://mphreda.gov.in/promoterLogin",
  },
  "Odisha": {
    name: "ODRERA",
    url: "https://orera.gov.in",
    agentPortal: "https://orera.gov.in/agentRegistration",
    quarterlyPortal: "https://orera.gov.in/promoterLogin",
  },
  "West Bengal": {
    name: "WBRERA",
    url: "https://housing.wb.gov.in",
    agentPortal: "https://housing.wb.gov.in/agentRegistration",
    quarterlyPortal: "https://housing.wb.gov.in/promoterLogin",
  },
  "Andhra Pradesh": {
    name: "APRERA",
    url: "https://aprerait.gov.in",
    agentPortal: "https://aprerait.gov.in/agentRegistration",
    quarterlyPortal: "https://aprerait.gov.in/promoterLogin",
  },
  "Assam": {
    name: "AssamRERA",
    url: "https://assamrera.gov.in",
    agentPortal: "https://assamrera.gov.in/agentRegistration",
    quarterlyPortal: "https://assamrera.gov.in/promoterLogin",
  },
  "Uttarakhand": {
    name: "UKRERA",
    url: "https://uk-rera.gov.in",
    agentPortal: "https://uk-rera.gov.in/agentRegistration",
    quarterlyPortal: "https://uk-rera.gov.in/promoterLogin",
  },
  "Chhattisgarh": {
    name: "CGRERA",
    url: "https://cgrera.cg.gov.in",
    agentPortal: "https://cgrera.cg.gov.in/agentRegistration",
    quarterlyPortal: "https://cgrera.cg.gov.in/promoterLogin",
  },
  "Jharkhand": {
    name: "JHRERA",
    url: "https://jh-rera.gov.in",
    agentPortal: "https://jh-rera.gov.in/agentRegistration",
    quarterlyPortal: "https://jh-rera.gov.in/promoterLogin",
  },
  "Bihar": {
    name: "BRERA",
    url: "https://brera.bihar.gov.in",
    agentPortal: "https://brera.bihar.gov.in/agentRegistration",
    quarterlyPortal: "https://brera.bihar.gov.in/promoterLogin",
  },
  "Goa": {
    name: "GoaRERA",
    url: "https://goa.gov.in/rera",
    agentPortal: "https://goa.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://goa.gov.in/rera/promoterLogin",
  },
  "Himachal Pradesh": {
    name: "HPRERA",
    url: "https://hprera.hp.gov.in",
    agentPortal: "https://hprera.hp.gov.in/agentRegistration",
    quarterlyPortal: "https://hprera.hp.gov.in/promoterLogin",
  },
  "Jammu and Kashmir": {
    name: "JKRERA",
    url: "https://jk-rera.gov.in",
    agentPortal: "https://jk-rera.gov.in/agentRegistration",
    quarterlyPortal: "https://jk-rera.gov.in/promoterLogin",
  },
  "Manipur": {
    name: "ManipurRERA",
    url: "https://manipur.gov.in/rera",
    agentPortal: "https://manipur.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://manipur.gov.in/rera/promoterLogin",
  },
  "Meghalaya": {
    name: "MeghalayaRERA",
    url: "https://meghalaya.gov.in/rera",
    agentPortal: "https://meghalaya.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://meghalaya.gov.in/rera/promoterLogin",
  },
  "Mizoram": {
    name: "MizoramRERA",
    url: "https://mizoram.gov.in/rera",
    agentPortal: "https://mizoram.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://mizoram.gov.in/rera/promoterLogin",
  },
  "Nagaland": {
    name: "NagalandRERA",
    url: "https://nagaland.gov.in/rera",
    agentPortal: "https://nagaland.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://nagaland.gov.in/rera/promoterLogin",
  },
  "Sikkim": {
    name: "SikkimRERA",
    url: "https://sikkim.gov.in/rera",
    agentPortal: "https://sikkim.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://sikkim.gov.in/rera/promoterLogin",
  },
  "Tripura": {
    name: "TripuraRERA",
    url: "https://tripura.gov.in/rera",
    agentPortal: "https://tripura.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://tripura.gov.in/rera/promoterLogin",
  },
  "Delhi": {
    name: "DelhiRERA",
    url: "https://rera.delhi.gov.in",
    agentPortal: "https://rera.delhi.gov.in/agentRegistration",
    quarterlyPortal: "https://rera.delhi.gov.in/promoterLogin",
  },
  "Chandigarh": {
    name: "ChandigarhRERA",
    url: "https://chdrera.gov.in",
    agentPortal: "https://chdrera.gov.in/agentRegistration",
    quarterlyPortal: "https://chdrera.gov.in/promoterLogin",
  },
  "Puducherry": {
    name: "PuducherryRERA",
    url: "https://puducherry.gov.in/rera",
    agentPortal: "https://puducherry.gov.in/rera/agentRegistration",
    quarterlyPortal: "https://puducherry.gov.in/rera/promoterLogin",
  },
}

// ─── State code map (used for RERA number validation) ────────────────────────
// Based on MahaRERA's documented state-code prefixes (P517... = Maharashtra).
// The full state code is the state's 2-digit code per RERA's internal scheme.
const STATE_CODES: Record<string, string> = {
  "Maharashtra": "17",
  "Uttar Pradesh": "09",
  "Tamil Nadu": "33",
  "Karnataka": "29",
  "Gujarat": "24",
  "Telangana": "36",
  "Rajasthan": "08",
  "Kerala": "32",
  "Punjab": "03",
  "Haryana": "06",
  "Madhya Pradesh": "23",
  "Odisha": "21",
  "West Bengal": "19",
  "Andhra Pradesh": "37",
  "Assam": "18",
  "Uttarakhand": "05",
  "Chhattisgarh": "22",
  "Jharkhand": "20",
  "Bihar": "10",
  "Goa": "30",
  "Himachal Pradesh": "02",
  "Jammu and Kashmir": "01",
  "Manipur": "14",
  "Meghalaya": "17",
  "Mizoram": "15",
  "Nagaland": "13",
  "Sikkim": "11",
  "Tripura": "16",
  "Delhi": "07",
  "Chandigarh": "04",
  "Puducherry": "34",
}

// ─── getReraPortal ──────────────────────────────────────────────────────────
/**
 * Returns the state-wise RERA portal deep-link for the given state name.
 * Accepts several variants: full state name, abbreviation, or partial match.
 */
export function getReraPortal(state: string): { name: string; url: string; agentPortal?: string; quarterlyPortal?: string } | null {
  if (!state) return null
  const trimmed = state.trim()

  // 1. Exact match
  if (RERA_PORTALS[trimmed]) return { ...RERA_PORTALS[trimmed] }

  // 2. Case-insensitive match
  const lower = trimmed.toLowerCase()
  for (const [stateName, portal] of Object.entries(RERA_PORTALS)) {
    if (stateName.toLowerCase() === lower) return { ...portal }
  }

  // 3. Partial / fuzzy match — "Mah" matches "Maharashtra"
  for (const [stateName, portal] of Object.entries(RERA_PORTALS)) {
    if (stateName.toLowerCase().startsWith(lower) || lower.startsWith(stateName.toLowerCase().slice(0, 3))) {
      return { ...portal }
    }
  }

  // 4. Short name match (e.g., "MahaRERA" → Maharashtra)
  for (const [stateName, portal] of Object.entries(RERA_PORTALS)) {
    if (portal.name.toLowerCase() === lower) return { ...portal }
  }

  return null
}

// ─── Quarter helpers ────────────────────────────────────────────────────────
export interface QuarterInfo {
  quarter: number  // 1-4
  year: number
  startDate: Date
  endDate: Date
  dueDate: Date    // end of quarter + 30 days
}

/**
 * Returns the quarter info for the given date (defaults to now).
 * Quarters: Q1 = Jan-Mar, Q2 = Apr-Jun, Q3 = Jul-Sep, Q4 = Oct-Dec.
 * Due date is end-of-quarter + 30 days (RERA Sec 4(2)(iii) convention).
 */
export function getQuarterForDate(date: Date = new Date()): QuarterInfo {
  const year = date.getFullYear()
  const month = date.getMonth() // 0-11
  const quarter = Math.floor(month / 3) + 1
  return buildQuarterInfo(quarter, year)
}

export function buildQuarterInfo(quarter: number, year: number): QuarterInfo {
  if (quarter < 1 || quarter > 4) throw new Error(`Invalid quarter: ${quarter}`)
  const startMonth = (quarter - 1) * 3 // 0, 3, 6, 9
  const startDate = new Date(year, startMonth, 1, 0, 0, 0, 0)
  // End date = last day of the last month of the quarter
  const endDate = new Date(year, startMonth + 3, 0, 23, 59, 59, 999)
  // Due date = end of quarter + 30 days
  const dueDate = new Date(endDate)
  dueDate.setDate(dueDate.getDate() + 30)
  return { quarter, year, startDate, endDate, dueDate }
}

// ─── generateQuarterlyUpdate ───────────────────────────────────────────────
/**
 * Generates a draft CrmReraQuarterlyUpdate row for a project. Looks up the
 * CrmConstructionMilestone rows for this project that were updated in the past
 * quarter (or the explicitly-specified quarter), builds the milestones JSON
 * + photos JSON, and creates a row with status="due". Returns the draft row.
 *
 * If a row already exists for this (tenant, project, quarter, year), returns
 * that existing row instead of creating a duplicate (idempotent).
 */
export async function generateQuarterlyUpdate(
  tenantId: string,
  projectId: string,
  quarter?: number,
  year?: number,
): Promise<ServiceResult<CrmReraQuarterlyUpdate>> {
  // 1. Verify project belongs to tenant
  const project = await db.crmProject.findFirst({ where: { id: projectId, tenantId } })
  if (!project) return { success: false, error: "Project not found" }

  // 2. Resolve quarter/year (default = current quarter)
  const qInfo = quarter && year
    ? buildQuarterInfo(quarter, year)
    : getQuarterForDate(new Date())

  // 3. Check for existing row (idempotent — one row per project/quarter/year)
  const existing = await db.crmReraQuarterlyUpdate.findFirst({
    where: { tenantId, projectId, quarter: qInfo.quarter, year: qInfo.year },
  })
  if (existing) return { success: true, data: existing }

  // 4. Fetch construction milestones updated in the past quarter
  //    Look back from quarter end date to quarter start date (90 days prior).
  const lookbackStart = new Date(qInfo.startDate)
  const lookbackEnd = new Date(qInfo.endDate)

  const milestones: CrmConstructionMilestone[] = await db.crmConstructionMilestone.findMany({
    where: {
      tenantId,
      projectId,
      OR: [
        // Milestones whose target date or completedDate falls within the quarter
        { targetDate: { gte: lookbackStart, lte: lookbackEnd } },
        { completedDate: { gte: lookbackStart, lte: lookbackEnd } },
        // Milestones updated during the quarter
        { updatedAt: { gte: lookbackStart, lte: lookbackEnd } },
      ],
    },
    orderBy: { sequence: "asc" },
  })

  // 5. Build milestones JSON + photos JSON
  const milestonesPayload = milestones.map(m => ({
    id: m.id,
    name: m.name,
    code: m.code,
    sequence: m.sequence,
    completionPct: m.completionPct,
    status: m.status,
    targetDate: m.targetDate?.toISOString() ?? null,
    completedDate: m.completedDate?.toISOString() ?? null,
    certifiedBy: m.certifiedBy,
    certifiedAt: m.certifiedAt?.toISOString() ?? null,
    notes: m.notes,
  }))

  // Aggregate all photos across milestones
  const allPhotos: string[] = []
  for (const m of milestones) {
    if (m.evidencePhotos) {
      try {
        const photos = JSON.parse(m.evidencePhotos) as string[]
        if (Array.isArray(photos)) allPhotos.push(...photos)
      } catch {
        // ignore malformed JSON
      }
    }
  }

  // 6. Resolve state portal deep-link (if project has state)
  const portal = project.state ? getReraPortal(project.state) : null
  const portalUrl = portal?.quarterlyPortal ?? portal?.url ?? null

  // 7. Create the quarterly-update row with status="due"
  const row = await db.crmReraQuarterlyUpdate.create({
    data: {
      tenantId,
      projectId,
      quarter: qInfo.quarter,
      year: qInfo.year,
      milestones: JSON.stringify(milestonesPayload),
      photos: JSON.stringify(allPhotos),
      portalUrl,
      status: "due",
      notes: milestones.length === 0
        ? `No construction milestones found for Q${qInfo.quarter} ${qInfo.year}.`
        : `${milestones.length} milestone(s) attached.`,
    },
  })

  return { success: true, data: row }
}

// ─── submitQuarterlyUpdate ─────────────────────────────────────────────────
/**
 * Marks a quarterly-update row as submitted. Sets submittedAt + submittedBy
 * + portalRef (the portal's submission reference ID, if available) and
 * status="submitted". Logs the action to CrmAuditLog.
 */
export async function submitQuarterlyUpdate(
  tenantId: string,
  updateId: string,
  submittedBy: string,
  portalRef?: string,
): Promise<ServiceResult<CrmReraQuarterlyUpdate>> {
  const existing = await db.crmReraQuarterlyUpdate.findFirst({ where: { id: updateId, tenantId } })
  if (!existing) return { success: false, error: "Quarterly update not found" }
  if (existing.status === "submitted" || existing.status === "acknowledged") {
    return { success: false, error: `Quarterly update already ${existing.status}` }
  }

  const updated = await db.crmReraQuarterlyUpdate.update({
    where: { id: updateId },
    data: {
      status: "submitted",
      submittedAt: new Date(),
      submittedBy,
      portalRef: portalRef ?? null,
    },
  })

  // Log to CrmAuditLog (use defensive JSON.stringify)
  await db.crmAuditLog.create({
    data: {
      tenantId,
      actorId: submittedBy,
      actorType: "user",
      action: "submit",
      entityType: "CrmReraQuarterlyUpdate",
      entityId: updateId,
      before: safeJson(existing),
      after: safeJson(updated),
    },
  }).catch(() => {
    // audit-log write is best-effort — never block submit on audit failure
  })

  return { success: true, data: updated }
}

// ─── getQuarterlyUpdateStatus ───────────────────────────────────────────────
/**
 * Returns the current quarter's update, the next due quarter, and the full
 * history of past updates for a project. Used to render the compliance badge
 * on the project detail page.
 */
export async function getQuarterlyUpdateStatus(
  tenantId: string,
  projectId: string,
): Promise<{
  current: CrmReraQuarterlyUpdate | null
  next: { quarter: number; year: number; dueDate: Date } | null
  history: CrmReraQuarterlyUpdate[]
}> {
  // 1. Verify project exists
  const project = await db.crmProject.findFirst({ where: { id: projectId, tenantId } })
  if (!project) return { current: null, next: null, history: [] }

  // 2. Current quarter
  const currentQ = getQuarterForDate(new Date())

  // 3. Current update row for current quarter (if any)
  const current = await db.crmReraQuarterlyUpdate.findFirst({
    where: { tenantId, projectId, quarter: currentQ.quarter, year: currentQ.year },
    orderBy: { createdAt: "desc" },
  })

  // 4. Next quarter (the next one to be due)
  let nextQuarter = currentQ.quarter + 1
  let nextYear = currentQ.year
  if (nextQuarter > 4) {
    nextQuarter = 1
    nextYear += 1
  }
  const nextQInfo = buildQuarterInfo(nextQuarter, nextYear)
  const next = { quarter: nextQuarter, year: nextYear, dueDate: nextQInfo.dueDate }

  // 5. History — all past updates for this project, most recent first
  const history = await db.crmReraQuarterlyUpdate.findMany({
    where: { tenantId, projectId },
    orderBy: [{ year: "desc" }, { quarter: "desc" }],
  })

  return { current, next, history }
}

// ─── RERA number validation ─────────────────────────────────────────────────
/**
 * Validates the format of a RERA project/agent registration number.
 *
 * Canonical format (MahaRERA):
 *   <Prefix><StateCode><Year><Serial>
 *   - Prefix: P (project) | A (agent/broker) | C (channel partner) | PR (promoter)
 *   - StateCode: 2 digits (see STATE_CODES table)
 *   - Year: 4 digits (year of registration, e.g. 2017)
 *   - Serial: 5-7 digits
 *
 * Examples:
 *   P51700001234     → P + 17 (Maharashtra) + 0000 (year embedded in serial) + 01234
 *   A52100001234     → A (agent) + 21 (Odisha) + ...
 *   PR1707200012345  → PR (promoter) + 17 (Maharashtra) + 07 (month) + 2020 (year) + 12345 (serial)
 *
 * We accept a permissive regex: starts with [P|A|C|PR]+digits, total length 12-15,
 * and we attempt to extract the 2-digit state code from positions 1-3 (depending
 * on prefix length). If the state is known, we cross-check the state code.
 *
 * Returns:
 *   - valid: boolean
 *   - format: human-readable description
 *   - expires?: optional expiry date (RERA registrations are valid for 5 years
 *     from grant; we estimate from the parsed year)
 */
export function validateReraNumber(
  reraNumber: string,
  state?: string,
): { valid: boolean; format: string; expires?: Date; parsed?: { prefix: string; stateCode?: string; serial?: string } } {
  if (!reraNumber) return { valid: false, format: "Empty RERA number" }

  // Normalize — uppercase, strip spaces
  const norm = reraNumber.trim().toUpperCase().replace(/\s+/g, "")
  if (!norm) return { valid: false, format: "Empty RERA number" }

  // Allowable prefixes
  const prefixMatch = norm.match(/^(PR|P|A|C)(\d{10,14})$/)
  if (!prefixMatch) {
    return {
      valid: false,
      format: "Expected format: <Prefix><StateCode><Year><Serial> (e.g., P51700001234 for MahaRERA project, A52100001234 for agent)",
    }
  }

  const prefix = prefixMatch[1]
  const digits = prefixMatch[2]

  // For "P"/"A"/"C" prefix: state code = first 2 digits, year = next 4 digits
  // For "PR" prefix: state code = first 2 digits, year = next 4 digits (after PR)
  const stateCode = digits.slice(0, 2)
  const yearStr = digits.slice(2, 6)
  const serial = digits.slice(6)
  const yearNum = parseInt(yearStr, 10)
  const serialNum = parseInt(serial, 10)

  // Cross-check state code against known map (if state supplied)
  let stateMatch = true
  let matchedState: string | undefined
  if (state) {
    const expected = STATE_CODES[state]
    if (expected && expected !== stateCode) {
      stateMatch = false
    } else if (expected && expected === stateCode) {
      matchedState = state
    }
    // If state supplied but unknown, we accept any 2-digit state code.
  } else {
    // Look up state by state code (for advisory purposes)
    for (const [sName, code] of Object.entries(STATE_CODES)) {
      if (code === stateCode) {
        matchedState = sName
        break
      }
    }
  }

  // Validate year range (RERA came into force on 1 May 2017)
  const validYear = yearNum >= 2016 && yearNum <= new Date().getFullYear() + 1
  // Serial should be a non-zero number
  const validSerial = serialNum > 0 && serial.length >= 4

  const valid = stateMatch && validYear && validSerial
  const formatDesc = `${prefix === "P" ? "Project" : prefix === "A" ? "Agent" : prefix === "C" ? "Channel Partner" : "Promoter"} registration — State ${matchedState ?? stateCode}, Year ${yearStr}, Serial ${serial}`

  // RERA registrations are valid for 5 years from grant.
  const expires = valid && validYear ? new Date(yearNum + 5, 3, 30) : undefined

  return {
    valid,
    format: formatDesc,
    expires,
    parsed: { prefix, stateCode, serial },
  }
}

// ─── checkAgentReraValidity ─────────────────────────────────────────────────
/**
 * Validates the RERA registration of a broker (CrmBroker). Checks:
 *   1. Broker has a reraNumber (else: invalid)
 *   2. reraNumber format is valid (per validateReraNumber)
 *   3. If the parsed expiry date is in the past, add a warning.
 *
 * Returns a result object with `valid`, `reraNumber`, `validTill`, `warnings[]`.
 */
export async function checkAgentReraValidity(
  brokerId: string,
): Promise<{ valid: boolean; reraNumber?: string; validTill?: Date; warnings: string[] }> {
  const broker = await db.crmBroker.findUnique({ where: { id: brokerId } })
  if (!broker) return { valid: false, warnings: ["Broker not found"] }
  if (!broker.reraNumber) {
    return { valid: false, warnings: ["Broker has no RERA registration number on file — Sec 9 of RERA Act makes this mandatory for agents."] }
  }

  const validation = validateReraNumber(broker.reraNumber)
  const warnings: string[] = []

  if (!validation.valid) {
    warnings.push(`RERA number format invalid: ${validation.format}`)
    return { valid: false, reraNumber: broker.reraNumber, warnings }
  }

  // Check expiry (5 years from grant)
  if (validation.expires) {
    const now = new Date()
    if (validation.expires < now) {
      warnings.push(`RERA registration expired on ${validation.expires.toISOString().slice(0, 10)}. Renewal required to continue practising.`)
      return { valid: false, reraNumber: broker.reraNumber, validTill: validation.expires, warnings }
    }
    // Warn if expiry is within 90 days
    const ninetyDaysFromNow = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000)
    if (validation.expires < ninetyDaysFromNow) {
      warnings.push(`RERA registration expires on ${validation.expires.toISOString().slice(0, 10)} — renewal advised within 90 days.`)
    }
  }

  // Sanity check — broker status
  if (broker.status !== "active") {
    warnings.push(`Broker status is "${broker.status}" — ensure suspension is not due to RERA compliance issue.`)
  }

  return {
    valid: warnings.length === 0 || !warnings.some(w => /invalid|expired/i.test(w)),
    reraNumber: broker.reraNumber,
    validTill: validation.expires,
    warnings,
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────
/**
 * Defensive JSON serializer — handles undefined + circular refs by stripping
 * undefined keys and falling back to a placeholder string.
 */
function safeJson(value: unknown): string | null {
  if (value === undefined || value === null) return null
  try {
    return JSON.stringify(value, (_k, v) => (v === undefined ? null : v), 2)
  } catch {
    try {
      // Try with a replacer that drops circular references
      const seen = new WeakSet()
      return JSON.stringify(value, (_k, v) => {
        if (typeof v === "object" && v !== null) {
          if (seen.has(v)) return "[Circular]"
          seen.add(v)
        }
        return v === undefined ? null : v
      })
    } catch {
      return "[Unserializable]"
    }
  }
}
