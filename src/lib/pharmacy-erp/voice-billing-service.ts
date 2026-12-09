// voice-billing-service.ts — voice-assisted billing for low-literacy counter staff.
//
// P3 Pharmacy ERP Phase 3.
//
// Indian pharmacy counter staff often prefer to speak the sale aloud rather
// than type each drug name + quantity. This service uses the Z.AI ASR
// (speech-to-text) to transcribe a short voice command, parse it into a
// structured sale intent, look up matching drugs, and create a DRAFT sale
// (status="draft" — the staff confirms + the pharmacist approves before
// billing-service.createPharmacySale actually finalizes it).
//
// Supported commands (Hindi + English):
//   "sell 2 strips of paracetamol 500"          → 2 strips of paracetamol 500
//   "crocin 500 ki 2 strip bech do"               → 2 strips of Crocin 500
//   "1 strip augmentin 625"                       → 1 strip Augmentin 625
//   "sell 3 bottles of cough syrup"               → 3 bottles of cough syrup
//   "metformin 500 ki 30 tablet"                  → 30 tablets of Metformin 500
//
// The parser is keyword-based (no LLM roundtrip needed). ASR returns the
// transcribed text; we extract the quantity (digits), unit (strips/tablets/
// bottles/box), and the drug name (everything else, lowercased).

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

// ─── Supported commands ───────────────────────────────────────────────────────

export interface VoiceCommandSpec {
  command: string
  description: string
  example: string
  exampleHindi: string
}

export function supportedCommands(): VoiceCommandSpec[] {
  return [
    {
      command: "sell <qty> <unit> of <drug>",
      description: "Sell N units of a drug. Unit can be strips, tablets, bottles, or box.",
      example: "sell 2 strips of paracetamol 500",
      exampleHindi: "2 strip paracetamol 500 bech do",
    },
    {
      command: "<drug> ki <qty> <unit>",
      description: "Hindi form — 'drug ki quantity unit' (e.g. 'Crocin 500 ki 2 strip').",
      example: "crocin 500 ki 2 strip",
      exampleHindi: "crocin 500 ki 2 strip",
    },
    {
      command: "<qty> <unit> <drug>",
      description: "Quantity first, unit second, drug last (e.g. '3 bottles of cough syrup').",
      example: "3 bottles of cough syrup",
      exampleHindi: "3 bottle cough syrup",
    },
    {
      command: "<qty> <drug>",
      description: "Just quantity + drug (unit defaults to 'strip' for tablets).",
      example: "30 metformin 500",
      exampleHindi: "30 metformin 500",
    },
  ]
}

// ─── Voice command parser ──────────────────────────────────────────────────────

export interface ParsedVoiceCommand {
  quantity: number
  unit: string // strips | tablets | bottles | box
  drugQuery: string // the drug-name search query (lowercased)
  rawText: string
}

// Unit aliases (English + Hindi transliteration) → canonical unit.
const UNIT_ALIASES: Record<string, string> = {
  strip: "strips",
  strips: "strips",
  stripo: "strips",
  stripp: "strips",
  tablet: "tablets",
  tablets: "tablets",
  tab: "tablets",
  goli: "tablets",
  bottle: "bottles",
  bottles: "bottles",
  botl: "bottles",
  box: "box",
  packet: "box",
  pack: "box",
  packeto: "box",
}

/**
 * Parse a free-form voice transcription into a structured sale intent.
 *
 * Strategy:
 *   1. Lowercase + strip filler words (please, karo, bech, do, of, ki, etc.).
 *   2. Find the first integer (1-4 digits) → quantity.
 *   3. Find a unit token in UNIT_ALIASES → canonical unit.
 *   4. Everything else, joined + stripped, → drug query.
 *
 * If quantity is missing, default to 1. If unit is missing, default to
 * "strips" for tablets/capsules (the most common unit in Indian retail).
 */
