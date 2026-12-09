import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { getClinicAuth } from "@/lib/clinic/api-helpers"
export const runtime = "nodejs"

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  try {
    await db.clinicSchedule.deleteMany({ where: { id, tenantId: ctx!.tenant.id } })
    return json({ ok: true })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to delete schedule", 422)
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { error, ctx } = await getClinicAuth(req); if (error) return error
  const { id } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  try {
    const updated = await db.clinicSchedule.update({
      where: { id },
      data: { ...body, version: { increment: 1 } },
    })
    return json({ schedule: updated })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to update schedule", 422)
  }
}
