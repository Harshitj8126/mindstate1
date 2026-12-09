import { NextRequest, NextResponse } from "next/server"
import { runSalonCronSweeps } from "@/lib/salon-notifications"

export const runtime = "nodejs"
export const maxDuration = 60

// GET /api/v1/salon/cron/notify?secret=...
// Hits 4 sweeps: reminder_2h, thankyou, reactivation, birthday
// Should be called every 15 min by external scheduler (cron-job.org, vercel cron, etc.)
export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.SALON_CRON_SECRET
  if (expected && secret !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  // If no secret configured, allow (dev mode) — but warn
  if (!expected) {
    console.warn("[salon/cron] No SALON_CRON_SECRET set — running without auth")
  }

  try {
    const result = await runSalonCronSweeps()
    return NextResponse.json({ ok: true, ...result })
  } catch (err: any) {
    console.error("[salon/cron] failed:", err)
    return NextResponse.json({ error: "Cron failed", message: err?.message }, { status: 500 })
  }
}
