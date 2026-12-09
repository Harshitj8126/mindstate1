// ─────────────────────────────────────────────────────────────────────────────
// real-estate-ai.ts — AI engine for the Real Estate vertical.
// ─────────────────────────────────────────────────────────────────────────────
// Implements 4 named AI features:
//   1. AI Property Matching  — embed lead requirements + each property
//      description, compute cosine similarity, combine with a 7-factor rule-based
//      score (budget/location/bhk/furnishing/type/price/RERA), persist top-N to
//      CrmAiPropertyMatch.
//   2. AI Valuation          — call LLM (Z.AI glm-4.6) to predict a suggested
//      price for a property based on its attributes + recent closed-won lead
//      prices as comparable sales proxy; persist to CrmAiValuation.
//   3. AI Next-Best-Action    — call LLM to recommend the single best next
//      action for a sales agent given lead context (activities, interests,
//      visits, matches); persist to CrmAiNextBestAction (mark previous pending
//      ones expired).
//   4. AI Follow-up Draft    — call LLM to draft a channel-appropriate
//      (whatsapp | email | sms) follow-up message for a lead; return draft +
//      suggested send time.
//
// Used by:
//   - src/app/api/v1/crm/ai/match/route.ts            (POST)
//   - src/app/api/v1/crm/ai/valuation/route.ts        (POST)
//   - src/app/api/v1/crm/ai/next-best-action/route.ts (POST)
//   - src/app/api/v1/crm/ai/followup-draft/route.ts   (POST)
//   - src/app/api/v1/crm/ai/matches/route.ts          (GET — list persisted)
//   - src/lib/real-estate-ai-tools.ts                (chatbot tools)
//
// Embeddings come from src/lib/embeddings.ts (Xenova/all-MiniLM-L6-v2, 384-dim,
// Float32Array). The cosine similarity helper below accepts both number[] and
// Float32Array so callers can pass either shape.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { embed } from "@/lib/embeddings"
import { scoreLead } from "@/lib/lead-scoring"
import ZAI from "z-ai-web-dev-sdk"

// ─── Types ──────────────────────────────────────────────────────────────────
type Vec = number[] | Float32Array

export interface FollowupDraft {
  channel: "whatsapp" | "email" | "sms"
  draft: string
  suggestedSendTime: string // ISO 8601
  tone: string
  subject?: string // email only
}

export interface PropertyMatch {
  propertyId: string
  score: number
  reasoning: Record<string, number>
}

export interface MatchResult {
  leadId: string
  matches: PropertyMatch[]
}

export interface ValuationResult {
  propertyId: string
  suggestedPrice: number
  confidence: number
  factors: Record<string, number>
  reasoning: string
}

export interface NextBestActionResult {
  leadId: string
  action: string
  score: number
  reasoning: string
  contextData: any
}

// ─── Fixed action vocabulary for Next-Best-Action ─────────────────────────
export const NEXT_BEST_ACTIONS = [
  "schedule_site_visit",
  "send_brochure",
  "call_followup",
  "share_emi_estimate",
  "send_demand_letter",
  "share_virtual_tour",
  "none",
] as const

// ─── Z.AI singleton ──────────────────────────────────────────────────────────
let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() {
  if (!zaiInstance) zaiInstance = await ZAI.create()
  return zaiInstance
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

/**
 * Defensive JSON extraction — LLMs sometimes wrap JSON in markdown code fences
 * or pre/post text. This finds the first {...} block and parses it.
 */
function extractJsonObject(text: string): any | null {
  if (!text) return null
  // Strip markdown code fences
  const cleaned = text.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    // Fallback: regex-extract first {...} block
    const match = cleaned.match(/\{[\s\S]*\}/)
    if (match) {
      try {
        return JSON.parse(match[0])
      } catch {
        return null
      }
    }
    return null
  }
}

// ─── Cosine similarity (works with number[] or Float32Array) ─────────────────
/**
 * Cosine similarity between two vectors. Inline implementation per the task
 * spec (no external dependency). Returns 0 for empty / mismatched-length
 * vectors or all-zero vectors.
 */
