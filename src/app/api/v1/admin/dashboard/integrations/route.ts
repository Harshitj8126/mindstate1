import { NextRequest } from "next/server"
import { getAdminAuthContext, adminJson, adminErrorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"

export async function GET(req: NextRequest) {
  const ctx = await getAdminAuthContext(req)
  if (!ctx) return adminErrorResponse("Not authenticated", 401)
  let integrations: any[] = []
  try {
    integrations = await db.integrationHealth.findMany({})
  } catch {}
  return adminJson({ integrations })
}
