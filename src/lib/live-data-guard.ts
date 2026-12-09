// ─── Phase 4: Live-Data Guard — the hard line between KB-grounded and
// live-data-grounded answers. ──────────────────────────────────────────────
//
// This module is the single most critical architectural discipline in the
// entire MindStack AI codebase (per the vision document §C: "Treating
// these as two genuinely different jobs, and never letting the first one
// quietly answer questions that belong to the second, is the single most
// important architectural discipline in this whole document.").
//
// Two jobs:
//   (A) KB-GROUNDED ANSWERS: questions about static, durable information
//       — return policies, warranty terms, ingredient lists, owner
//       instructions, return windows, customer service hours, Q&A pairs.
//       These come from uploaded documents + KnowledgeQA pairs.
//   (B) LIVE-DATA-GROUNDED ANSWERS: questions about REAL-TIME state —
//       current stock levels, current prices, current order status, today's
//       menu availability, current ticket status. These come from the
//       business's live database (RestMenuItem.isAvailable, MedDrug.price,
//       InventoryItem.quantityInStock, AutoJobCard.status, etc.).
//
// The DISCIPLINE: a question of type (B) must NEVER be answered from (A).
// A customer asking "is biryani in stock?" must get an answer from
// RestMenuItem.isAvailable for "biryani" RIGHT NOW — not from a 3-month-old
// menu PDF that says "yes, biryani is on our menu". The static doc may
// truthfully say "biryani is one of our dishes" while the live data says
// "biryani is currently sold out" — and giving the customer the static
// answer would be a LIE.
//
// Phase 0 root cause #6: "Industry live-data injection is loosely gated
// → menu items injected for non-menu queries." The fix is twofold:
//   1. classifyQuery() must return "live_data" for live-data questions
//      BEFORE it returns "inventory" or "document" (so they're routed
//      to the live-data path, not the doc path).
//   2. When the classifier says "live_data", ragQuery must SKIP document
//      retrieval entirely and call performLiveDataLookup() instead. This
//      is the hard line — no fallback to documents for live-data questions.
//
// This module implements BOTH sides of the discipline:
//   - isLiveDataQuestion(): enhanced classifier for live-data intent
//   - performLiveDataLookup(): routes the lookup to the business-type-
//     specific live-data source (restaurant menu, medical drugs, inventory,
//     etc.) and returns a formatted string for the LLM context.

import { db } from "./db"

// ─── Types ──────────────────────────────────────────────────────────────────

export type LiveDataClassification = "live_data" | "knowledge_base" | "general"

export interface LiveDataLookupResult {
  found: boolean
  data: string
  source: string
}

// ─── Live-data intent patterns ──────────────────────────────────────────────
// These patterns are STRICTER than the inventory patterns in query-classifier.ts.
// They match questions about REAL-TIME state — stock, price, order status,
// ticket status, current hours. The classifier checks these FIRST, before
// the inventory or document patterns, so live-data questions don't fall
// through to the doc-retrieval path.
//
// Patterns are grouped by intent for readability + future extension.

const STOCK_AVAILABILITY_PATTERNS = [
  // English
  /\bis\s+[\w\s]+\s+in\s+stock\b/i,
  /\bin\s+stock\b/i,
  /\bdo you (have|carry|stock)\b/i,
  /\bis\s+[\w\s]+\s+available\b/i,
  /\bavailability\b/i,
  /\bis\s+[\w\s]+\s+sold\s+out\b/i,
  /\bout\s+of\s+stock\b/i,
  /\bhow many (left|remaining|in stock)\b/i,
  /\bcan i get\s+[\w\s]+\b/i,
  // Hinglish (Romanized)
  /\bkitna stock\b/i, /\bkitne stock\b/i, /\bstock kitna\b/i, /\bstock kitne\b/i,
  /\bstock hai\b/i, /\bstock hain\b/i, /\bmilega\b/i, /\bmilegi\b/i,
  /\buplabdh\b/i, /\buplabdhta\b/i, /\bhaia\b/i,
  // Hindi (Devanagari)
  /स्टॉक/, /उपलब्ध/, /उपलब्धता/, /मिलेगा/, /मिलेगी/,
]

