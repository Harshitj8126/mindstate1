import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listPendingRequests } from "@/lib/kirana/khata-request-service"

// ─── GET /api/v1/kirana/khata/requests ────────────────────────────────────────
// Owner-facing list of pending khata requests for the authenticated tenant.
// Used by the dashboard's "Pending Requests" sub-tab.
//
// Returns: { requests: KhataRequestRow[] } — sorted by createdAt asc (oldest
// first so the owner reviews the longest-waiting customer first).
//
// No query params in Phase 1A — Phase 2+ will add ?status= filter to show
// approved/rejected requests for audit history.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  // ─── Phase 3 gap-fix (M2): also gate on tenant.khaataEnabled so the owner
  // sees a clear 403 ("Khata is not enabled") instead of an empty pending-
  // requests list when they haven't enabled the feature. The dashboard's
  // KiranaKhataView also gates on this via a one-time mount check (returns
  // the "Khata is not enabled" banner).
  if (!ctx.tenant.khaataEnabled) {
    return errorResponse("Khata is not enabled for this tenant. Enable it from the dashboard to start accepting khata requests.", 403)
  }

  try {
    const requests = await listPendingRequests(ctx.tenant.id)
    return json({ requests })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch pending khata requests", 500)
  }
}