export function cosineSimilarity(a: Vec, b: Vec): number {
  if (!a || !b) return 0
  const len = Math.min(a.length, b.length)
  if (len === 0) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < len; i++) {
    const av = (a as any)[i] as number
    const bv = (b as any)[i] as number
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

// ─── Budget parser ─────────────────────────────────────────────────────────
/**
 * Parse Indian real-estate budget strings to {min, max} in rupees.
 *   "1-1.5 Cr"      → {min: 10_000_000, max: 15_000_000}
 *   "50L-80L"       → {min: 5_000_000,  max: 8_000_000}
 *   "1 Cr"          → {min: 8_000_000,  max: 12_000_000}  (±20% range)
 *   "₹75 lakh"      → {min: 6_000_000,  max: 9_000_000}
 *   "between 50 and 70 lakhs" → {min: 5_000_000, max: 7_000_000}
 *   "80,00,000"     → {min: 6_400_000,  max: 9_600_000}
 * Returns null if no recognisable amount.
 */
export function parseBudget(budget: string | null | undefined): { min: number; max: number } | null {
  if (!budget) return null
  const s = budget.toLowerCase().replace(/,/g, "").replace(/₹/g, "").trim()
  if (!s) return null

  // Multiplier helpers
  const mult = (unit: string): number => {
    if (unit.startsWith("cr")) return 10_000_000
    if (unit.startsWith("l")) return 100_000
    if (unit.startsWith("k")) return 1_000
    return 1
  }

  // Find all "<number> <unit>" pairs
  const re = /(\d+(?:\.\d+)?)\s*(cr|crore|l|lakh|lac|lakhs|k|thousand)?/g
  const pairs: Array<{ value: number; unit: string }> = []
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) !== null) {
    const value = parseFloat(m[1])
    if (!isNaN(value)) {
      pairs.push({ value, unit: (m[2] || "").trim() })
    }
  }

  if (pairs.length === 0) return null

  // ── Unit propagation ────────────────────────────────────────────────────
  // Handle patterns like "1-1.5 Cr" or "75-80 L" where the unit appears only
  // on the last number — propagate it backward to any preceding unit-less
  // pairs (the unit applies to both endpoints of the range).
  if (pairs.length >= 2) {
    const lastWithUnit = [...pairs].reverse().find((p) => p.unit)
    if (lastWithUnit) {
      const unit = lastWithUnit.unit
      for (const p of pairs) {
        if (!p.unit) p.unit = unit
      }
    }
  }

  if (pairs.length === 1) {
    const v = pairs[0].value * mult(pairs[0].unit)
    return { min: Math.round(v * 0.8), max: Math.round(v * 1.2) }
  }

  // Two or more — assume first two are min and max (in order of appearance)
  const a = pairs[0].value * mult(pairs[0].unit)
  const b = pairs[1].value * mult(pairs[1].unit)
  return {
    min: Math.round(Math.min(a, b)),
    max: Math.round(Math.max(a, b)),
  }
}

// ─── Text builders ──────────────────────────────────────────────────────────
/**
 * Concatenate a lead's requirements into a single semantic-search-friendly
 * text string. Used as the embedding query for AI property matching.
 */
export function buildLeadRequirementsText(lead: any): string {
  const parts: string[] = []
  if (lead.budget) parts.push(`Budget: ${lead.budget}`)
  if (lead.preferredLocation) parts.push(`Preferred location: ${lead.preferredLocation}`)
  if (lead.propertyType) parts.push(`Property type: ${lead.propertyType}`)
  if (lead.bHKPreference) parts.push(`BHK: ${lead.bHKPreference}`)
  if (lead.furnishingPreference) parts.push(`Furnishing: ${lead.furnishingPreference}`)
  if (lead.timeline) parts.push(`Timeline: ${lead.timeline}`)
  if (lead.loanRequired) parts.push("Loan: required")
  if (lead.notes) parts.push(`Notes: ${lead.notes}`)
  if (lead.name) parts.push(`Lead name: ${lead.name}`)
  return parts.join(". ") || "No requirements specified."
}

/**
 * Concatenate a property's listing attributes into a single semantic-search
 * -friendly text. Used as the embedding document for AI property matching.
 */
export function buildPropertyDescriptionText(property: any): string {
  const parts: string[] = []
  if (property.title) parts.push(property.title)
  if (property.propertyType) parts.push(`Type: ${property.propertyType}`)
  if (property.configuration) parts.push(`Configuration: ${property.configuration}`)
  if (property.location) parts.push(`Location: ${property.location}`)
  if (property.city) parts.push(`City: ${property.city}`)
  if (property.area) parts.push(`Area: ${property.area}`)
  if (property.carpetArea) parts.push(`Carpet area: ${property.carpetArea}`)
  if (property.floor) parts.push(`Floor: ${property.floor}`)
  if (property.facing) parts.push(`Facing: ${property.facing}`)
  if (property.furnishing) parts.push(`Furnishing: ${property.furnishing}`)
  if (property.ageOfProperty) parts.push(`Age: ${property.ageOfProperty}`)
  if (typeof property.price === "number") parts.push(`Price: ₹${property.price}`)
  if (property.pricePerSqft) parts.push(`Price/sqft: ₹${property.pricePerSqft}`)
  if (property.amenities) {
    const a = safeJsonParse<string[]>(property.amenities, [])
    if (a.length > 0) parts.push(`Amenities: ${a.join(", ")}`)
  }
  if (property.parkingCount) parts.push(`Parking: ${property.parkingCount}`)
  if (property.reraRegistered) parts.push("RERA registered")
  if (property.reraNumber) parts.push(`RERA: ${property.reraNumber}`)
  if (property.readyToMove) parts.push("Ready to move")
  if (property.possessionDate) parts.push(`Possession: ${property.possessionDate}`)
  if (property.description) parts.push(property.description)
  return parts.join(". ") || "No description available."
}