export function parseVoiceCommand(text: string): ParsedVoiceCommand {
  const rawText = text.trim()
  if (!rawText) throw new Error("Empty voice transcription")

  // Filler words to strip (English + Hindi).
  const filler = new Set([
    "please", "karo", "bech", "do", "becho", "dena", "dena,", "of",
    "ki", "ka", "ke", "ek", "chahiye", "lena", "len", "want", "need",
    "give", "sales", "sale", "sell",
  ])

  // Tokenize on whitespace + commas.
  const tokens = rawText
    .toLowerCase()
    .replace(/[,.\-!]/g, " ")
    .split(/\s+/)
    .filter(Boolean)

  // Find the quantity. We prefer the integer that's IMMEDIATELY followed by
  // a unit token ("2 strip", "500 mg"). This handles "crocin 500 ki 2 strip"
  // where 500 is the drug strength (NOT followed by a unit) and 2 is the
  // quantity (followed by "strip").
  let quantity = 1
  let qtyIdx = -1
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!/^\d{1,4}$/.test(t)) continue
    // Check if the NEXT token is a unit.
    const next = tokens[i + 1]
    if (next && UNIT_ALIASES[next]) {
      quantity = parseInt(t, 10)
      qtyIdx = i
      break
    }
  }
  // Fallback: no integer+unit pair → use the first integer.
  if (qtyIdx === -1) {
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i]
      if (/^\d{1,4}$/.test(t)) {
        quantity = parseInt(t, 10)
        qtyIdx = i
        break
      }
    }
  }

  // Find the unit (in UNIT_ALIASES, after the quantity).
  let unit = "strips"
  let unitIdx = -1
  for (let i = (qtyIdx >= 0 ? qtyIdx : 0); i < tokens.length; i++) {
    const t = tokens[i]
    if (UNIT_ALIASES[t]) {
      unit = UNIT_ALIASES[t]
      unitIdx = i
      break
    }
  }
  // If we found a qty+unit pair, the unit is the token right after qty.
  if (qtyIdx >= 0 && UNIT_ALIASES[tokens[qtyIdx + 1]]) {
    unit = UNIT_ALIASES[tokens[qtyIdx + 1]]
    unitIdx = qtyIdx + 1
  }

  // Remaining tokens (after removing quantity + unit + filler) → drug query.
  const remaining = tokens.filter(
    (t, idx) => idx !== qtyIdx && idx !== unitIdx && !filler.has(t),
  )

  // Heuristic: if the drug query is just a single token AND that token was
  // actually the quantity (e.g. "30 metformin" where "30" was parsed as qty),
  // keep the remaining as the drug name.
  if (remaining.length === 0) {
    throw new Error("Could not extract a drug name from the voice command")
  }

  const drugQuery = remaining.join(" ").trim()
  if (!drugQuery) throw new Error("Could not extract a drug name from the voice command")

  return { quantity, unit, drugQuery, rawText }
}

// ─── Drug lookup ──────────────────────────────────────────────────────────────

/**
 * Look up a drug in the tenant's catalog by a fuzzy name match.
 * We use Prisma's `contains` for the drug name + generic name (case-
 * insensitive via SQLite's default behavior on ASCII).
 *
 * Tries multiple match strategies in order:
 *   1. Exact name match (case-insensitive).
 *   2. Name contains the query.
 *   3. Generic name contains the query.
 *   4. The query contains a known salt/brand prefix (paracetamol, crocin, etc.).
 */
