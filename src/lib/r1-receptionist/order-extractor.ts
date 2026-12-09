// src/lib/r1-receptionist/order-extractor.ts
//
// R1 Receptionist — Phase 3: NL Item Extractor.
//
// Extracts requested items from a natural language order message using
// the LLM (simpleChat). Returns a structured list of {productName, quantity,
// unit, brandPreference?}.
//
// Example: "I want 2kg jeera rice and 1kg toor dal" → [
//   { productName: "jeera rice", quantity: 2, unit: "kg" },
//   { productName: "toor dal", quantity: 1, unit: "kg" }
// ]
//
// The LLM is used ONCE here — after extraction, the order flow is deterministic
// (searchCatalog → addItemToCart → computeCartTotals → initiateCheckout).

import { simpleChat } from "@/lib/ai"

export interface RequestedItem {
  productName: string
  quantity: number
  unit: string
  brandPreference?: string
}

const EXTRACT_SYSTEM_PROMPT = `You are an order parser for an Indian grocery/retail/restaurant/pharmacy/electronics business.
Extract the requested items from the customer's message. Each item has:
- productName: the product name (e.g. "jeera rice", "toor dal", "milk", "paracetamol")
- quantity: a number (e.g. 2, 5, 1)
- unit: the unit (e.g. "kg", "liter", "piece", "dozen", "box", "packet", "g", "ml", "strip")
- brandPreference: optional brand name (e.g. "India Gate", "Tata Sampann", "Amul") if mentioned

Respond as JSON only, no prose:
{"items": [{"productName": "...", "quantity": N, "unit": "...", "brandPreference": "...?"}]}

If the customer's message is not an order (e.g. asking a question), respond: {"items": []}

Examples:
"I want 2kg jeera rice and 1kg toor dal" → {"items": [{"productName":"jeera rice","quantity":2,"unit":"kg"},{"productName":"toor dal","quantity":1,"unit":"kg"}]}
"send me 5 liters of amul milk" → {"items":[{"productName":"milk","quantity":5,"unit":"liter","brandPreference":"Amul"}]}
"do you have rice?" → {"items":[]}
"mujhe 2 kilo chini chahiye" → {"items":[{"productName":"chini","quantity":2,"unit":"kg"}]}
"I want 1 strip of paracetamol" → {"items":[{"productName":"paracetamol","quantity":1,"unit":"strip"}]}`

export async function extractRequestedItems(message: string): Promise<RequestedItem[]> {
  const raw = await simpleChat(EXTRACT_SYSTEM_PROMPT, message)

  try {
    // Extract the first JSON object from the response
    const jsonMatch = raw.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return []
    const parsed = JSON.parse(jsonMatch[0])
    if (!Array.isArray(parsed.items)) return []
    return parsed.items.filter((i: any) => i.productName && i.quantity)
  } catch {
    return []
  }
}