// ─── Rule-based scoring (0-100, 7 factors) ──────────────────────────────────
/**
 * Compute a rule-based 0-100 match score between a lead and a property, with
 * named factors:
 *   budgetMatch      0-25  (budget window overlap with property.price)
 *   locationMatch    0-20  (preferredLocation substring match against property.location/city)
 *   bhkMatch         0-15  (bHKPreference vs property.propertyType/configuration)
 *   furnishingMatch   0-10  (furnishingPreference vs property.furnishing)
 *   typeMatch         0-10  (propertyType vs property.propertyType)
 *   priceMatch        0-10  (exact-price overlap test — bonus on top of budgetMatch)
 *   reraMatch         0-10  (RERA-registered property preferred)
 */
export function ruleBasedScore(lead: any, property: any): {
  score: number
  factors: Record<string, number>
} {
  const factors: Record<string, number> = {
    budgetMatch: 0,
    locationMatch: 0,
    bhkMatch: 0,
    furnishingMatch: 0,
    typeMatch: 0,
    priceMatch: 0,
    reraMatch: 0,
  }

  // ── budgetMatch (0-25) ────────────────────────────────────────────────────
  const budget = parseBudget(lead.budget)
  const propPrice = typeof property.price === "number" ? property.price : null
  if (budget && propPrice != null) {
    if (propPrice >= budget.min && propPrice <= budget.max) {
      factors.budgetMatch = 25 // inside window
    } else {
      // Distance from window — outside by X% → linearly scaled
      const dist = propPrice < budget.min ? budget.min - propPrice : propPrice - budget.max
      const mid = (budget.min + budget.max) / 2 || budget.max
      const ratio = mid > 0 ? dist / mid : 1
      factors.budgetMatch = Math.max(0, Math.round(25 * (1 - Math.min(1, ratio * 2))))
    }
  } else if (budget && propPrice == null) {
    factors.budgetMatch = 8 // lead has budget, property price unknown — partial credit
  }

  // ── locationMatch (0-20) ──────────────────────────────────────────────────
  if (lead.preferredLocation && property.location) {
    const pref = lead.preferredLocation.toLowerCase().trim()
    const loc = (property.location || "").toLowerCase()
    const city = (property.city || "").toLowerCase()
    if (pref && (loc.includes(pref) || pref.includes(loc) || (city && pref.includes(city)))) {
      factors.locationMatch = 20
    } else {
      // Token overlap (word-level)
      const prefTokens = pref.split(/[,\s]+/).filter((t: string) => t.length > 2)
      const locTokens = loc.split(/[,\s]+/).filter((t: string) => t.length > 2)
      const overlap = prefTokens.filter((t: string) => locTokens.includes(t)).length
      if (overlap > 0) {
        factors.locationMatch = Math.min(20, Math.round((overlap / Math.max(1, prefTokens.length)) * 20))
      }
    }
  }

  // ── bhkMatch (0-15) ────────────────────────────────────────────────────────
  if (lead.bHKPreference) {
    const prefBhk = lead.bHKPreference.toLowerCase().replace(/\s/g, "")
    const propType = (property.propertyType || "").toLowerCase().replace(/\s/g, "")
    const propConfig = (property.configuration || "").toLowerCase().replace(/\s/g, "")
    if (prefBhk && (propType.includes(prefBhk) || propConfig.includes(prefBhk))) {
      factors.bhkMatch = 15
    } else if (prefBhk) {
      // Extract digit e.g. "2bhk" → 2, compare to property's bhk digit
      const prefDigit = prefBhk.match(/(\d)/)
      const propDigit = (propType + propConfig).match(/(\d)bhk/)
      if (prefDigit && propDigit && prefDigit[1] === propDigit[1]) {
        factors.bhkMatch = 10
      }
    }
  }

  // ── furnishingMatch (0-10) ────────────────────────────────────────────────
  if (lead.furnishingPreference && property.furnishing) {
    const pref = lead.furnishingPreference.toLowerCase().trim()
    const pf = (property.furnishing || "").toLowerCase().trim()
    if (pref && pf && (pf.includes(pref) || pref.includes(pf))) {
      factors.furnishingMatch = 10
    } else if (pref && pf) {
      // Both semi-furnished matches "furnished" partially
      const prefRoot = pref.replace(/semi-?/, "").replace(/-?furnished/, "") || pref
      const pfRoot = pf.replace(/semi-?/, "").replace(/-?furnished/, "") || pf
      if (prefRoot === pfRoot) factors.furnishingMatch = 6
    }
  }

  // ── typeMatch (0-10) ──────────────────────────────────────────────────────
  if (lead.propertyType) {
    const prefType = lead.propertyType.toLowerCase().trim()
    const propType = (property.propertyType || "").toLowerCase().trim()
    if (prefType && propType && (propType.includes(prefType) || prefType.includes(propType))) {
      factors.typeMatch = 10
    } else if (prefType && propType) {
      // Plot/Villa/Commercial/Residential category match
      const cats = ["residential", "commercial", "plot", "villa", "apartment"]
      const prefCat = cats.find((c) => prefType.includes(c) || c.includes(prefType))
      const propCat = cats.find((c) => propType.includes(c) || c.includes(propType))
      if (prefCat && propCat && prefCat === propCat) factors.typeMatch = 5
    }
  }

  // ── priceMatch (0-10) — small bonus for properties within 15% of lead budget mid ──
  if (budget && propPrice != null) {
    const mid = (budget.min + budget.max) / 2 || budget.max
    if (mid > 0) {
      const ratio = Math.abs(propPrice - mid) / mid
      if (ratio <= 0.05) factors.priceMatch = 10
      else if (ratio <= 0.10) factors.priceMatch = 7
      else if (ratio <= 0.15) factors.priceMatch = 4
      else if (ratio <= 0.25) factors.priceMatch = 2
    }
  }

  // ── reraMatch (0-10) ──────────────────────────────────────────────────────
  if (property.reraRegistered || property.reraNumber) {
    factors.reraMatch = 10
  }

  const score = Math.round(
    factors.budgetMatch +
    factors.locationMatch +
    factors.bhkMatch +
    factors.furnishingMatch +
    factors.typeMatch +
    factors.priceMatch +
    factors.reraMatch
  )

  return { score: Math.min(100, score), factors }
}

