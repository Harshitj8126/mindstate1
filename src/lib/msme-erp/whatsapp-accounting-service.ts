// whatsapp-accounting-service.ts — WhatsApp natural-language accounting via Z.AI LLM.
//
// MSME ERP Phase 2.
//
// The owner (or their accountant) sends a WhatsApp message to the business
// number. Z.AI LLM parses the intent → JSON. The command is then executed:
//   - sale → create UniversalInvoice
//   - expense → create Expense
//   - receipt → create UniversalPayment
//   - report_query → generate report
//
// Supports English + Hindi + Hinglish:
//   "Sold ₹5000 to Acme Corp" / "Acme ko 5000 ka maal becha" → sale
//   "Paid ₹2000 rent" / "2000 rent pay kiya" → expense
//   "Received ₹10000 from Acme" → receipt

import { db } from "../db"
import ZAI from "z-ai-web-dev-sdk"

export async function parseCommand(tenantId: string, rawCommand: string) {
  // Call Z.AI LLM to parse the command.
  let parsed: {
    type: string
    party?: string
    amount?: number
    hsnOrSac?: string
    gstRate?: number
    paymentMethod?: string
    category?: string
    date?: string
    reportType?: string
    timeRange?: string
  } = { type: "unknown" }
  let llmConfidence = 0

  try {
    const zai = await ZAI.create()
    const completion = await zai.chat.completions.create({
      messages: [
        {
          role: "system",
          content: `You are a natural-language accounting parser for Indian MSMEs. Parse the user's WhatsApp message into a JSON object with these fields:
- type: "sale" | "expense" | "payment" | "receipt" | "report_query" | "unknown"
- party: the customer/supplier name (string or null)
- amount: the amount in INR (number or null)
- hsnOrSac: HSN/SAC code if mentioned (string or null)
- gstRate: GST rate if mentioned (number or null)
- paymentMethod: "cash" | "upi" | "card" | "bank_transfer" (string or null)
- category: expense category if mentioned (string or null)
- date: ISO date if mentioned (string or null)
- reportType: "sales" | "expenses" | "outstanding" if report_query (string or null)
- timeRange: "today" | "this_week" | "this_month" | "last_month" if report_query (string or null)

Examples:
- "Sold ₹5000 to Acme Corp" → {"type":"sale","party":"Acme Corp","amount":5000}
- "Acme ko 5000 ka maal becha" → {"type":"sale","party":"Acme","amount":5000}
- "Paid ₹2000 rent" → {"type":"expense","party":null,"amount":2000,"category":"rent","paymentMethod":"cash"}
- "2000 rent pay kiya" → {"type":"expense","amount":2000,"category":"rent"}
- "Received ₹10000 from Acme" → {"type":"receipt","party":"Acme","amount":10000}
- "Show me last month sales" → {"type":"report_query","reportType":"sales","timeRange":"last_month"}

Return ONLY a JSON object.`,
        },
        { role: "user", content: rawCommand },
      ],
      temperature: 0,
    })
    const text = completion.choices[0]?.message?.content || "{}"
    const jsonStart = text.indexOf("{")
    const jsonEnd = text.lastIndexOf("}")
    if (jsonStart >= 0 && jsonEnd > jsonStart) {
      parsed = JSON.parse(text.slice(jsonStart, jsonEnd + 1))
    }
    llmConfidence = parsed.type !== "unknown" && parsed.amount !== undefined ? 0.9 : 0.3
  } catch (err: any) {
    console.error("[whatsapp-accounting] LLM failed:", err?.message)
  }

  const command = await db.msmeAiWaCommand.create({
    data: {
      tenantId,
      rawCommand,
      parsedType: parsed.type || "unknown",
      parsedJson: JSON.stringify(parsed),
      status: "parsed",
      llmConfidence,
    },
  })

  return command
}

export async function executeCommand(tenantId: string, commandId: string) {
  const command = await db.msmeAiWaCommand.findFirst({
    where: { id: commandId, tenantId },
  })
  if (!command) throw new Error(`Command ${commandId} not found`)
  if (command.status === "executed") throw new Error("Already executed")

  const parsed = JSON.parse(command.parsedJson || "{}")

  try {
    let referenceType = ""
    let referenceId: string | null = null

    if (parsed.type === "sale" && parsed.amount) {
      // Create UniversalInvoice.
      const invCount = await db.universalInvoice.count({ where: { tenantId, kind: "invoice" } })
      const invoiceNumber = `WA/${new Date().getFullYear()}/${String(invCount + 1).padStart(4, "0")}`
      const invoice = await db.universalInvoice.create({
        data: {
          tenantId,
          invoiceNumber,
          kind: "invoice",
          customerName: parsed.party || "Walk-in customer",
          subtotalProducts: parsed.amount,
          totalTaxable: parsed.amount,
          grandTotal: parsed.amount,
          paidAmount: 0,
          balanceDue: parsed.amount,
          paymentStatus: "unpaid",
          status: "sent",
          items: {
            create: [{
              tenantId,
              itemType: "product",
              name: parsed.party ? `Sale to ${parsed.party}` : "Walk-in sale",
              quantity: 1,
              unit: "pcs",
              unitPrice: parsed.amount,
              taxableAmount: parsed.amount,
              totalAmount: parsed.amount,
            }],
          },
        },
      })
      referenceType = "UniversalInvoice"
      referenceId = invoice.id
    } else if (parsed.type === "expense" && parsed.amount) {
      // Create Expense.
      const expense = await db.expense.create({
        data: {
          tenantId,
          amount: parsed.amount,
          description: parsed.category || parsed.party || "WhatsApp expense",
          paymentMode: parsed.paymentMethod || "cash",
          status: "paid",
        },
      })
      referenceType = "Expense"
      referenceId = expense.id
    } else if (parsed.type === "receipt" && parsed.amount) {
      // Create UniversalPayment.
      const payment = await db.universalPayment.create({
        data: {
          tenantId,
          amount: parsed.amount,
          method: parsed.paymentMethod || "cash",
          status: "captured",
        },
      })
      referenceType = "UniversalPayment"
      referenceId = payment.id
    } else if (parsed.type === "report_query") {
      // Return report data (simplified).
      referenceType = "Report"
      referenceId = null
    } else {
      throw new Error(`Cannot execute command of type "${parsed.type}"`)
    }

    await db.msmeAiWaCommand.update({
      where: { id: commandId },
      data: { status: "executed", referenceType, referenceId: referenceId || null },
    })

    return { referenceType, referenceId, parsed }
  } catch (err: any) {
    await db.msmeAiWaCommand.update({
      where: { id: commandId },
      data: { status: "failed", error: err?.message },
    })
    throw err
  }
}

export async function getCommandHistory(tenantId: string) {
  return db.msmeAiWaCommand.findMany({
    where: { tenantId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, rawCommand: true, parsedType: true, status: true,
      referenceType: true, referenceId: true, error: true,
      llmConfidence: true, createdAt: true,
    },
  })
}