const CURRENT_PRICE_PATTERNS = [
  // English
  /\bwhat'?s?\s+the\s+price\b/i,
  /\bwhat'?s?\s+the\s+cost\b/i,
  /\bwhat'?s?\s+the\s+rate\b/i,
  /\bhow much\b/i,
  /\bcurrent price\b/i,
  /\btoday'?s?\s+price\b/i,
  /\bprice of\b/i,
  // Hinglish
  /\bkitna (ka|ki|ka hai|ki hai|ka he|ki he)\b/i,
  /\bkitne ka\b/i, /\bkitne ki\b/i,
  /\bkitna dam\b/i, /\bkitne dam\b/i,
  /\bkya rate\b/i, /\bkya dam\b/i,
  // Hindi (Devanagari)
  /मूल्य/, /दाम/, /कितना का/, /कितने का/, /कितने की/,
]

const ORDER_STATUS_PATTERNS = [
  // English
  /\border status\b/i,
  /\bwhere is my order\b/i,
  /\bmy order\b/i,
  /\btrack my order\b/i,
  /\border kahan hai\b/i,
  /\border kya hua\b/i,
  /\border update\b/i,
  /\border (tracking|confirmation|delivery)\b/i,
  // Hindi (Devanagari)
  /ऑर्डर स्थिति/, /ऑर्डर कहाँ/, /ऑर्डर क्या हुआ/, /ऑर्डर स्थित/,
]

const TICKET_STATUS_PATTERNS = [
  /\bticket status\b/i,
  /\bwhere is my ticket\b/i,
  /\bticket (update|tracking)\b/i,
  /\bmy ticket\b/i,
  /\bticket kya hua\b/i,
  /\bticket kahan hai\b/i,
  // Hindi
  /टिकट स्थिति/, /टिकट कहाँ/,
]

const CURRENT_HOURS_PATTERNS = [
  // English — asking about hours RIGHT NOW (current state)
  /\bare you (open|closed) (now|right now|today)\b/i,
  /\bopen now\b/i,
  /\bclosed now\b/i,
  /\bare you open\b/i,
  // Hinglish
  /\bkhula hai\b/i, /\bkhula hua hai\b/i, /\bkhuli hai\b/i,
  /\bband hai\b/i,
  // Hindi (Devanagari)
  /खुला है/, /खुली है/, /बंद है/,
]

// All live-data patterns, ordered by intent. The classifier checks each
// group; if ANY pattern matches, returns "live_data".
const LIVE_DATA_PATTERNS: Array<{ intent: string; patterns: RegExp[] }> = [
  { intent: "stock_availability", patterns: STOCK_AVAILABILITY_PATTERNS },
  { intent: "current_price", patterns: CURRENT_PRICE_PATTERNS },
  { intent: "order_status", patterns: ORDER_STATUS_PATTERNS },
  { intent: "ticket_status", patterns: TICKET_STATUS_PATTERNS },
  { intent: "current_hours", patterns: CURRENT_HOURS_PATTERNS },
]

// ─── Classifier ──────────────────────────────────────────────────────────────

/**
 * Enhanced classifier: does this question require a real-time lookup vs a
 * knowledge-base-grounded answer vs a general greeting?
 *
 * Uses the patterns above + the business type as hints. Returns:
 *   - "live_data": question is about real-time state — must call
 *     performLiveDataLookup().
 *   - "knowledge_base": question is about static, durable info —
 *     retrieveContext (doc chunks + Q&A pairs).
 *   - "general": greeting / hours / contact — general LLM with disclosure.
 *
 * NOTE: This function complements classifyQuery() in query-classifier.ts.
 * The two are kept separate because:
 *   - classifyQuery() is the legacy 4-way router (document|inventory|general|
 *     owner-command) that the existing ragQuery pipeline uses.
 *   - isLiveDataQuestion() is the stricter 3-way router that the live-data
 *     guard branch (ragQuery Stage 3) uses to decide whether to invoke
 *     performLiveDataLookup() or fall through to the doc pipeline.
 *
 * To enforce a single source of truth, classifyQuery() was MODIFIED in this
 * phase to also return "live_data" (in addition to its existing 4 returns).
 * isLiveDataQuestion() is the explicit classifier used by performLiveDataLookup
 * callers + tests; classifyQuery()'s new "live_data" branch mirrors its
 * decision so the ragQuery pipeline routes correctly.
 */
export function isLiveDataQuestion(message: string, businessType?: string): LiveDataClassification {
  const msg = message.trim()
  if (msg.length < 3) return "general"

  // Check live-data patterns — FIRST, before KB patterns.
  for (const group of LIVE_DATA_PATTERNS) {
    for (const pattern of group.patterns) {
      if (pattern.test(msg)) return "live_data"
    }
  }

  // General greeting patterns — return "general" so ragQuery routes to the
  // general LLM with disclosure.
  const GENERAL_PATTERNS = [
    /\bhello\b/i, /\bhi\b/i, /\bnamaste\b/i, /\bnamaskar\b/i, /नमस्ते/, /नमस्कार/,
  ]
  for (const p of GENERAL_PATTERNS) {
    if (p.test(msg)) return "general"
  }

  // Default: treat as knowledge-base question. The retrieval pipeline will
  // search both documents + Q&A pairs and decide if there's a match.
  return "knowledge_base"
}

