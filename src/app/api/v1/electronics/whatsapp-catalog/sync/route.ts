import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export const runtime = "nodejs"

const schema = z.object({
  productIds: z.array(z.string().min(1)).min(1, "At least one productId required"),
})

// ─── POST /api/v1/electronics/whatsapp-catalog/sync ─────────────────────────────
// Push a subset of the product catalog to the WhatsApp Business Catalogue.
// Body: { productIds[] }
//
// Phase 2 records the sync intent + the resolved product rows via an
// AnalyticsEvent so /status can report the last sync. The actual Meta Catalog
// API push is wired in Phase 3 once the tenant's WhatsApp Business Manager
// connection is onboarded.
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)

  // Validate the products belong to this tenant.
  const products = await db.elecProduct.findMany({
    where: { id: { in: parsed.data.productIds }, tenantId: ctx.tenant.id },
    select: { id: true, name: true, brand: true, model: true, price: true, category: true },
  })
  if (products.length === 0) {
    return errorResponse("No matching products found in tenant catalog", 422)
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "whatsapp_catalog_sync",
    properties: {
      requested: parsed.data.productIds.length,
      resolved: products.length,
      products: products.map((p) => ({ id: p.id, name: p.name, brand: p.brand, price: p.price })),
      syncedAt: new Date().toISOString(),
    },
  })

  return json({ result: { synced: products.length, requested: parsed.data.productIds.length, products } })
}
