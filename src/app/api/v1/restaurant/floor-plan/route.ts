import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { getFloorPlan } from "@/lib/restaurant-erp/table-service"

// ─── GET /api/v1/restaurant/floor-plan ───────────────────────────────────────────
// Returns all tables with their positionX/Y/width/height/shape for the frontend
// floor-plan canvas. Optional query: ?branchId=...
//
// The response shape:
//   {
//     branchId: string | null,
//     tables: RestTable[],   // flat list for canvas rendering
//     sections: [
//       { section: string, tables: RestTable[] }, ...
//     ]
//   }
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.tenant.businessType !== "restaurant") {
    return errorResponse("Restaurant module is only available for restaurant businesses", 403)
  }

  const branchId = req.nextUrl.searchParams.get("branchId")
  const floorPlan = await getFloorPlan(ctx.tenant.id, branchId)
  return json(floorPlan)
}