// ─── 1. AI Property Matching ────────────────────────────────────────────────
/**
 * Match a lead to the tenant's available properties using a 40% semantic
 * (cosine similarity) + 60% rule-based scoring blend. Persists top-N matches
 * to CrmAiPropertyMatch (replacing existing rows for this lead), and returns
 * the matches.
 *
 * @param tenantId — tenant scope
 * @param leadId   — lead to match
 * @param topN     — number of matches to persist/return (default 5)
 */
export async function matchLeadToProperties(
  tenantId: string,
  leadId: string,
  topN: number = 5
): Promise<MatchResult> {
  const lead = await db.crmLead.findFirst({ where: { id: leadId, tenantId } })
  if (!lead) {
    return { leadId, matches: [] }
  }

  // Pull available + booked (not sold) properties for this tenant
  const properties = await db.crmProperty.findMany({
    where: {
      tenantId,
      status: { in: ["available", "booked"] },
    },
    take: 200, // safety cap
  })

  if (properties.length === 0) {
    // Still wipe prior matches for this lead
    await db.crmAiPropertyMatch.deleteMany({ where: { tenantId, leadId } })
    return { leadId, matches: [] }
  }

  // Embed lead + property descriptions.
  //
  // We deliberately call `embed(text)` once per text instead of `embedBatch()`
  // because `embedBatch()` in src/lib/embeddings.ts has a known issue where
  // the per-text tensors are not sliced correctly when the underlying pipeline
  // returns a single batched Tensor (all returned Float32Arrays become
  // identical). Calling `embed()` per text is ~30ms each after the model is
  // loaded (one-time ~5s), well within the 60s route budget for ≤200 props.
  // All embed calls share the same lazily-loaded model singleton.
  const leadText = buildLeadRequirementsText(lead)
  const propTexts = properties.map(buildPropertyDescriptionText)

  const textsToEmbed = [leadText, ...propTexts]
  const embeddings = await Promise.all(textsToEmbed.map((t) => embed(t)))
  const leadEmb = embeddings[0]
  const propEmbs = embeddings.slice(1)

  // Rule-based score for every property + cosine sim against lead embedding
  const scored = properties.map((property, idx) => {
    const rule = ruleBasedScore(lead, property)
    const cosSim = leadEmb && propEmbs[idx]
      ? cosineSimilarity(leadEmb, propEmbs[idx] as Float32Array)
      : 0
    // Normalise cosine (-1..1 → 0..1), then × 100
    const cosScore = Math.max(0, (cosSim + 1) / 2) * 100
    const combined = Math.round((cosScore * 0.4) + (rule.score * 0.6))
    return {
      propertyId: property.id,
      property,
      score: Math.min(100, Math.max(0, combined)),
      reasoning: {
        ...rule.factors,
        cosineSimilarity: Math.round(cosSim * 1000) / 1000,
        ruleScore: rule.score,
      } as Record<string, number>,
    }
  })

  // Rank + take top-N
  scored.sort((a, b) => b.score - a.score)
  const topMatches = scored.slice(0, Math.max(1, Math.min(topN, scored.length)))

  // Persist (replace existing rows for this lead)
  await db.crmAiPropertyMatch.deleteMany({ where: { tenantId, leadId } })
  if (topMatches.length > 0) {
    await db.crmAiPropertyMatch.createMany({
      data: topMatches.map((m) => ({
        tenantId,
        leadId,
        propertyId: m.propertyId,
        score: m.score,
        reasoning: JSON.stringify(m.reasoning),
      })),
    })
  }

  return {
    leadId,
    matches: topMatches.map((m) => ({
      propertyId: m.propertyId,
      score: m.score,
      reasoning: m.reasoning,
    })),
  }
}

