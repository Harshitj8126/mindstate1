import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateDailyBriefing, getBriefingForDate } from "@/lib/kirana-briefing"

// ─── GET /api/v1/kirana/briefing ──────────────────────────────────────────────
// Returns today's daily AI briefing for the tenant. Auto-generates if missing.
// Optional `?date=YYYY-MM-DD` returns the briefing for a specific date instead
// (no auto-generation for past dates — returns 404 if not found).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const dateStr = req.nextUrl.searchParams.get("date")
  const targetDate = dateStr ? new Date(dateStr) : new Date()
  if (dateStr && isNaN(targetDate.getTime())) {
    return errorResponse("Invalid date format. Use YYYY-MM-DD.", 422)
  }

  // Try fetching first — fast path, avoids burning a Z.AI call if cached
  let briefing = await getBriefingForDate(ctx.tenant.id, targetDate)

  // Auto-generate if today's briefing is missing
  if (!briefing && !dateStr) {
    try {
      const result = await generateDailyBriefing(ctx.tenant.id)
      briefing = await getBriefingForDate(ctx.tenant.id, targetDate)
      if (!briefing) {
        // Fallback: return the in-memory result from generateDailyBriefing
        return json({
          briefing: {
            briefingDate: result.briefingDate,
            briefingText: result.text,
            weatherText: result.weatherText || null,
            festival: result.festival || null,
            lowStockCount: result.lowStockCount,
            yesterdaySales: result.yesterdaySales,
            yesterdayOrders: result.yesterdayOrders,
            language: result.language,
            skipped: result.skipped,
          },
          generated: true,
        })
      }
      return json({ briefing, generated: true })
    } catch (err: any) {
      console.error("[kirana/briefing] generation failed:", err)
      return errorResponse(err?.message || "Failed to generate briefing", 500)
    }
  }

  if (!briefing) return errorResponse("Briefing not found for the given date", 404)

  return json({ briefing, generated: false })
}
