import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { generateGstr1Report } from "@/lib/kirana-gst-report"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// ─── GET /api/v1/kirana/gst-report?month=YYYY-MM ─────────────────────────────
//
// Phase 2 stub. Returns an empty GSTR-1-shaped report with status="stub".
// The real implementation will aggregate BillScan + OrderEvent rows for the
// given month, group by HSN, compute CGST/SGST/IGST, and emit a JSON shape
// that can be uploaded to the GSTN portal via a GSP integration.
//
// The X-Phase: 2 header lets the client detect that this is a stub response.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const month = req.nextUrl.searchParams.get("month") || ""
  // Accept "YYYY-MM" only — reject anything else so callers know we got bad input.
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return errorResponse("month query parameter must be in YYYY-MM format (e.g. 2026-01)", 422)
  }

  try {
    const report = await generateGstr1Report(ctx.tenant.id, month)
    return json({ report, month }, 200, { "X-Phase": "2" })
  } catch (err: any) {
    console.error("[kirana-gst-report] failed:", err?.message)
    return errorResponse(`Failed to generate GSTR-1 report: ${err?.message || "unknown"}`, 500)
  }
}
