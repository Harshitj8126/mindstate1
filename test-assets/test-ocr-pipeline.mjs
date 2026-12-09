// Test script — validate the end-to-end OCR pipeline:
//   1. Read the test warranty card PNG.
//   2. Call the VLM OCR via the z-ai-web-dev-sdk (same path as ocr-service.ts).
//   3. Call the structured warranty extractor.
//   4. Print the extracted text and the structured fields.
//   5. Verify that "warranty" + "Samsung" + "Rahul Sharma" appear in the text
//      (these are the keywords the RAG chatbot must retrieve to answer
//      "is my Samsung TV under warranty?").

import ZAI from "z-ai-web-dev-sdk"
import { readFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, join } from "path"

const __dirname = dirname(fileURLToPath(import.meta.url))
const cardPath = join(__dirname, "test-warranty-card.png")
const buffer = readFileSync(cardPath)
const dataUrl = `data:image/png;base64,${buffer.toString("base64")}`

const zai = await ZAI.create()

// ─── Step 1: Plain OCR (returns verbatim text) ────────────────────────────
console.log("\n" + "=".repeat(72))
console.log("STEP 1 — Plain OCR (transcribe every word on the card)")
console.log("=".repeat(72))
const ocrPrompt = "You are an OCR engine. Transcribe EVERY piece of visible text from this warranty card. Preserve the original layout as plain text — keep headings, table rows, paragraphs, and bullet points on their own lines. Do not add commentary, do not translate, do not paraphrase. Only return the verbatim text you see."
const ocrRes = await zai.chat.completions.createVision({
  model: "glm-4v",
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: ocrPrompt },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
    },
  ],
  thinking: { type: "disabled" },
})
const ocrText = (ocrRes.choices?.[0]?.message?.content || "").trim()
console.log(ocrText)

// ─── Step 2: Structured warranty extraction ────────────────────────────────
console.log("\n" + "=".repeat(72))
console.log("STEP 2 — Structured warranty-card extraction (JSON)")
console.log("=".repeat(72))
const warrantyPrompt = `You are an OCR + structured data extraction engine for electronics warranty cards.
Analyse the image/PDF and extract the following fields as a JSON object:
{
  "customerName": "buyer's full name (string)",
  "productName": "product name as printed on the card (string)",
  "brand": "brand name (string, optional)",
  "model": "model number (string, optional)",
  "serialNumber": "serial / IMEI / chassis number (string, optional)",
  "purchaseDate": "YYYY-MM-DD or null",
  "warrantyMonths": "integer months of warranty coverage, or null",
  "warrantyStartDate": "YYYY-MM-DD or null",
  "expiryDate": "YYYY-MM-DD or null",
  "invoiceNumber": "invoice / bill number (string, optional)",
  "retailer": "shop / dealer name (string, optional)",
  "terms": "any warranty terms text (e.g. 'Battery 6 months, Adapter 3 months') (string, optional)"
}
Return ONLY the JSON object — no markdown, no commentary, no code fences. Use null for any field you cannot read confidently from the card.`
const warrantyRes = await zai.chat.completions.createVision({
  model: "glm-4v",
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: warrantyPrompt },
        { type: "image_url", image_url: { url: dataUrl } },
      ],
    },
  ],
  thinking: { type: "disabled" },
})
const rawWarranty = (warrantyRes.choices?.[0]?.message?.content || "").trim()
const cleaned = rawWarranty.replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim()
let parsed
try {
  parsed = JSON.parse(cleaned)
} catch (err) {
  console.error("Failed to parse JSON:", err.message)
  console.log("Raw model output:\n", rawWarranty)
  process.exit(1)
}
console.log(JSON.stringify(parsed, null, 2))

// ─── Step 3: Assert that the keywords needed for RAG retrieval are present ──
console.log("\n" + "=".repeat(72))
console.log("STEP 3 — RAG retrieval assertions")
console.log("=".repeat(72))
const combined = (ocrText + " " + JSON.stringify(parsed)).toLowerCase()
const assertions = [
  { keyword: "warranty", desc: "the word 'warranty' must appear so BM25 surfaces this card" },
  { keyword: "samsung", desc: "brand 'samsung' must appear for product-name queries" },
  { keyword: "rahul", desc: "customer name must appear for phone+name queries" },
  { keyword: "55", desc: "the model size '55' must appear" },
  { keyword: "2024", desc: "purchase year 2024 must appear" },
]
let allPass = true
for (const a of assertions) {
  const pass = combined.includes(a.keyword)
  console.log(`${pass ? "✅ PASS" : "❌ FAIL"}  "${a.keyword}"  — ${a.desc}`)
  if (!pass) allPass = false
}

// ─── Step 4: Build the same RAG chunk that the upload route will index ──────
console.log("\n" + "=".repeat(72))
console.log("STEP 4 — RAG chunk preview (what gets indexed in DocumentChunk.text)")
console.log("=".repeat(72))
const lines = []
lines.push("WARRANTY CARD")
if (parsed.customerName) lines.push(`Customer Name: ${parsed.customerName}`)
if (parsed.productName) lines.push(`Product: ${parsed.productName}`)
if (parsed.brand) lines.push(`Brand: ${parsed.brand}`)
if (parsed.model) lines.push(`Model: ${parsed.model}`)
if (parsed.serialNumber) lines.push(`Serial Number: ${parsed.serialNumber}`)
if (parsed.invoiceNumber) lines.push(`Invoice Number: ${parsed.invoiceNumber}`)
if (parsed.retailer) lines.push(`Retailer: ${parsed.retailer}`)
if (parsed.purchaseDate) lines.push(`Purchase Date: ${parsed.purchaseDate}`)
if (parsed.warrantyMonths) lines.push(`Warranty Period: ${parsed.warrantyMonths} months`)
if (parsed.expiryDate) lines.push(`Warranty Expiry: ${parsed.expiryDate}`)
if (parsed.expiryDate) {
  const today = new Date()
  const exp = new Date(parsed.expiryDate)
  if (!isNaN(exp.getTime())) {
    const under = exp >= today
    lines.push(`Status: ${under ? "UNDER WARRANTY until" : "OUT OF WARRANTY (expired on"} ${parsed.expiryDate}${under ? "" : ")"}`)
  }
}
const ragChunk = lines.join("\n")
console.log(ragChunk)

console.log("\n" + "=".repeat(72))
console.log(allPass ? "✅  OCR pipeline validation PASSED" : "❌  OCR pipeline validation FAILED")
console.log("=".repeat(72))
process.exit(allPass ? 0 : 1)
