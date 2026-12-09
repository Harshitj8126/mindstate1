// Query Classifier — determines whether a customer question should be answered
// from documents, inventory, live data, or general knowledge. This is the
// "traffic sorting" step that prevents inventory questions from going through
// document search (and vice versa), and (Phase 4) prevents live-data
// questions from being answered from stale indexed documents.
//
// Uses keyword + pattern matching (NOT LLM) for speed (< 5ms).
//
// ─── Phase 4 upgrade ──────────────────────────────────────────────────────────
//   OLD: returns "document" | "inventory" | "general" | "owner-command"
//   NEW: returns "document" | "inventory" | "general" | "owner-command"
//        | "live_data"
//
// Live-data questions (stock availability, current price, order status,
// ticket status, current hours) are checked FIRST — before inventory or
// document patterns. This prevents the Phase 0 root cause #6 (industry
// live-data loosely gated → menu items injected for non-menu queries):
//   - "is biryani in stock?" → live_data (NOT inventory, NOT document)
//   - "what's the price of crocin?" → live_data (NOT document)
//   - "where is my order?" → live_data
//   - "what is your return policy?" → document (still KB-grounded)
//
// See lib/live-data-guard.ts for the live-data lookup implementation and
// lib/ai.ts Stage 3 for the live_data branch that skips document retrieval.

import { LIVE_DATA_PATTERNS } from "./live-data-guard"

export type QuestionType = "document" | "inventory" | "general" | "owner-command" | "live_data"

// Alias for backward compat — ai.ts imports this name
export type QueryClassification = QuestionType

// Inventory question patterns — stock, price, availability
const INVENTORY_PATTERNS = [
  // English
  /\bstock\b/i, /\bavailable\b/i, /\bavailability\b/i, /\bprice\b/i, /\bcost\b/i,
  /\brate\b/i, /\bhow much\b/i, /\bhow many\b/i, /\bdo you have\b/i,
  /\bhave you\b/i, /\bin stock\b/i, /\bout of stock\b/i, /\bsold out\b/i,
  /\bquantity\b/i, /\bhow many left\b/i, /\bcan i get\b/i, /\bdo you sell\b/i,
  // Hinglish (Romanized)
  /\bkitna\b/i, /\bkitne\b/i, /\bkitni\b/i, /\bdam\b/i, /\bmol\b/i,
  /\blagat\b/i, /\bkimat\b/i, /\bqeemat\b/i, /\bmilega\b/i, /\bmilegi\b/i,
  /\bmilta\b/i, /\bmilti\b/i, /\buplabdh\b/i, /\bhaia\b/i, /\bhain\b/i,
  /\bkya hai\b/i, /\bkya hain\b/i, /\bkitne ka\b/i, /\bkitna ka\b/i,
  // Hindi (Devanagari)
  /कितना/, /कितने/, /कितनी/, /मूल्य/, /दाम/, /स्टॉक/, /उपलब्ध/, /कीमत/,
  /मोल/, /लागत/, /मिलेगा/, /मिलेगी/, /मिलता/, /मिलती/,
]