// ─── 2. AI Valuation ────────────────────────────────────────────────────────
/**
 * Predict a suggested price for a property using the LLM. Inputs to the model:
 * location, configuration, carpet area, age, floor, facing, amenities, RERA
 * status, and recent comparable sales (proxy = lead-conversion / booking
 * agreement values for the tenant). Persist to CrmAiValuation.
 *
 * @returns { propertyId, suggestedPrice, confidence, factors, reasoning }
 */
export async function generateAiValuation(
  tenantId: string,
  propertyId: string
): Promise<ValuationResult> {
  const property = await db.crmProperty.findFirst({ where: { id: propertyId, tenantId } })
  if (!property) {
    return {
      propertyId,
      suggestedPrice: 0,
      confidence: 0,
      factors: {},
      reasoning: "Property not found.",
    }
  }

  // Comparable sales proxy: pull recent CrmBooking agreementValues for the tenant
  const recentBookings = await db.crmBooking.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { agreementValue: true, customerName: true, createdAt: true, unitId: true },
  })
  const comparables = recentBookings
    .filter((b) => b.agreementValue > 0)
    .map((b) => ({ price: b.agreementValue, when: b.createdAt.toISOString().slice(0, 10) }))

  const amenities = safeJsonParse<string[]>(property.amenities, [])
  const factors: Record<string, number> = {
    listedPrice: property.price,
    carpetArea: parseFloat(property.carpetArea || "0") || 0,
    parking: property.parkingCount,
    reraRegistered: property.reraRegistered ? 1 : 0,
    readyToMove: property.readyToMove ? 1 : 0,
    comparablesCount: comparables.length,
  }

  const systemPrompt = `You are an expert real-estate valuation AI for the Indian market. Predict a fair market suggested price (INR) for the property below, given its attributes and recent comparable sales in the same tenant's portfolio. Return STRICT JSON only — no prose. Schema:
{
  "suggestedPrice": <number INR>,
  "confidence": <0..1 float>,
  "factors": {
    "locationIndex": <0..1>,
    "configurationPremium": <0..1>,
    "carpetAreaAdjustment": <0..1>,
    "ageAdjustment": <0..1>,
    "floorPremium": <0..1>,
    "facingPremium": <0..1>,
    "amenitiesPremium": <0..1>,
    "reraPremium": <0..1>,
    "marketTrend": <0..1>
  },
  "reasoning": "<short explanation citing the inputs>"
}
Use Indian Rupees. Be conservative. If inputs are sparse, lower confidence. Never invent RERA numbers or sales not in the comparables list.`

  const userPrompt = `Property to value:
- Title: ${property.title}
- Type: ${property.propertyType}
- Configuration: ${property.configuration || "n/a"}
- Location: ${property.location}
- City: ${property.city || "n/a"}
- Area (built-up): ${property.area || "n/a"}
- Carpet area: ${property.carpetArea || "n/a"} sqft
- Floor: ${property.floor || "n/a"}
- Facing: ${property.facing || "n/a"}
- Furnishing: ${property.furnishing}
- Age: ${property.ageOfProperty || "n/a"}
- Listed price: ₹${property.price}
- Price per sqft: ₹${property.pricePerSqft ?? "n/a"}
- Amenities: ${amenities.length > 0 ? amenities.join(", ") : "none"}
- Parking: ${property.parkingCount}
- RERA registered: ${property.reraRegistered ? "yes" : "no"} (number: ${property.reraNumber || "n/a"})
- Ready to move: ${property.readyToMove ? "yes" : "no"}
- Possession date: ${property.possessionDate || "n/a"}
- Description: ${property.description || "n/a"}

Recent comparable sales in the same tenant's portfolio (price INR, date):
${comparables.length > 0 ? comparables.map((c) => `- ₹${c.price} on ${c.when}`).join("\n") : "None available"}

Return only the JSON object.`

  const zai = await getZai()
  let parsed: any = null
  try {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      model: "glm-4.6",
      thinking: { type: "disabled" },
    } as any)
    const content = completion.choices?.[0]?.message?.content || ""
    parsed = extractJsonObject(content)
  } catch (err: any) {
    console.error("[real-estate-ai] valuation LLM call failed:", err?.message)
  }

  const suggestedPrice = typeof parsed?.suggestedPrice === "number"
    ? Math.max(0, Math.round(parsed.suggestedPrice))
    : property.price // fallback to listed price
  const confidence = typeof parsed?.confidence === "number"
    ? Math.min(1, Math.max(0, parsed.confidence))
    : 0.5
  const llmFactors: Record<string, number> = parsed?.factors && typeof parsed.factors === "object"
    ? parsed.factors
    : {}
  const reasoning = typeof parsed?.reasoning === "string"
    ? parsed.reasoning
    : "LLM valuation unavailable — fell back to listed price."

  // Persist to CrmAiValuation
  const mergedFactors = { ...factors, ...llmFactors }
  await db.crmAiValuation.create({
    data: {
      tenantId,
      propertyId,
      suggestedPrice,
      confidence,
      factors: JSON.stringify(mergedFactors),
      reasoning,
    },
  })

  return {
    propertyId,
    suggestedPrice,
    confidence,
    factors: mergedFactors,
    reasoning,
  }
}