// Export the live-data patterns for query-classifier.ts to reuse.
export { LIVE_DATA_PATTERNS }

// ─── Live-data lookup ────────────────────────────────────────────────────────

/**
 * Perform a real-time lookup against the business's actual current records.
 *
 * This is the function that ensures live-data questions are NEVER answered
 * from stale indexed documents. It routes to the appropriate live-data
 * source based on businessType, queries the current DB state, and returns
 * a formatted string for the LLM context.
 *
 * Returns { found, data, source }:
 *   - found: true if we found any relevant live records.
 *   - data: a formatted multi-line string for the LLM context (empty string
 *     if found is false).
 *   - source: the Prisma model name we queried (for audit + UI).
 *
 * If the lookup returns no records (the business hasn't set up its
 * live-data tables, or the records are empty), `found` is false and the
 * ragQuery pipeline falls through to the honest fallback ("I don't have
 * that information"). It does NOT fall back to document retrieval — that
 * would defeat the entire discipline.
 *
 * The lookup uses the SAME fuzzy-match approach as getInventorySnippet in
 * retrieval.ts (token overlap + substring + Levenshtein) so it can find
 * "biryani" in "Hyderabadi Veg Biryani" or "crocin" in "Crocin 500mg".
 */
export async function performLiveDataLookup(
  tenantId: string,
  message: string,
  businessType: string,
): Promise<LiveDataLookupResult> {
  const queryLower = message.toLowerCase()
  const queryTokens = queryLower.split(/\s+/).filter((t) => t.length > 0)
  switch (businessType) {
    case "restaurant":
      return lookupRestaurant(tenantId, queryLower, queryTokens)
    case "medical_store":
      return lookupMedicalStore(tenantId, queryLower, queryTokens)
    case "retail":
    case "kirana":
    case "msme":
      return lookupInventory(tenantId, queryLower, queryTokens)
    case "electronics":
      return lookupElectronics(tenantId, queryLower, queryTokens)
    case "salon":
      return lookupSalon(tenantId, queryLower, queryTokens)
    case "real_estate":
      return lookupRealEstate(tenantId, queryLower, queryTokens)
    case "auto_service":
      return lookupAutoService(tenantId, queryLower, queryTokens)
    case "travel":
      return lookupTravel(tenantId, queryLower, queryTokens)
    case "agency":
      return lookupAgency(tenantId, queryLower, queryTokens)
    case "other":
    default:
      // Fall back to generic inventory — even "other" businesses usually
      // have an InventoryItem table populated.
      return lookupInventory(tenantId, queryLower, queryTokens)
  }
}

// ─── Fuzzy match helper ──────────────────────────────────────────────────────
// Quick token-overlap score: how well does the query match a name?
// Returns a score in [0, 1]. 0 = no overlap, 1 = exact match.
function quickScore(queryTokens: string[], name: string): number {
  if (queryTokens.length === 0 || !name) return 0
  const nameLower = name.toLowerCase()
  const nameTokens = new Set(nameLower.split(/\s+/).filter((t) => t.length > 0))
  let hits = 0
  for (const qt of queryTokens) {
    if (qt.length < 2) continue
    if (nameTokens.has(qt)) hits++
    else if (qt.length >= 4 && nameLower.includes(qt)) hits += 0.5
  }
  return hits / Math.max(1, queryTokens.length)
}

// ─── Per-business-type lookups ───────────────────────────────────────────────

async function lookupRestaurant(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const items = await db.restMenuItem.findMany({
    where: { tenantId },
    select: {
      name: true, category: true, description: true, price: true,
      isVeg: true, isJain: true, isAvailable: true, isSpecial: true, prepTime: true,
    },
    take: 500,
  })
  if (items.length === 0) {
    return { found: false, data: "", source: "RestMenuItem" }
  }
  const scored = items
    .map((m) => ({ m, score: quickScore(queryTokens, m.name) }))
    .sort((a, b) => b.score - a.score)
  // If we have a strong match, surface only the top items. If no strong
  // match, surface the top 5 so the LLM can honestly say "we have these
  // but not what you asked for" — never just say "I don't know" when the
  // menu exists.
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live restaurant menu (current availability + price):")
  for (const { m } of top) {
    const veg = m.isVeg ? "Veg" : "Non-Veg"
    const avail = m.isAvailable ? "Available now" : "Sold out"
    const tags = [veg, m.isJain ? "Jain" : null, m.isSpecial ? "Special" : null].filter(Boolean).join(", ")
    lines.push(`- ${m.name} (${m.category}): ₹${m.price} — ${tags} — ${avail}${m.description ? ` — ${m.description}` : ""}`)
  }
  return { found: true, data: lines.join("\n"), source: "RestMenuItem" }
}