// Document question patterns — warranty, manual, policy, instructions
const DOCUMENT_PATTERNS = [
  // English
  /\bwarranty\b/i, /\bguarantee\b/i, /\bmanual\b/i, /\binstruction/i,
  /\bguide\b/i, /\bhow to\b/i, /\bhow do i\b/i, /\bhow can i\b/i,
  /\bpolicy\b/i, /\bterms\b/i, /\bconditions\b/i, /\breturn policy\b/i,
  /\bservice\b/i, /\brepair\b/i, /\binstallation\b/i, /\bsetup\b/i,
  /\bconfigure\b/i, /\bfeature/i, /\bspecification/i, /\bspecs\b/i,
  /\bwhat is\b/i, /\bwhat are\b/i, /\btell me about\b/i,
  /\bdifference\b/i, /\bcompare\b/i, /\bversus\b/i, /\bvs\b/i,
  // Business info patterns (about the business itself — owner, history, etc.)
  /\bwho is\b/i, /\bowner\b/i, /\bestablished\b/i, /\bfounded\b/i,
  /\bhistory\b/i, /\bvision\b/i, /\bmission\b/i, /\bstaff\b/i,
  /\babout\b/i, /\bwhen was\b/i, /\bwho owns\b/i, /\bwho runs\b/i,
  /\bstarted\b/i, /\bbegan\b/i, /\bbegin\b/i, /\blaunch\b/i,
  // Hinglish
  /\bwarrantee\b/i, /\bguarantee\b/i, /\bkaise\b/i, /\bkaisa\b/i,
  /\bkis tarah\b/i, /\bkidhar\b/i, /\bnorms\b/i, /\bniam\b/i,
  /\bswami\b/i, /\bmalik\b/i, /\bsamay\b/i, /\bshuru\b/i,
  // Hindi (Devanagari)
  /वारंटी/, /गारंटी/, /निर्देश/, /पॉलिसी/, /नियम/, /शर्त/, /कैसे/,
  /कैसे कर/, /सेवा/, /मरम्मत/, /स्थापना/,
  /स्वामी/, /मालिक/, /इतिहास/, /दृष्टि/, /उद्देश्य/,
]

// General question patterns — greetings, hours, location, contact
const GENERAL_PATTERNS = [
  /\bhello\b/i, /\bhi\b/i, /\bnamaste\b/i, /\bnamaskar\b/i, /नमस्ते/, /नमस्कार/,
  /\bhours\b/i, /\btiming\b/i, /\bopen\b/i, /\bclose\b/i, /\bwhen\b/i,
  /\bwhere\b/i, /\blocation\b/i, /\baddress\b/i, /\bcontact\b/i, /\bphone\b/i,
  /\bcall\b/i, /\bnumber\b/i, /\bdeliver/i, /\bdelivery\b/i,
  /\bsamay\b/i, /\bkhulta\b/i, /\bband\b/i, /\bpatan\b/i, /\bpata\b/i,
  /समय/, /खुलता/, /खुला/, /बंद/, /पता/, /कहाँ/, /कहा/,
]

export function classifyQuery(message: string, _businessType?: string): QuestionType {
  const msg = message.trim()

  // Empty or very short → general
  if (msg.length < 3) return "general"

  // ─── Phase 4: Check LIVE-DATA patterns FIRST ───────────────────────────────
  // Live-data questions (stock/availability, current price, order status, ticket
  // status, current hours) are routed to the live-data lookup path. They
  // must NEVER be answered from stale indexed documents (Phase 0 root cause #6).
  //
  // The patterns come from lib/live-data-guard.ts (single source of truth).
  // They're checked here BEFORE inventory and document patterns because:
  //   - "is biryani in stock?" matches /\bin stock\b/i (inventory pattern)
  //     AND matches the stricter live-data pattern /\bis\s+[\w\s]+\s+in\s+stock\b/i
  //     — the live-data pattern is more specific.
  //   - "what's the price of crocin?" matches /\bprice\b/i (inventory) AND
  //     matches /\bwhat'?s?\s+the\s+price\b/i (live-data) — the live-data pattern
  //     is more specific.
  for (const group of LIVE_DATA_PATTERNS) {
    for (const pattern of group.patterns) {
      if (pattern.test(msg)) return "live_data"
    }
  }

  // Check inventory patterns (kept for backward compat — kirana/retail
  // generic "have you got X" still routes to inventory)
  for (const pattern of INVENTORY_PATTERNS) {
    if (pattern.test(msg)) return "inventory"
  }

  // Check document patterns
  for (const pattern of DOCUMENT_PATTERNS) {
    if (pattern.test(msg)) return "document"
  }

  // Check general patterns
  for (const pattern of GENERAL_PATTERNS) {
    if (pattern.test(msg)) return "general"
  }

  // Default: try document search first (it has the fallback to inventory)
  return "document"
}