async function findDrugForVoiceQuery(tenantId: string, query: string) {
  // 1. Exact name match.
  let drug = await db.medDrug.findFirst({
    where: { tenantId, name: { contains: query } },
    select: {
      id: true, name: true, genericName: true, schedule: true, price: true,
      mrp: true, stockQuantity: true, form: true, isAvailable: true,
    },
  })
  if (drug) return drug

  // 2. Generic name contains.
  drug = await db.medDrug.findFirst({
    where: { tenantId, genericName: { contains: query } },
    select: {
      id: true, name: true, genericName: true, schedule: true, price: true,
      mrp: true, stockQuantity: true, form: true, isAvailable: true,
    },
  })
  if (drug) return drug

  // 3. Try just the first word of the query (e.g. "Crocin" from "crocin 500").
  const firstWord = query.split(/\s+/)[0]
  if (firstWord && firstWord.length >= 3) {
    drug = await db.medDrug.findFirst({
      where: { tenantId, name: { contains: firstWord } },
      select: {
        id: true, name: true, genericName: true, schedule: true, price: true,
        mrp: true, stockQuantity: true, form: true, isAvailable: true,
      },
    })
    if (drug) return drug
  }

  return null
}

// ─── Voice command processing ──────────────────────────────────────────────────

export interface VoiceSaleDraft {
  draftId: string // a UUID we generate for the draft
  status: "draft" // always draft until the staff confirms
  transcription: string
  parsed: ParsedVoiceCommand
  matchedDrug: {
    id: string
    name: string
    genericName: string | null
    schedule: string
    pricePerUnit: number
    stockAvailable: number
    requiresPrescription: boolean
  } | null
  estimatedTotal: number
  warnings: string[]
}

/**
 * Process a voice command from the counter staff.
 *
 * 1. ASR transcribes the audio (Z.AI SDK) → text.
 * 2. parseVoiceCommand() → structured { quantity, unit, drugQuery }.
 * 3. findDrugForVoiceQuery() → matching MedDrug.
 * 4. Returns a DRAFT sale intent (NOT a created invoice — the staff must
 *    confirm + the pharmacist must approve before the sale is finalized).
 *
 * @param tenantId  the tenant
 * @param audioBase64  base64-encoded audio (WAV or MP3)
 * @param knownTranscription?  if provided, skip the ASR step (for testing).
 */
export async function processVoiceCommand(
  tenantId: string,
  audioBase64: string,
  knownTranscription?: string,
): Promise<VoiceSaleDraft> {
  const warnings: string[] = []

  // Step 1: ASR transcription (or use the known transcription for testing).
  let transcription = knownTranscription
  if (!transcription) {
    try {
      const zai = await ZAI.create()
      const response = await zai.audio.asr.create({ file_base64: audioBase64 })
      transcription = response.text
    } catch (err: any) {
      throw new Error(`ASR transcription failed: ${err?.message || err}`)
    }
  }

  if (!transcription || !transcription.trim()) {
    throw new Error("ASR returned an empty transcription")
  }

  // Step 2: parse the transcription.
  const parsed = parseVoiceCommand(transcription)

  // Step 3: drug lookup.
  const drug = await findDrugForVoiceQuery(tenantId, parsed.drugQuery)

  let matchedDrug: VoiceSaleDraft["matchedDrug"] = null
  let estimatedTotal = 0
  if (drug) {
    // Verify stock availability.
    if (drug.stockQuantity < parsed.quantity) {
      warnings.push(`Insufficient stock: requested ${parsed.quantity} ${parsed.unit}, only ${drug.stockQuantity} available.`)
    }
    // Schedule warning.
    if (drug.schedule === "H" || drug.schedule === "H1" || drug.schedule === "X") {
      warnings.push(`Schedule ${drug.schedule} drug — prescription + pharmacist approval required.`)
    }
    // Compute estimated total (price is per unit).
    estimatedTotal = drug.price * parsed.quantity
    matchedDrug = {
      id: drug.id,
      name: drug.name,
      genericName: drug.genericName,
      schedule: drug.schedule,
      pricePerUnit: drug.price,
      stockAvailable: drug.stockQuantity,
      requiresPrescription: drug.schedule !== "OTC",
    }
  } else {
    warnings.push(`No drug found matching "${parsed.drugQuery}". Please enter the sale manually.`)
  }

  return {
    draftId: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    status: "draft",
    transcription,
    parsed,
    matchedDrug,
    estimatedTotal,
    warnings,
  }
}
