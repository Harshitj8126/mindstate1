import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listKhataHolders } from "@/lib/kirana/khata-request-service"

// ─── GET /api/v1/kirana/khata/holders ────────────────────────────────────────
// Owner-facing list of all khata holders (customers with khaataStatus !=
// "none") for the authenticated tenant. Used by the dashboard's "Khata
// Holders" sub-tab.
//
// Returns: { holders: KhataHolderRow[] } — sorted by khaataBalance DESC
// (largest outstanding first). Each row includes a computed
// utilizationPercent (khaataBalance / creditLimit * 100, 0 if unlimited).
//
// No query params in Phase 1B — Phase 2+ will add ?status= + ?overdue= filters.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Khata is only available for retail (kirana) businesses", 403)
  }

  try {
    const holders = await listKhataHolders(ctx.tenant.id)
    return json({ holders })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to fetch khata holders", 500)
  }
}
