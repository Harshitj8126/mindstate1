import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext } from "@/lib/api-helpers"

export async function GET(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const config = await db.aiEmployeeRoleConfig.findUnique({
    where: { tenantId_roleId: { tenantId: ctx.tenantId, roleId: "R1" } },
  })
  if (!config) {
    return NextResponse.json({ error: "R1 not configured" }, { status: 404 })
  }
  return NextResponse.json({ config })
}

export async function PATCH(req: Request) {
  const ctx = await getAuthContext(req)
  if (!ctx || !ctx.tenantId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const patch = await req.json()
  const allowed = ["commandTemplateOverride", "personaOverride", "preferredLanguage", "autonomyTier", "config", "isActive"]
  const data: any = {}
  for (const key of allowed) {
    if (key in patch) data[key] = patch[key]
  }
  const updated = await db.aiEmployeeRoleConfig.upsert({
    where: { tenantId_roleId: { tenantId: ctx.tenantId, roleId: "R1" } },
    update: data,
    create: {
      tenantId: ctx.tenantId,
      roleId: "R1",
      roleName: "Receptionist",
      isActive: true,
      autonomyTier: 1,
      monthlyFee: 999,
      ...data,
    },
  })
  return NextResponse.json({ config: updated })
}