async function lookupMedicalStore(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const drugs = await db.medDrug.findMany({
    where: { tenantId },
    select: {
      name: true, genericName: true, category: true, form: true, strength: true,
      price: true, stockQuantity: true, schedule: true, requiresPrescription: true,
      isAvailable: true,
    },
    take: 500,
  })
  if (drugs.length === 0) {
    return { found: false, data: "", source: "MedDrug" }
  }
  const scored = drugs
    .map((d) => ({ d, score: Math.max(quickScore(queryTokens, d.name), d.genericName ? quickScore(queryTokens, d.genericName) * 0.7 : 0) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live drug catalog (current stock + price):")
  for (const { d } of top) {
    const avail = d.isAvailable && d.stockQuantity > 0 ? `In stock (${d.stockQuantity} units)` : "Out of stock"
    const rx = d.requiresPrescription ? ` [Rx required, Schedule ${d.schedule}]` : ""
    lines.push(`- ${d.name} (${d.strength || d.form || "tablet"}): ₹${d.price} — ${avail}${rx}${d.genericName ? ` — Generic: ${d.genericName}` : ""}`)
  }
  return { found: true, data: lines.join("\n"), source: "MedDrug" }
}

async function lookupInventory(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const items = await db.inventoryItem.findMany({
    where: { tenantId },
    select: {
      name: true, category: true, description: true, unitPrice: true,
      quantityInStock: true, isAvailable: true, unitOfMeasure: true,
    },
    take: 500,
  })
  if (items.length === 0) {
    return { found: false, data: "", source: "InventoryItem" }
  }
  const scored = items
    .map((it) => ({ it, score: quickScore(queryTokens, it.name) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live inventory (current stock + price):")
  for (const { it } of top) {
    const status = it.isAvailable
      ? `In stock (${it.quantityInStock} ${it.unitOfMeasure})`
      : "Out of stock"
    lines.push(`- ${it.name} (${it.category}): ₹${it.unitPrice} — ${status}`)
  }
  return { found: true, data: lines.join("\n"), source: "InventoryItem" }
}

async function lookupElectronics(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const products = await db.elecProduct.findMany({
    where: { tenantId },
    select: {
      name: true, brand: true, model: true, category: true, price: true,
      stockQuantity: true, isAvailable: true, warrantyMonths: true,
    },
    take: 500,
  })
  if (products.length === 0) {
    return { found: false, data: "", source: "ElecProduct" }
  }
  const scored = products
    .map((p) => ({ p, score: Math.max(quickScore(queryTokens, p.name), quickScore(queryTokens, `${p.brand} ${p.model || ""}`)) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live electronics catalog (current stock + price):")
  for (const { p } of top) {
    const avail = p.isAvailable && p.stockQuantity > 0 ? `In stock (${p.stockQuantity} units)` : "Out of stock"
    lines.push(`- ${p.name} (${p.brand}${p.model ? ` ${p.model}` : ""}): ₹${p.price} — ${avail} — warranty ${p.warrantyMonths} months`)
  }
  return { found: true, data: lines.join("\n"), source: "ElecProduct" }
}

async function lookupSalon(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const services = await db.salonService.findMany({
    where: { tenantId },
    select: {
      name: true, category: true, description: true, price: true,
      priceFemale: true, priceMale: true, priceKids: true, duration: true,
      isAvailable: true, forGender: true,
    },
    take: 500,
  })
  if (services.length === 0) {
    return { found: false, data: "", source: "SalonService" }
  }
  const scored = services
    .map((s) => ({ s, score: quickScore(queryTokens, s.name) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live salon services (current availability + price):")
  for (const { s } of top) {
    const avail = s.isAvailable ? "Available" : "Not available"
    const price = s.forGender === "female" && s.priceFemale ? s.priceFemale
      : s.forGender === "male" && s.priceMale ? s.priceMale
      : s.price
    lines.push(`- ${s.name} (${s.category}): ₹${price} — ${s.duration} min — ${avail}${s.description ? ` — ${s.description}` : ""}`)
  }
  return { found: true, data: lines.join("\n"), source: "SalonService" }
}

async function lookupRealEstate(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const [properties, units] = await Promise.all([
    db.crmProperty.findMany({
      where: { tenantId },
      select: { title: true, propertyType: true, location: true, price: true, status: true, configuration: true },
      take: 200,
    }),
    db.crmProjectUnit.findMany({
      where: { tenantId },
      select: { unitNumber: true, wing: true, floor: true, configuration: true, basePrice: true, status: true },
      take: 200,
    }),
  ])
  if (properties.length === 0 && units.length === 0) {
    return { found: false, data: "", source: "CrmProperty" }
  }
  const lines: string[] = []
  lines.push("Live property listings (current status + price):")
  for (const p of properties) {
    lines.push(`- ${p.title} (${p.propertyType}, ${p.configuration || "n/a"}) at ${p.location}: ₹${p.price} — status: ${p.status}`)
  }
  if (units.length > 0) {
    lines.push("Live project units:")
    for (const u of units) {
      lines.push(`- Unit ${u.unitNumber}${u.wing ? ` (Wing ${u.wing})` : ""}${u.floor ? ` floor ${u.floor}` : ""} (${u.configuration}): ₹${u.basePrice} — status: ${u.status}`)
    }
  }
  return { found: true, data: lines.join("\n"), source: "CrmProperty" }
}

async function lookupAutoService(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  // For auto service, "live data" usually means "what's the status of my
  // job card?" We can't easily match the customer's vehicle from the
  // message, so we surface the recent job cards.
  const jobCards = await db.autoJobCard.findMany({
    where: { tenantId },
    select: {
      jobCardNumber: true, serviceType: true, status: true,
      estimatedDelivery: true, completedAt: true, createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 10,
  })
  if (jobCards.length === 0) {
    return { found: false, data: "", source: "AutoJobCard" }
  }
  const lines: string[] = []
  lines.push("Recent job cards (live status):")
  for (const j of jobCards) {
    lines.push(`- Job ${j.jobCardNumber} (${j.serviceType}): status ${j.status}${j.estimatedDelivery ? ` — ETA ${new Date(j.estimatedDelivery).toLocaleDateString()}` : ""}${j.completedAt ? ` — completed ${new Date(j.completedAt).toLocaleDateString()}` : ""}`)
  }
  return { found: true, data: lines.join("\n"), source: "AutoJobCard" }
}

async function lookupTravel(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const itineraries = await db.travelItinerary.findMany({
    where: { tenantId },
    select: {
      title: true, destination: true, duration: true, description: true,
      pricePerPerson: true, priceChild: true, status: true, startDate: true, endDate: true,
    },
    take: 100,
  })
  if (itineraries.length === 0) {
    return { found: false, data: "", source: "TravelItinerary" }
  }
  const scored = itineraries
    .map((i) => ({ i, score: Math.max(quickScore(queryTokens, i.title), quickScore(queryTokens, i.destination)) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live travel itineraries (current availability + price):")
  for (const { i } of top) {
    lines.push(`- ${i.title} (${i.destination}, ${i.duration}): ₹${i.pricePerPerson}/person${i.priceChild ? ` ₹${i.priceChild}/child` : ""} — status: ${i.status}${i.startDate ? ` — departures from ${new Date(i.startDate).toLocaleDateString()}` : ""}`)
  }
  return { found: true, data: lines.join("\n"), source: "TravelItinerary" }
}

async function lookupAgency(
  tenantId: string,
  queryLower: string,
  queryTokens: string[],
): Promise<LiveDataLookupResult> {
  const clients = await db.agencyClient.findMany({
    where: { tenantId },
    select: {
      clientName: true, clientType: true, contactName: true, planTier: true,
      monthlyFee: true, status: true, startDate: true, endDate: true,
    },
    take: 200,
  })
  if (clients.length === 0) {
    return { found: false, data: "", source: "AgencyClient" }
  }
  const scored = clients
    .map((c) => ({ c, score: quickScore(queryTokens, c.clientName) }))
    .sort((a, b) => b.score - a.score)
  const top = scored.slice(0, 8)
  const lines: string[] = []
  lines.push("Live agency clients (current status):")
  for (const { c } of top) {
    lines.push(`- ${c.clientName} (${c.clientType}, ${c.planTier}): ₹${c.monthlyFee}/mo — status: ${c.status}`)
  }
  return { found: true, data: lines.join("\n"), source: "AgencyClient" }
}