// ─── 3. AI Next-Best-Action ─────────────────────────────────────────────────
/**
 * Recommend the single best next action for a sales agent to take for a lead,
 * from a fixed vocabulary: schedule_site_visit, send_brochure, call_followup,
 * share_emi_estimate, send_demand_letter, share_virtual_tour, none.
 *
 * The LLM receives: lead profile + score, recent activities, property interests,
 * site visits, and the latest AI property matches. It returns an action,
 * confidence score (0-100), reasoning, and context data (best time, recommended
 * property IDs, draft message). Persisted to CrmAiNextBestAction; previous
 * pending rows for this lead are marked "expired".
 */
export async function generateNextBestAction(
  tenantId: string,
  leadId: string
): Promise<NextBestActionResult> {
  const lead = await db.crmLead.findFirst({ where: { id: leadId, tenantId } })
  if (!lead) {
    return {
      leadId,
      action: "none",
      score: 0,
      reasoning: "Lead not found.",
      contextData: {},
    }
  }

  const [activities, interests, visits, matches] = await Promise.all([
    db.crmActivity.findMany({
      where: { tenantId, leadId },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { type: true, title: true, description: true, createdAt: true, completedAt: true, outcome: true },
    }),
    db.crmPropertyInterest.findMany({
      where: { leadId },
      include: { property: { select: { id: true, title: true, location: true, price: true, propertyType: true } } },
      take: 10,
    }),
    db.crmSiteVisit.findMany({
      where: { leadId },
      orderBy: { scheduledAt: "desc" },
      take: 5,
      select: { id: true, scheduledAt: true, status: true, meetingMode: true },
    }),
    db.crmAiPropertyMatch.findMany({
      where: { tenantId, leadId },
      orderBy: { score: "desc" },
      take: 5,
      select: { propertyId: true, score: true, reasoning: true },
    }),
  ])

  const leadScore = scoreLead({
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

  const actionVocab = NEXT_BEST_ACTIONS.join(" | ")
  const systemPrompt = `You are the Next-Best-Action recommender for an Indian real-estate sales agent. Pick exactly ONE action from this fixed vocabulary:
${actionVocab}

Return STRICT JSON only — no prose. Schema:
{
  "action": "<one of the vocabulary>",
  "score": <0-100 confidence>,
  "reasoning": "<1-2 sentence explanation>",
  "contextData": {
    "bestTime": "<e.g. 'Saturday 11:00 AM' or null if unknown>",
    "recommendedPropertyIds": ["<propertyId>", ...],
    "draftMessage": "<a short draft the agent can copy-paste to the lead>",
    "suggestedChannel": "whatsapp|email|sms|call"
  }
}

Rules:
- If the lead is new (no activities yet) and has high score → call_followup.
- If a site visit has not been booked AND there are strong matches (score >= 60) → schedule_site_visit.
- If the lead expressed interest (propertyInterest rows) but no brochure sent → send_brochure.
- If the lead has a clear budget → share_emi_estimate.
- If a booking exists with outstanding dues → send_demand_letter.
- If the property has a vrTourUrl or virtualMeetingUrl → share_virtual_tour.
- If the lead is closed_won / closed_lost → action="none".
- Keep draftMessage under 120 chars, friendly, in the lead's apparent language (default English/Hinglish).`

  const interestsBlock = interests.length > 0
    ? interests.map((i) => `- ${i.property.title} (₹${i.property.price}, ${i.property.location}, ${i.property.propertyType}) — interest: ${i.interestLevel}`).join("\n")
    : "None"
  const activitiesBlock = activities.length > 0
    ? activities.map((a) => `- ${a.type}: ${a.title}${a.outcome ? ` [${a.outcome}]` : ""} (${a.createdAt.toISOString().slice(0, 10)})`).join("\n")
    : "None"
  const visitsBlock = visits.length > 0
    ? visits.map((v) => `- ${v.status} on ${v.scheduledAt.toISOString().slice(0, 10)} (${v.meetingMode})`).join("\n")
    : "None"
  const matchesBlock = matches.length > 0
    ? matches.map((m) => `- propertyId=${m.propertyId} score=${m.score}`).join("\n")
    : "None"

  const userPrompt = `Lead profile:
- Name: ${lead.name || "n/a"}
- Phone: ${lead.phone || "n/a"}
- Email: ${lead.email || "n/a"}
- Budget: ${lead.budget || "n/a"}
- Preferred location: ${lead.preferredLocation || "n/a"}
- Property type: ${lead.propertyType || "n/a"}
- BHK: ${lead.bHKPreference || "n/a"}
- Furnishing: ${lead.furnishingPreference || "n/a"}
- Timeline: ${lead.timeline || "n/a"}
- Loan required: ${lead.loanRequired ? "yes" : "no"}
- Pipeline status: ${lead.status}
- Priority: ${lead.priority}
- Qualification score (0-100): ${leadScore.totalScore}
- Last contacted: ${lead.lastContactedAt?.toISOString() || "never"}
- Notes: ${lead.notes || "n/a"}

Recent activities (last 10):
${activitiesBlock}

Property interests:
${interestsBlock}

Site visits (last 5):
${visitsBlock}

AI property matches (top 5):
${matchesBlock}

Return only the JSON object.`

  const zai = await getZai()
  let parsed: any = null
  try {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      model: "glm-4.6",
      thinking: { type: "disabled" },
    } as any)
    const content = completion.choices?.[0]?.message?.content || ""
    parsed = extractJsonObject(content)
  } catch (err: any) {
    console.error("[real-estate-ai] next-best-action LLM call failed:", err?.message)
  }

  // Validate action against vocabulary; fallback to call_followup
  let action: string = parsed?.action
  if (!NEXT_BEST_ACTIONS.includes(action as any)) {
    action = lead.status === "closed_won" || lead.status === "closed_lost" ? "none" : "call_followup"
  }
  const score = typeof parsed?.score === "number"
    ? Math.min(100, Math.max(0, Math.round(parsed.score)))
    : 50
  const reasoning = typeof parsed?.reasoning === "string"
    ? parsed.reasoning
    : "LLM recommendation unavailable — defaulted to a safe follow-up."
  const contextData = parsed?.contextData && typeof parsed.contextData === "object"
    ? parsed.contextData
    : {}

  // Expire previous pending actions for this lead
  await db.crmAiNextBestAction.updateMany({
    where: { tenantId, leadId, status: "pending" },
    data: { status: "expired" },
  })

  await db.crmAiNextBestAction.create({
    data: {
      tenantId,
      leadId,
      action,
      score,
      reasoning,
      contextData: JSON.stringify(contextData),
      status: "pending",
    },
  })

  return { leadId, action, score, reasoning, contextData }
}

