// Consumer grievance list — uses x-consumer-id header
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const consumerId = req.headers.get("x-consumer-id")
  if (!consumerId) return errorResponse("Consumer not authenticated", 401)
  const sp = req.nextUrl.searchParams
  const grievances = await db.grievance.findMany({
    where: { consumerId },
    orderBy: { createdAt: "desc" },
    take: Number(sp.get("limit") || 20),
    skip: Number(sp.get("offset") || 0),
  })
  const total = await db.grievance.count({ where: { consumerId } })
  return json({ rows: grievances, total })
}
