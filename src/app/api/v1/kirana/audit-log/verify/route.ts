import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { verifyAuditChain } from "@/lib/kirana-audit-log"

// ─── GET /api/v1/kirana/audit-log/verify ─────────────────────────────────────
// Walk the entire audit chain for the tenant, recomputing each row's SHA-256
// hash and comparing against the stored value. Reports any broken links
// (tampered rows, deleted rows, out-of-order rows).
//
// Returns: { valid, brokenLinks, totalRows, tenantId }
//   - valid=true        → chain is intact (no tampering detected)
//   - valid=false       → one or more broken links found; inspect brokenLinks
//                         for details (rowId, reason, expectedHash, actualHash)
//
// For very large chains (>10k rows), this can be slow — call it during off-peak
// hours. The lib caps the walk at 50,000 rows per call to bound runtime.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  try {
    const result = await verifyAuditChain(ctx.tenant.id)
    return json({
      valid: result.isIntact,
      brokenLinks: result.brokenLinks,
      totalRows: result.totalRows,
      tenantId: result.tenantId,
    })
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to verify audit chain", 500)
  }
}
