import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r6-compliance-check?secret=R6_CRON_SECRET
//
// Runs daily at 8 AM IST (before the 9 AM daily tick). For each tenant with
// AiEmployeeRoleConfig { roleId: "R6", isActive: true }:
//   1. getComplianceCalendar(tenantId, 90)
//   2. For each upcomingDeadline where daysRemaining <= leadDays AND NOT isFiled:
//      - If no pending proposal exists for this deadline → generateProposal (compliance_filing)
//   3. For each upcomingDeadline where daysRemaining < 0 (missed):
//      - publishComplianceDeadlineMissed (emit compliance.deadline_approaching)
//   4. Update lastComplianceCheckAt

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: { aiRoleConfigs: { some: { roleId: "R6", isActive: true } }, status: "active" },
    select: { id: true, name: true },
  })

  let totals = { tenantsProcessed: 0, proposalsGenerated: 0, deadlinesMissed: 0, errors: 0 }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 1. Re-register event bus subscriptions (serverless cold-start fix)
      try {
        const { initializeR6EventSubscriptions } = await import("@/lib/r6-backoffice/event-subscriptions")
        initializeR6EventSubscriptions()
      } catch {}
      try {
        const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
        initializeCrossRoleSubscriptions()
      } catch {}

      // 2. Get compliance calendar
      const { getComplianceCalendar } = await import("@/lib/r6-backoffice/compliance-dashboard")
      const calendar = await getComplianceCalendar(tenant.id, 90)
      result.totalDeadlines = calendar.upcomingDeadlines.length

      // 3. Generate proposals for upcoming deadlines within leadDays
      const { generateProposal } = await import("@/lib/r6-backoffice/proposal-generator")
      for (const deadline of calendar.upcomingDeadlines) {
        if (deadline.isFiled) continue
        if (deadline.daysRemaining > deadline.leadDays) continue // Not within lead window yet
        if (deadline.daysRemaining < -30) continue // Too far past — skip

        // Check 24h dedup
        const existing = await db.aiActionProposal.findFirst({
          where: {
            tenantId: tenant.id, roleId: "R6", proposalType: "compliance_filing",
            createdAt: { gte: new Date(Date.now() - 86400000) },
          },
          select: { id: true, actionData: true },
        }).catch(() => null)

        if (existing) {
          try {
            const existingData = JSON.parse(existing.actionData || "{}")
            if (existingData.complianceType === deadline.type && existingData.calendarItemId === deadline.id) continue
          } catch {}
        }

        const severity = deadline.daysRemaining < 0 ? "critical" : deadline.daysRemaining <= 3 ? "high" : "medium"
        const complianceType = deadline.type === "gst_1" ? "gst_1" : deadline.type === "gst_3b" ? "gst_3b" : deadline.type === "tds" ? "tds" : deadline.type
        const overdueStr = deadline.daysRemaining < 0 ? `${Math.abs(deadline.daysRemaining)}d OVERDUE` : `${deadline.daysRemaining}d left`
        const dueDateStr = deadline.dueDate.toISOString().slice(0, 10)
        const overdueDesc = deadline.daysRemaining < 0 ? `${Math.abs(deadline.daysRemaining)} days OVERDUE` : `${deadline.daysRemaining} days left`

        await generateProposal(tenant.id, {
          type: deadline.type as any,
          severity: severity as any,
          title: `File ${deadline.title} (${overdueStr})`,
          description: `${deadline.title} is due on ${dueDateStr} — ${overdueDesc}. R6 can prepare the filing for your review.`,
          actionType: "compliance_filing",
          actionData: {
            source: "r6_backoffice",
            type: deadline.type,
            complianceType,
            dueDate: deadline.dueDate.toISOString().slice(0, 10),
            daysUntilDue: deadline.daysRemaining,
            calendarItemId: deadline.id,
            month: new Date().getMonth() + 1,
            year: new Date().getFullYear(),
            quarter: Math.ceil((new Date().getMonth() + 1) / 3),
          },
          estimatedCostPaise: 100,
          estimatedValuePaise: deadline.type === "gst_1" || deadline.type === "gst_3b" ? 50 * 30 * 100 : deadline.type === "tds" ? 200 * 30 * 100 : 5000,
          autonomyTier: 2, // approve — filing costs money + has legal weight
        })

        result.proposalsGenerated = (result.proposalsGenerated || 0) + 1
        totals.proposalsGenerated++
      }

      // 4. Publish compliance.deadline_approaching for missed deadlines
      const { publishComplianceDeadlineApproaching } = await import("@/lib/r6-backoffice/event-publishing")
      for (const deadline of calendar.upcomingDeadlines) {
        if (deadline.isFiled) continue
        if (deadline.daysRemaining < 0 && deadline.daysRemaining >= -30) {
          await publishComplianceDeadlineApproaching(
            tenant.id,
            deadline.type,
            deadline.dueDate.toISOString().slice(0, 10),
            deadline.daysRemaining,
            "critical",
          )
          result.deadlinesMissed = (result.deadlinesMissed || 0) + 1
          totals.deadlinesMissed++
        }
      }

      // 5. Update lastComplianceCheckAt
      try {
        await db.r6BackOfficePreferences.update({
          where: { tenantId: tenant.id },
          data: { lastComplianceCheckAt: new Date() },
        })
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r6-compliance-check] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R6_CRON_SECRET
  if (!expected) {
    return NextResponse.json({ error: "R6_CRON_SECRET env var not set" }, { status: 401 })
  }
  if (secret !== expected) {
    return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  }
  return runCron()
}

export async function POST(req: NextRequest) {
  return GET(req)
}
