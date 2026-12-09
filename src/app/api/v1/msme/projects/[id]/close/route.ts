import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { closeProject } from "@/lib/msme-erp/project-service"
export const runtime = "nodejs"

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params
  try {
    const project = await closeProject(ctx.tenant.id, id)
    return json({ project })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to close project", 422)
  }
}
