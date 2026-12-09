import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { listUploadBatches } from "@/lib/integrations/upload-service"

export const runtime = "nodejs"
export const maxDuration = 15

// GET /api/v1/integrations/connections/:id/upload-batches
// Returns the upload-batch history for an Excel/file-upload connection
// (filename, row count, per-row errors, uploaded time). Owner-only.
// Tenant scope is enforced inside listUploadBatches — a cross-tenant
// connectionId yields an empty array (not a 403) to avoid leaking the
// existence of other tenants' connections.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  if (ctx.user.role !== "owner") return errorResponse("Only the owner can view upload history", 403)

  const { id } = await params
  const batches = await listUploadBatches(ctx.tenant.id, id, 20)

  return json({
    batches: batches.map((b: any) => ({
      id: b.id,
      filename: b.filename,
      rowCount: b.rowCount,
      rowErrors: b.rowErrors ? JSON.parse(b.rowErrors) : [],
      uploadedAt: b.uploadedAt.toISOString(),
    })),
  })
}
