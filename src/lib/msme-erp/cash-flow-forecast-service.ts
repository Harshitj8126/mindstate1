// cash-flow-forecast-service.ts — AI cash flow forecasting + late payer prediction.
// MSME ERP Phase 3.

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

export async function forecastCashFlow(tenantId: string, horizonDays = 90) {
  // Compute expected inflow from unpaid invoices.
  const unpaidInvoices = await db.universalInvoice.findMany({
    where: { tenantId, kind: "invoice", paymentStatus: { not: "paid" } },
    select: { id: true, customerName: true, grandTotal: true, dueAt: true, issuedAt: true },
  })
  const expectedInflow = unpaidInvoices.reduce((s, i) => s + i.grandTotal, 0)

  // Compute expected outflow from unpaid bills + recent expenses.
  const unpaidBills = await db.bill.findMany({
    where: { tenantId, paymentStatus: { not: "paid" } },
    select: { totalAmount: true, outstandingAmount: true },
  })
  const expectedOutflow = unpaidBills.reduce((s, b) => s + (b.outstandingAmount || b.totalAmount), 0)

  const netCashPosition = expectedInflow - expectedOutflow

  // Late invoice predictions (simplified — just list invoices past due).
  const now = new Date()
  const latePredictions = unpaidInvoices
    .filter(i => i.dueAt && i.dueAt < now)
    .map(i => ({ invoiceId: i.id, customerName: i.customerName, amount: i.grandTotal, daysLate: Math.floor((now.getTime() - i.dueAt!.getTime()) / 86400000) }))

  // LLM summary.
  let llmSummary = ""
  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [{
        role: "user",
        content: `Write a brief Hinglish summary of this cash flow forecast for an Indian MSME:
Inflow: ₹${expectedInflow}, Outflow: ₹${expectedOutflow}, Net: ₹${netCashPosition}.
${latePredictions.length} late invoices. Horizon: ${horizonDays} days.
Write 2-3 sentences.`,
      }],
      temperature: 0.4,
    })
    llmSummary = completion.choices[0]?.message?.content || ""
  } catch { llmSummary = `Expected inflow ₹${expectedInflow}, outflow ₹${expectedOutflow}, net ₹${netCashPosition} over ${horizonDays} days.` }

  return db.msmeCashFlowForecast.create({
    data: {
      tenantId, horizonDays,
      expectedInflow, expectedOutflow, netCashPosition,
      lateInvoicePredictions: JSON.stringify(latePredictions),
      debtorAgingBuckets: JSON.stringify({ "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 }),
      llmSummary, confidence: latePredictions.length > 5 ? 0.6 : 0.8,
    },
  })
}

export async function getForecast(tenantId: string) {
  return db.msmeCashFlowForecast.findFirst({ where: { tenantId }, orderBy: { createdAt: "desc" } })
}

export async function getCashFlowAlerts(tenantId: string) {
  const forecast = await getForecast(tenantId)
  if (!forecast) return { alerts: [] }
  const alerts: string[] = []
  if (forecast.netCashPosition < 0) alerts.push("Net cash position is negative — plan for shortfall")
  const late = JSON.parse(forecast.lateInvoicePredictions || "[]")
  if (late.length > 5) alerts.push(`${late.length} late invoices — send reminders`)
  return { alerts, forecast }
}
