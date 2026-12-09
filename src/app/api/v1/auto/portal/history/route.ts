import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getCustomerServiceHistory } from "@/lib/auto-erp/customer-portal-service"
export const runtime = "nodejs"
export async function GET(req: NextRequest) {
  const phone = req.nextUrl.searchParams.get("phone")
  if (!phone) return errorResponse("Phone number is required", 422)
  try { const history = await getCustomerServiceHistory(phone); return json({ history }) }
  catch (e: any) { return errorResponse(e?.message || "Failed", 500) }
}
