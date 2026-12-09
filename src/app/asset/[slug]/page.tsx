import { notFound } from "next/navigation"
import { db } from "@/lib/db"
import { StorefrontPageClient } from "./storefront-page-client"
import type { Metadata } from "next"

// ─── /asset/[slug] — public consumer storefront ──────────────────────────────
// ISR-friendly: revalidate every 60s. The page is generated on-demand for each
// slug (no generateStaticParams — slugs are dynamic). Does NOT import the
// dashboard bundle (no useAppStore, no useApp, no dashboard-view).
//
// The server fetches the storefront + published listings, then renders the
// StorefrontPageClient (a client component) which handles the inquiry dialog
// interactivity.

export const revalidate = 60 // ISR-friendly: regenerate at most every 60s
export const dynamicParams = true // allow any slug to be rendered on-demand

interface PublicListing {
  id: string
  title: string
  description: string | null
  category: string | null
  price: number
  currency: string
  unit: string | null
  images: string | null
  tags: string | null
  viewCount: number
  inquiryCount: number
  // ─── Phase 1A — Commerce fields (passed through to the storefront client) ──
  mrp: number | null
  sellingPrice: number | null
  discountPct: number | null
  discountAmount: number | null
  hsnCode: string | null
  gstRate: number | null
  quantityInStock: number | null
  unitOfMeasure: string | null
  countryOfOrigin: string | null
  refundPolicyId: string | null
}

interface PublicStorefront {
  id: string
  slug: string
  name: string
  tagline: string | null
  about: string | null
  heroImage: string | null
  logo: string | null
  address: string | null
  city: string | null
  phone: string | null
  hours: string | null
  viewCount: number
}

interface StorefrontWithTenant extends PublicStorefront {
  tenantId: string
}

async function getStorefront(slug: string): Promise<StorefrontWithTenant | null> {
  const s = await db.assetStorefront.findUnique({
    where: { slug },
  })
  if (!s || !s.isPublished) return null
  return {
    id: s.id,
    tenantId: s.tenantId,
    slug: s.slug,
    name: s.name,
    tagline: s.tagline,
    about: s.about,
    heroImage: s.heroImage,
    logo: s.logo,
    address: s.address,
    city: s.city,
    phone: s.phone,
    hours: s.hours,
    viewCount: s.viewCount,
  }
}

async function getListings(tenantId: string): Promise<PublicListing[]> {
  const rows = await db.assetListing.findMany({
    where: { tenantId, isPublished: true },
    orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
    take: 200,
  })
  return rows.map((l) => ({
    id: l.id,
    title: l.title,
    description: l.description,
    category: l.category,
    price: l.price,
    currency: l.currency,
    unit: l.unit,
    images: l.images,
    tags: l.tags,
    viewCount: l.viewCount,
    inquiryCount: l.inquiryCount,
    // Phase 1A commerce fields — fall back to the base price when sellingPrice
    // is missing (older listings pre-Phase 1A had no sellingPrice column).
    mrp: l.mrp,
    sellingPrice: l.sellingPrice ?? null,
    discountPct: l.discountPct ?? null,
    discountAmount: l.discountAmount ?? null,
    hsnCode: l.hsnCode,
    gstRate: l.gstRate,
    quantityInStock: l.quantityInStock,
    unitOfMeasure: l.unitOfMeasure,
    countryOfOrigin: l.countryOfOrigin,
    refundPolicyId: l.refundPolicyId,
  }))
}

// Strip tenantId from the storefront before passing to the client — it's an
// internal ID that the public page doesn't need.
function stripTenantId(s: StorefrontWithTenant): PublicStorefront {
  const { tenantId: _t, ...rest } = s
  return rest
}

// ─── generateMetadata — SEO ───────────────────────────────────────────────────
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const storefront = await getStorefront(slug)
  if (!storefront) {
    return {
      title: "Storefront not found — ASSET",
      robots: { index: false, follow: false },
    }
  }
  const title = `${storefront.name}${storefront.tagline ? ` — ${storefront.tagline}` : ""}`
  const description =
    storefront.about?.slice(0, 160) ||
    `Browse products and services from ${storefront.name}${storefront.city ? ` in ${storefront.city}` : ""}. Call, WhatsApp, or inquire directly.`
  return {
    title: `${title} — ASSET`,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      ...(storefront.heroImage ? { images: [{ url: storefront.heroImage }] } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(storefront.heroImage ? { images: [storefront.heroImage] } : {}),
    },
  }
}

// ─── generateStaticParams — none, all slugs dynamic ──────────────────────────
// Returns an empty array so every slug is generated on-demand. Next.js will
// then cache the rendered HTML for `revalidate` seconds (ISR).
export async function generateStaticParams() {
  return []
}

// ─── Page component ──────────────────────────────────────────────────────────
export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  if (!slug || slug.length < 2 || slug.length > 80) {
    notFound()
  }

  const storefront = await getStorefront(slug)
  if (!storefront) {
    notFound()
  }

  const listings = await getListings(storefront.tenantId)

  return (
    <StorefrontPageClient
      storefront={stripTenantId(storefront)}
      listings={listings}
    />
  )
}
