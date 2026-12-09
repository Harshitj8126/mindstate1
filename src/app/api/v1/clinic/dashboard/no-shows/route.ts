import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function GET(req: NextRequest) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const flags = await db.clinicNoShowFlag.findMany({
    where: { tenantId: ctx!.tenant.id, noShowCount: { gte: 1 } },
    orderBy: { noShowCount: "desc" },
    select: {
      id: true, contactId: true, noShowCount: true, lastNoShowAt: true,
      requiresPrePayment: true, prePaymentEnforcedCount: true,
    },
  })
  return json({ noShowFlags: flags })
}