// ─── 4. AI Follow-up Draft ──────────────────────────────────────────────────
/**
 * Draft a personalised follow-up message for a lead on a given channel.
 *   whatsapp — short, friendly, ≤2 sentences
 *   email    — formal, with subject line, ≤3 short paragraphs
 *   sms      — terse, ≤160 chars, no emojis
 *
 * @returns FollowupDraft (channel, draft, suggestedSendTime ISO, tone, subject?)
 */
export async function draftFollowupMessage(
  tenantId: string,
  leadId: string,
  channel: "whatsapp" | "email" | "sms"
): Promise<FollowupDraft> {
  const lead = await db.crmLead.findFirst({ where: { id: leadId, tenantId } })
  if (!lead) {
    return {
      channel,
      draft: "",
      suggestedSendTime: new Date().toISOString(),
      tone: "neutral",
    }
  }

  const lastActivity = await db.crmActivity.findFirst({
    where: { tenantId, leadId },
    orderBy: { createdAt: "desc" },
    select: { type: true, title: true, createdAt: true, outcome: true },
  })

  const topMatches = await db.crmAiPropertyMatch.findMany({
    where: { tenantId, leadId },
    orderBy: { score: "desc" },
    take: 3,
    select: { propertyId: true, score: true, reasoning: true },
  })

  const leadScore = scoreLead({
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

  const channelTone: Record<string, string> = {
    whatsapp: "short, friendly, conversational — like a sales agent on WhatsApp. 1-2 sentences max. Use the lead's first name. Light emoji OK (max 1).",
    email: "formal, professional. Include a Subject line. 2-3 short paragraphs. Use the lead's full name. Sign off as the sales team.",
    sms: "terse, ≤160 characters, no emojis, no subject. Plain text only. Get straight to the point.",
  }

  const systemPrompt = `You are drafting a follow-up message for an Indian real-estate sales agent. The lead has the profile below. Tone: ${channelTone[channel] || channelTone.whatsapp}

Return STRICT JSON only — no prose. Schema:
{
  "draft": "<the message body>",
  "subject": "<email subject — only for email channel, else null>",
  "suggestedSendTime": "<ISO 8601 — pick the next 9 AM-8 PM IST slot if last activity was >2 days ago, else 'tomorrow 10:00 AM IST'>",
  "tone": "<one word describing the tone you used, e.g. 'warm' | 'professional' | 'concise'>"
}

Rules:
- Reference their requirements (budget, location, BHK) when known.
- Reference the last activity if any (but don't repeat its wording).
- If top AI matches exist, mention ONE property generically ("we found a 2BHK in your budget in Andheri").
- Never invent specific prices or addresses.
- For WhatsApp and SMS, draft must NOT exceed channel limits.
- Default language: English with light Hinglish where appropriate (mirror what the lead used in notes).`

  const lastActivityBlock = lastActivity
    ? `- ${lastActivity.type}: ${lastActivity.title}${lastActivity.outcome ? ` [outcome: ${lastActivity.outcome}]` : ""} on ${lastActivity.createdAt.toISOString().slice(0, 10)}`
    : "None — no prior activity."
  const matchesBlock = topMatches.length > 0
    ? topMatches.map((m) => `- score=${m.score}`).join("\n")
    : "None"

  const userPrompt = `Lead:
- Name: ${lead.name || "there"}
- Phone: ${lead.phone || "n/a"}
- Email: ${lead.email || "n/a"}
- Budget: ${lead.budget || "n/a"}
- Preferred location: ${lead.preferredLocation || "n/a"}
- Property type: ${lead.propertyType || "n/a"}
- BHK: ${lead.bHKPreference || "n/a"}
- Furnishing: ${lead.furnishingPreference || "n/a"}
- Timeline: ${lead.timeline || "n/a"}
- Pipeline status: ${lead.status}
- Qualification score: ${leadScore.totalScore}/100 (priority: ${leadScore.priority})
- Notes: ${lead.notes || "n/a"}

Last activity:
${lastActivityBlock}

Top AI property matches:
${matchesBlock}

Channel: ${channel}

Return only the JSON object.`

  const zai = await getZai()
  let parsed: any = null
  try {
    const completion = await zai.chat.completions.create({
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      model: "glm-4.6",
      thinking: { type: "disabled" },
    } as any)
    const content = completion.choices?.[0]?.message?.content || ""
    parsed = extractJsonObject(content)
  } catch (err: any) {
    console.error("[real-estate-ai] followup-draft LLM call failed:", err?.message)
  }

  const draft = typeof parsed?.draft === "string" && parsed.draft.trim()
    ? parsed.draft.trim()
    : `Hi ${lead.name || "there"}, this is a quick follow-up from our real-estate team. Are you still looking for a ${lead.bHKPreference || "property"} in ${lead.preferredLocation || "your preferred area"}? We have new listings that match your budget.`
  const subject = channel === "email" && typeof parsed?.subject === "string"
    ? parsed.subject
    : undefined
  const suggestedSendTime = typeof parsed?.suggestedSendTime === "string"
    ? parsed.suggestedSendTime
    : new Date(Date.now() + 24 * 3600 * 1000).toISOString()
  const tone = typeof parsed?.tone === "string"
    ? parsed.tone
    : (channel === "email" ? "professional" : channel === "sms" ? "concise" : "warm")

  return {
    channel,
    draft,
    subject,
    suggestedSendTime,
    tone,
  }
}

// ─── Persistence read helpers (used by API GET routes) ─────────────────────
export async function listPropertyMatches(
  tenantId: string,
  leadId?: string
): Promise<Array<{ id: string; leadId: string; propertyId: string; score: number; reasoning: any; createdAt: Date }>> {
  const rows = await db.crmAiPropertyMatch.findMany({
    where: { tenantId, ...(leadId ? { leadId } : {}) },
    orderBy: { score: "desc" },
    take: 200,
  })
  return rows.map((r) => ({
    id: r.id,
    leadId: r.leadId,
    propertyId: r.propertyId,
    score: r.score,
    reasoning: safeJsonParse(r.reasoning, {}),
    createdAt: r.createdAt,
  }))
}

export async function listValuations(
  tenantId: string,
  propertyId?: string
): Promise<Array<{ id: string; propertyId: string; suggestedPrice: number; confidence: number; factors: any; reasoning: string | null; generatedAt: Date }>> {
  const rows = await db.crmAiValuation.findMany({
    where: { tenantId, ...(propertyId ? { propertyId } : {}) },
    orderBy: { generatedAt: "desc" },
    take: 100,
  })
  return rows.map((r) => ({
    id: r.id,
    propertyId: r.propertyId,
    suggestedPrice: r.suggestedPrice,
    confidence: r.confidence,
    factors: safeJsonParse(r.factors, {}),
    reasoning: r.reasoning,
    generatedAt: r.generatedAt,
  }))
}

export async function listNextBestActions(
  tenantId: string,
  leadId?: string
): Promise<Array<{ id: string; leadId: string; action: string; score: number; reasoning: string | null; contextData: any; status: string; createdAt: Date }>> {
  const rows = await db.crmAiNextBestAction.findMany({
    where: { tenantId, ...(leadId ? { leadId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 100,
  })
  return rows.map((r) => ({
    id: r.id,
    leadId: r.leadId,
    action: r.action,
    score: r.score,
    reasoning: r.reasoning,
    contextData: safeJsonParse(r.contextData, {}),
    status: r.status,
    createdAt: r.createdAt,
  }))
}
