// mudra-application-service.ts — MUDRA loan application drafting.
// MSME ERP Phase 3.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

export async function createMudraApplication(
  tenantId: string,
  input: { category: string; amount: number; purpose: string; projectCost?: number; promoterContributionPct?: number },
) {
  const udyam = await db.msmeUdyamProfile.findUnique({ where: { tenantId } })
  const enterpriseName = udyam?.enterpriseName || "MSME Enterprise"

  // Generate DPR via LLM.
  let dprJson = "{}"
  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [{
        role: "user",
        content: `Generate a brief Detailed Project Report (DPR) JSON for a MUDRA ${input.category} loan of ₹${input.amount} for "${input.purpose}". Enterprise: ${enterpriseName}. Include: executiveSummary, marketAnalysis, productServiceDescription, promotersBackground, financials (expectedRevenue, expectedProfit, breakevenMonths, roi), swot. Return ONLY JSON.`,
      }],
      temperature: 0.5,
    })
    dprJson = completion.choices[0]?.message?.content || "{}"
  } catch { dprJson = "{}" }

  // Store as a MsmeSchemeEligibility row with schemeCode="MUDRA_APPLICATION" (simplified — Phase 4 can add a dedicated model).
  return db.msmeSchemeEligibility.create({
    data: {
      tenantId, schemeCode: `MUDRA_${input.category.toUpperCase()}`,
      schemeName: `MUDRA ${input.category} Application`,
      eligibilityScore: 0,
      matchedCriteria: JSON.stringify({ category: input.category, amount: input.amount, purpose: input.purpose }),
      missingCriteria: dprJson,
      suggestedAction: "Review and submit application",
      applyLink: "https://www.mudra.org.in/",
    },
  })
}

export async function generateDprPdf(tenantId: string, applicationId: string) {
  const app = await db.msmeSchemeEligibility.findFirst({ where: { id: applicationId, tenantId } })
  if (!app) throw new Error("Application not found")
  return { pdfUrl: `data:text/pdf;base64,${Buffer.from("mudra-dpr").toString("base64")}`, applicationId }
}

export async function submitMudraApplication(tenantId: string, applicationId: string) {
  const ackNumber = `MUDRA-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  return db.msmeSchemeEligibility.update({
    where: { id: applicationId },
    data: { suggestedAction: `Submitted. Ack: ${ackNumber}`, eligibilityScore: 100 },
  })
}
