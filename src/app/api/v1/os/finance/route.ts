import { NextRequest } from "next/server"
import { z } from "zod"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const tenantId = ctx.tenant.id
  try {
    const [
      invoices,
      bills,
      expenses,
      bankAccounts,
      budgets,
      costCenters,
      ledgerAccounts,
      suppliers,
    ] = await Promise.all([
      db.universalInvoice.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      db.bill.findMany({
        where: { tenantId },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      db.expense.findMany({
        where: { tenantId },
        orderBy: { expenseDate: "desc" },
        take: 100,
      }),
      db.bankAccount.findMany({ where: { tenantId, status: "active" } }),
      db.financeBudget.findMany({ where: { tenantId }, orderBy: { period: "desc" } }),
      db.costCenter.findMany({ where: { tenantId, isActive: true } }),
      db.chartOfAccounts.findMany({ where: { tenantId, isActive: true }, take: 100 }),
      db.supplier.findMany({ where: { tenantId }, take: 100 }),
    ])

    const totalRevenue = invoices.reduce((s, i) => s + (i.grandTotal || 0), 0)
    const accountsReceivable = invoices
      .filter((i) => i.paymentStatus !== "paid")
      .reduce((s, i) => s + Math.max(0, (i.grandTotal || 0) - (i.paidAmount || 0)), 0)
    const totalExpenses = expenses.reduce((s, e) => s + (e.amount || 0), 0)
    const accountsPayable = bills
      .filter((b) => b.paymentStatus !== "paid")
      .reduce((s, b) => s + Math.max(0, (b.totalAmount || 0) - (b.paidAmount || 0)), 0)
    const totalCashAndBank = bankAccounts.reduce((s, b) => s + (b.currentBalance || 0), 0)
    const netProfit = totalRevenue - totalExpenses

    return json({
      summary: {
        totalRevenue,
        totalExpenses,
        netProfit,
        accountsReceivable,
        accountsPayable,
        totalCashAndBank,
      },
      invoices: invoices.slice(0, 30),
      bills: bills.slice(0, 30),
      expenses: expenses.slice(0, 30),
      bankAccounts,
      budgets,
      costCenters,
      ledgerAccounts,
      suppliers,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to load finance summary", 500)
  }
}

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("budget"),
    department: z.string().min(1),
    period: z.string().min(1),
    allocatedInr: z.number().nonnegative(),
    spentInr: z.number().nonnegative().optional(),
    notes: z.string().optional(),
  }),
  z.object({
    kind: z.literal("cost_center"),
    code: z.string().min(1),
    name: z.string().min(1),
    department: z.string().optional(),
    budgetLimit: z.number().nonnegative().optional(),
  }),
])

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const body = await req.json().catch(() => ({}))
  const parsed = postSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  try {
    if (parsed.data.kind === "budget") {
      const budget = await db.financeBudget.upsert({
        where: {
          tenantId_department_period: {
            tenantId: ctx.tenant.id,
            department: parsed.data.department,
            period: parsed.data.period,
          },
        },
        create: {
          tenantId: ctx.tenant.id,
          department: parsed.data.department,
          period: parsed.data.period,
          allocatedInr: parsed.data.allocatedInr,
          spentInr: parsed.data.spentInr ?? 0,
          notes: parsed.data.notes || null,
        },
        update: {
          allocatedInr: parsed.data.allocatedInr,
          ...(parsed.data.spentInr !== undefined ? { spentInr: parsed.data.spentInr } : {}),
          notes: parsed.data.notes || null,
        },
      })
      return json({ budget }, 201)
    }

    const costCenter = await db.costCenter.upsert({
      where: { tenantId_code: { tenantId: ctx.tenant.id, code: parsed.data.code } },
      create: {
        tenantId: ctx.tenant.id,
        code: parsed.data.code,
        name: parsed.data.name,
        department: parsed.data.department || "operations",
        budgetLimit: parsed.data.budgetLimit ?? 0,
      },
      update: {
        name: parsed.data.name,
        department: parsed.data.department || "operations",
        budgetLimit: parsed.data.budgetLimit ?? 0,
      },
    })
    return json({ costCenter }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to save finance record", 500)
  }
}
