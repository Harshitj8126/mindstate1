// diagnosis-suggest-service.ts — Phase 2: AI diagnosis + parts suggestions.
//
// Uses Z.AI LLM to suggest likely diagnoses based on vehicle make/model +
// complaint text, and suggest spare parts needed based on the diagnosis.

import ZAI from "z-ai-web-dev-sdk"
import { db } from "../db"

let zaiInstance: Awaited<ReturnType<typeof ZAI.create>> | null = null
async function getZai() { if (!zaiInstance) zaiInstance = await ZAI.create(); return zaiInstance }

export interface DiagnosisSuggestion {
  likelyCauses: string[]
  severity: "low" | "medium" | "high"
  recommendedAction: string
  estimatedCostRange: [number, number]
  confidence: number
}

export interface PartsSuggestion {
  parts: Array<{ name: string; category: string; estimatedQty: number; estimatedPrice: number }>
  totalEstimatedPartsCost: number
  confidence: number
}

// Suggest diagnosis based on vehicle + complaints
export async function suggestDiagnosis(
  tenantId: string,
  vehicleId: string,
  complaints: string[]
): Promise<DiagnosisSuggestion> {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: vehicleId, tenantId }, select: { make: true, model: true, year: true, fuelType: true, odometer: true } })
  if (!vehicle) throw new Error("Vehicle not found")

  const prompt = `You are an expert auto mechanic in India. A customer has brought in a ${vehicle.make} ${vehicle.model} (${vehicle.year || "unknown year"}, ${vehicle.fuelType}, ${vehicle.odometer} km) with the following complaints:
${complaints.map((c, i) => `${i + 1}. ${c}`).join("\n")}

Based on the vehicle make, model, mileage, and complaints, suggest the most likely causes. Return JSON:
{
  "likelyCauses": ["cause 1", "cause 2", "cause 3"],
  "severity": "low" | "medium" | "high",
  "recommendedAction": "short description of what to do",
  "estimatedCostRange": [min_INR, max_INR],
  "confidence": 0-1
}`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    })
    const content = completion.choices?.[0]?.message?.content || "{}"
    const cleaned = content.replace(/```json/gi, "").replace(/```/g, "").trim()
    return JSON.parse(cleaned)
  } catch (err: any) {
    return { likelyCauses: ["Unable to generate diagnosis — please inspect manually"], severity: "medium", recommendedAction: "Physical inspection required", estimatedCostRange: [0, 0], confidence: 0 }
  }
}

// Suggest parts needed based on diagnosis
export async function suggestParts(
  tenantId: string,
  vehicleId: string,
  diagnosis: string
): Promise<PartsSuggestion> {
  const vehicle = await db.autoVehicle.findFirst({ where: { id: vehicleId, tenantId }, select: { make: true, model: true, year: true, fuelType: true } })
  if (!vehicle) throw new Error("Vehicle not found")

  // Also look up what parts the garage has in stock
  const inStock = await db.autoSparePart.findMany({ where: { tenantId, isActive: true, stockQuantity: { gt: 0 } }, select: { name: true, category: true, unitPrice: true, stockQuantity: true }, take: 50 })

  const prompt = `You are an auto parts expert in India. A ${vehicle.make} ${vehicle.model} (${vehicle.year || "unknown"}, ${vehicle.fuelType}) has been diagnosed with:
${diagnosis}

Suggest the spare parts needed. Consider Indian market prices. Return JSON:
{
  "parts": [{ "name": "part name", "category": "oil|filter|brake|electrical|body|tyre|battery|coolant|general", "estimatedQty": number, "estimatedPrice": number_INR }],
  "totalEstimatedPartsCost": number_INR,
  "confidence": 0-1
}`

  try {
    const zai = await getZai()
    const completion = await zai.chat.completions.create({
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    })
    const content = completion.choices?.[0]?.message?.content || "{}"
    const cleaned = content.replace(/```json/gi, "").replace(/```/g, "").trim()
    const result = JSON.parse(cleaned)
    // Cross-reference with in-stock parts
    if (result.parts && inStock.length > 0) {
      const stockNames = inStock.map(p => p.name.toLowerCase())
      result.parts = result.parts.map((p: any) => ({
        ...p,
        inStock: stockNames.some(s => s.includes(p.name.toLowerCase()) || p.name.toLowerCase().includes(s)),
      }))
    }
    return result
  } catch (err: any) {
    return { parts: [], totalEstimatedPartsCost: 0, confidence: 0 }
  }
}
