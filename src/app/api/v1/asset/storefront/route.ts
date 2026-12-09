import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { z } from "zod"

// ─── GET /api/v1/asset/storefront ────────────────────────────────────────────
// Returns the tenant's single AssetStorefront row (or null if not yet created).
// Owner-side only — the consumer-facing public storefront endpoint is at
// /api/v1/public/asset/storefront/[slug] (no auth required).
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const storefront = await db.assetStorefront.findUnique({
    where: { tenantId: ctx.tenant.id },
  })

  return json({ storefront })
}

// ─── POST /api/v1/asset/storefront ───────────────────────────────────────────
// Create OR update the tenant's storefront (upsert by tenantId). The slug is
// unique per storefront; if a slug collision happens with another tenant, we
// append a short hash of the tenantId to disambiguate.
const storefrontSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  slug: z.string().min(2).max(80).optional(),
  tagline: z.string().max(160).optional(),
  about: z.string().max(5000).optional(),
  heroImage: z.string().max(1024).optional(),
  logo: z.string().max(1024).optional(),
  address: z.string().max(500).optional(),
  city: z.string().max(120).optional(),
  phone: z.string().max(40).optional(),
  hours: z.string().max(200).optional(),
  isPublished: z.boolean().optional(),
})

function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80)
}

async function ensureUniqueSlug(slug: string, currentTenantId: string): Promise<string> {
  const safe = sanitizeSlug(slug) || "store"
  // Check collision across all tenants
  const existing = await db.assetStorefront.findUnique({ where: { slug: safe } })
  if (!existing || existing.tenantId === currentTenantId) return safe
  // Collision — append a 4-char hash of the tenantId
  const hash = currentTenantId.slice(-4).toLowerCase().replace(/[^a-z0-9]/g, "") || "x"
  const candidate = `${safe}-${hash}`.slice(0, 80)
  return candidate
}

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = storefrontSchema.safeParse(body)
  if (!parsed.success) {
    return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)
  }
  const data = parsed.data

  // Look up existing storefront for this tenant
  const existing = await db.assetStorefront.findUnique({
    where: { tenantId: ctx.tenant.id },
  })

  // Resolve the slug — fall back to slugified tenant name if none provided.
  const desiredSlug = data.slug || (existing?.slug ?? sanitizeSlug(ctx.tenant.name)) || "store"
  const finalSlug = await ensureUniqueSlug(desiredSlug, ctx.tenant.id)

  // Determine the published state transition
  const now = new Date()
  let isPublished: boolean
  let publishedAt: Date | null
  if (typeof data.isPublished === "boolean") {
    isPublished = data.isPublished
    publishedAt = data.isPublished ? (existing?.publishedAt ?? now) : null
  } else {
    isPublished = existing?.isPublished ?? false
    publishedAt = existing?.publishedAt ?? null
  }

  // Build the upsert data
  const upsertData = {
    name: data.name ?? existing?.name ?? ctx.tenant.name,
    slug: finalSlug,
    tagline: data.tagline ?? existing?.tagline ?? null,
    about: data.about ?? existing?.about ?? null,
    heroImage: data.heroImage ?? existing?.heroImage ?? null,
    logo: data.logo ?? existing?.logo ?? null,
    address: data.address ?? existing?.address ?? null,
    city: data.city ?? existing?.city ?? ctx.tenant.city ?? null,
    phone: data.phone ?? existing?.phone ?? ctx.tenant.whatsappNumber ?? null,
    hours: data.hours ?? existing?.hours ?? null,
    isPublished,
    publishedAt,
  }

  const storefront = await db.assetStorefront.upsert({
    where: { tenantId: ctx.tenant.id },
    create: {
      tenantId: ctx.tenant.id,
      ...upsertData,
    },
    update: upsertData,
  })

  return json({ storefront }, existing ? 200 : 201)
}
