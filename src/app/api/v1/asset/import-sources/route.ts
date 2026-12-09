import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

// ─── GET /api/v1/asset/import-sources ────────────────────────────────────────
// Returns a unified list of "importable" products/services from the tenant's
// existing inventory surfaces — InventoryItem, RestMenuItem, MedDrug,
// ElecProduct, SalonService, SalonProduct, TravelItinerary — chosen based on
// the tenant's businessType. Each item is normalized into a flat shape the
// frontend ImportDialog consumes (id, name, description, category, price, unit,
// image, sourceType, available).
//
// Items already imported as AssetListings (matched by sourceType+sourceId) are
// excluded — the ImportDialog should only show items the tenant hasn't yet
// linked to an ASSET listing.

interface ImportSource {
  id: string
  name: string
  description: string | null
  category: string | null
  price: number
  unit: string | null
  image: string | null
  sourceType: string
  available: boolean
}

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const businessType = ctx.tenant.businessType
  const tenantId = ctx.tenant.id

  // Pull from each relevant inventory surface in parallel.
  const tasks: Promise<ImportSource[]>[] = []

  // InventoryItem is shared by retail + medical_store + electronics + auto_service
  if (
    businessType === "retail" ||
    businessType === "medical_store" ||
    businessType === "electronics" ||
    businessType === "auto_service" ||
    businessType === "restaurant"
  ) {
    tasks.push(
      db.inventoryItem.findMany({
        where: { tenantId, isActive: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          category: r.category,
          price: r.unitPrice,
          unit: r.unitOfMeasure,
          image: r.imageUrl,
          sourceType: "inventory_item",
          available: r.isAvailable && r.quantityInStock > 0,
        })),
      ),
    )
  }

  if (businessType === "restaurant") {
    tasks.push(
      db.restMenuItem.findMany({
        where: { tenantId, isAvailable: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          category: r.category,
          price: r.price,
          unit: null,
          image: r.imageId,
          sourceType: "rest_menu_item",
          available: r.isAvailable,
        })),
      ),
    )
  }

  if (businessType === "medical_store") {
    tasks.push(
      db.medDrug.findMany({
        where: { tenantId, isAvailable: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name + (r.strength ? ` (${r.strength})` : ""),
          description: r.genericName ? `Generic: ${r.genericName}` : null,
          category: r.category,
          price: r.price,
          unit: r.packSize,
          image: null,
          sourceType: "med_drug",
          available: r.isAvailable && r.stockQuantity > 0,
        })),
      ),
    )
  }

  if (businessType === "electronics") {
    tasks.push(
      db.elecProduct.findMany({
        where: { tenantId, isAvailable: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: `${r.name}${r.model ? ` (${r.model})` : ""}`,
          description: r.description,
          category: r.category,
          price: r.price,
          unit: null,
          image: null,
          sourceType: "elec_product",
          available: r.isAvailable && r.stockQuantity > 0,
        })),
      ),
    )
  }

  if (businessType === "salon") {
    tasks.push(
      db.salonService.findMany({
        where: { tenantId, isAvailable: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          category: r.category,
          price: r.price,
          unit: r.duration ? `${r.duration} min` : null,
          image: null,
          sourceType: "salon_service",
          available: r.isAvailable,
        })),
      ),
    )
    tasks.push(
      db.salonProduct.findMany({
        where: { tenantId, isActive: true },
        take: 500,
        orderBy: { name: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.brand ? `Brand: ${r.brand}` : null,
          category: r.category,
          price: r.sellPrice ?? r.mrp ?? 0,
          unit: r.unit,
          image: null,
          sourceType: "salon_product",
          available: r.isActive && r.quantity > 0,
        })),
      ),
    )
  }

  if (businessType === "travel") {
    tasks.push(
      db.travelItinerary.findMany({
        where: { tenantId, status: "active" },
        take: 500,
        orderBy: { title: "asc" },
      }).then((rows) =>
        rows.map((r) => ({
          id: r.id,
          name: r.title,
          description: r.description,
          category: r.destination,
          price: r.pricePerPerson,
          unit: r.duration,
          image: r.imageUrl,
          sourceType: "travel_itinerary",
          available: r.status === "active",
        })),
      ),
    )
  }

  // Real estate, agency, msme, other — no standard inventory surface.
  // Just return an empty list with a 200 so the ImportDialog shows "no items".

  const allSources = (await Promise.all(tasks)).flat()

  // Exclude items already imported as AssetListings (matched by sourceType+sourceId)
  const existingListings = await db.assetListing.findMany({
    where: {
      tenantId,
      sourceId: { in: allSources.map((s) => s.id) },
    },
    select: { sourceId: true, sourceType: true },
  })
  const alreadyImported = new Set(
    existingListings.map((l) => `${l.sourceType}:${l.sourceId}`),
  )
  const sources = allSources.filter(
    (s) => !alreadyImported.has(`${s.sourceType}:${s.id}`),
  )

  return json({ sources, businessType })
}
