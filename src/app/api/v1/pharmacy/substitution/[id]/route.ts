import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { suggestGenericSubstitute } from "@/lib/pharmacy-erp/substitution-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  const result = await suggestGenericSubstitute(id)
  if (!result) return json({ available: false, message: "No generic equivalent found for this drug." })
  return json({ available: true, substitution: result })
}
