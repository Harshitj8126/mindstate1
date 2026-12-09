// ai-vlm-service.ts — Phase D: Unified VLM (Vision Language Model) wrapper.
//
// Wraps Z.AI's VLM (glm-4v) behind a generic interface usable by any AI agent.
// Reuses the pattern from warranty-ocr-service.ts + exchange-valuation-service.ts
// but exposes a generic analyzeImage() function.
//
// Used by:
//   - src/lib/ai-multimodal-tools.ts (5 tools)
//   - src/lib/ai-agent-loop.ts (customer-facing agent with image support)
//   - src/lib/ai-agent.ts (Phase A AI Copilot with image support)
//   - src/lib/asset-consumer-ai.ts (Phase B consumer AI with image support)

import ZAI from "z-ai-web-dev-sdk"
import * as fs from "fs/promises"
import * as path from "path"
import { randomUUID } from "crypto"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface VlmAnalysisResult {
  description: string          // natural-language description of image contents
  extractedData: Record<string, any>  // structured data (e.g. {prices: [...], products: [...], text: "..."})
  confidence: number           // 0-1
  rawResponse: string          // raw LLM text response (for debugging)
}

export interface VlmAnalysisInput {
  imageBase64?: string         // base64-encoded image data (without data: prefix)
  imageUrl?: string            // OR a URL to fetch the image from
  prompt: string                // NL prompt describing what to extract
  structuredOutput?: boolean     // if true, prompt LLM to return JSON
}

// ─── Constants ──────────────────────────────────────────────────────────────

const VLM_MODEL = "glm-4v"
const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"]
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB
const MIN_FILE_SIZE = 50 // 50 bytes (small PNGs are ~70 bytes)
const UPLOAD_DIR = path.join(process.cwd(), "upload", "ai-images")

// ─── VLM instance (lazy singleton) ──────────────────────────────────────────

let vlmInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null

async function getVlm() {
  if (!vlmInstance) vlmInstance = await ZAI.create()
  return vlmInstance
}

// ─── Public API ─────────────────────────────────────────────────────────────

export async function analyzeImage(input: VlmAnalysisInput): Promise<VlmAnalysisResult> {
  // 1. Validate input — either imageBase64 or imageUrl must be provided
  if (!input.imageBase64 && !input.imageUrl) {
    throw new Error("Either imageBase64 or imageUrl must be provided")
  }

  // Build the image URL for the API call
  let imageUrl = input.imageUrl
  if (!imageUrl && input.imageBase64) {
    imageUrl = `data:image/jpeg;base64,${input.imageBase64}`
  }

  // 2. Build the prompt
  const prompt = input.structuredOutput
    ? `${input.prompt}\n\nReturn STRICT JSON only — no markdown, no commentary.`
    : input.prompt

  // 3. Call Z.AI VLM
  const zai = await getVlm()
  const completion = await zai.chat.completions.create({
    model: VLM_MODEL,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: imageUrl! } },
        ],
      },
    ],
    temperature: 0.1,
  } as any)

  const rawText = completion.choices?.[0]?.message?.content || ""
  const parsed = extractJson(rawText)

  if (parsed && typeof parsed === "object") {
    return {
      description: typeof parsed.description === "string" ? parsed.description : rawText.slice(0, 500),
      extractedData: parsed,
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0.7,
      rawResponse: rawText,
    }
  }

  return {
    description: rawText.slice(0, 500),
    extractedData: {},
    confidence: 0.5,
    rawResponse: rawText,
  }
}

// ─── File helpers ────────────────────────────────────────────────────────────

export async function fileToBase64(file: File): Promise<string> {
  const buf = Buffer.from(await file.arrayBuffer())
  return buf.toString("base64")
}

export function validateImageFile(file: File): { ok: boolean; error?: string } {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    return { ok: false, error: `Invalid file type: ${file.type}. Accepted: JPEG, PNG, WebP, HEIC` }
  }
  if (file.size > MAX_FILE_SIZE) {
    return { ok: false, error: `File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Max: 10 MB` }
  }
  if (file.size < MIN_FILE_SIZE) {
    return { ok: false, error: "File too small (min 100 bytes)" }
  }
  return { ok: true }
}

export async function saveUploadedImage(tenantId: string, file: File): Promise<string> {
  // Save to /upload/ai-images/<tenantId>/<cuid>.<ext>
  const dir = path.join(UPLOAD_DIR, tenantId)
  await fs.mkdir(dir, { recursive: true })

  const ext = file.name.split(".").pop()?.toLowerCase() || "jpg"
  const filename = `${randomUUID()}.${ext}`
  const filepath = path.join(dir, filename)

  const buf = Buffer.from(await file.arrayBuffer())
  await fs.writeFile(filepath, buf)

  // Return relative URL — the existing /upload/[...path]/route.ts serves these
  return `/upload/ai-images/${tenantId}/${filename}`
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function extractJson(text: string): Record<string, any> | null {
  // Strip markdown code fences if present
  const cleaned = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    // Try to find JSON object in the text
    const match = cleaned.match(/\{[\s\S]*\}/)
    if (match) {
      try { return JSON.parse(match[0]) } catch { return null }
    }
    return null
  }
}
