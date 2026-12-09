import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { markNoShowAuto, autoDeductLateArrival } from "@/lib/salon-payroll"
import { expireOverdueMemberships, expireLoyaltyPoints } from "@/lib/salon-membership"
import { expireStaleWaitlistNotifications } from "@/lib/salon-waitlist"
import { runSalonCronSweeps } from "@/lib/salon-notifications"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/salon/cron/maintenance?secret=...
// Runs the daily/hourly maintenance sweeps across ALL salon tenants:
//   - markNoShowAuto: mark appointments past +15min as no_show
//   - autoDeductLateArrival: deduct salary for late check-ins
//   - expireStaleWaitlistNotifications: release notified slots > 15 min
//   - expireOverdueMemberships: flip memberships past expiry + send reminders
//   - expireLoyaltyPoints: expire points older than 12 months
//   - runSalonCronSweeps: WhatsApp reminder sweep (reminder_2h + thankyou + birthday + reactivation)
export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.SALON_CRON_SECRET
  if (expected && secret !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  if (!expected) {
    console.warn("[salon/cron/maintenance] No SALON_CRON_SECRET set — running without auth")
  }

  // Get all active salon tenants
  const tenants = await db.tenant.findMany({
    where: { businessType: "salon", status: "active" },
    select: { id: true, name: true },
  })

  const tenantResults: any[] = []
  let totals = {
    noShowsMarked: 0,
    lateDeductions: 0,
    waitlistExpired: 0,
    membershipsExpired: 0,
    remindersSent: 0,
  }

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      const [noShow, lateDeduct, waitlistExp, memberships, loyalty, notifications] = await Promise.all([
        markNoShowAuto(tenant.id).catch(e => ({ error: e?.message })),
        autoDeductLateArrival(tenant.id).catch(e => ({ error: e?.message })),
        expireStaleWaitlistNotifications(tenant.id).catch(e => ({ error: e?.message })),
        expireOverdueMemberships().catch(e => ({ error: e?.message })),
        expireLoyaltyPoints().catch(e => ({ error: e?.message })),
        runSalonCronSweeps().catch(e => ({ error: e?.message })),
      ])

      result.noShow = noShow
      result.lateDeduct = lateDeduct
      result.waitlist = waitlistExp
      result.memberships = memberships
      result.loyalty = loyalty
      result.notifications = notifications

      // Aggregate totals
      if (noShow?.success && noShow.data) totals.noShowsMarked += (noShow.data.markedCount || 0)
      if (lateDeduct?.success && lateDeduct.data) totals.lateDeductions += (lateDeduct.data.deductedCount || 0)
      if (waitlistExp?.success && waitlistExp.data) totals.waitlistExpired += (waitlistExp.data.expiredCount || 0)
      if (memberships?.success && memberships.data) totals.membershipsExpired += (memberships.data.expiredCount || 0)
      if (notifications?.reminder_2h) totals.remindersSent += notifications.reminder_2h
      if (notifications?.thankyou) totals.remindersSent += notifications.thankyou
      if (notifications?.reactivation) totals.remindersSent += notifications.reactivation
      if (notifications?.birthday) totals.remindersSent += notifications.birthday
    } catch (err: any) {
      result.error = err?.message
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, tenantsProcessed: tenants.length, totals, tenantResults })
}
