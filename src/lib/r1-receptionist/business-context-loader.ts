// src/lib/r1-receptionist/business-context-loader.ts
//
// R1 Receptionist — Business Context Loader (Owner Dashboard Data Access).
//
// Loads the tenant's actual business data (services, products, staff,
// hours, pricing, policies) so R1 has rich context when answering FAQs.
// This is the "owner dashboard data access" that the PRD requires:
// R1 must understand the business to serve customers effectively.
//
// The loaded context is injected into ragQuery's conversationContext
// (Phase 1B) as a structured "businessContext" field. This gives the
// LLM access to the same data the owner sees in the dashboard.
//
// Per-vertical loading:
//   - salon: loads SalonService (names, prices, durations) + SalonStylist (names, ratings)
//   - retail/kirana: loads AssetListings (top products by category) + store hours
//   - restaurant: loads RestMenuItem (menu items) + RestBrand + hours
//   - medical_store: loads MedDrug (top medicines) + ClinicDoctor (if clinic) + hours
//   - electronics: loads AssetListings (top products) + ElecProduct highlights
//   - coaching: loads CoachBatch (active batches) + courses + fees
//   - real_estate: loads CrmProperty (available properties) + CrmProject
//   - auto_service: loads AutoServicePackage (service packages) + hours
//   - travel: loads TravelItinerary (active packages) + destinations
//   - agency: loads AgencyClient count + service types

import { db } from "@/lib/db"

export interface BusinessContext {
  businessType: string
  businessName: string
  // Human-readable summary of the business's offerings (injected into the LLM
  // system prompt so R1 knows what the business sells/does)
  summary: string
  // Count of services/products/properties/etc. (for quick stats)
  stats: Record<string, number>
  // Top items (services, products, properties, etc.) — limited to 5 per category
  topItems: Array<{
    name: string
    price?: number
    category?: string
    description?: string
  }>
  // Business hours (if configured)
  hours?: string
  // Staff info (for appointment-based businesses)
  staff?: Array<{
    name: string
    role?: string
    specialties?: string[]
  }>
}

/**
 * Load the business context for a tenant. This gives R1 access to the owner's
 * dashboard data so it can answer customer questions with accurate, specific
 * information about the business's actual offerings.
 *
 * Returns null if the tenant doesn't exist or the context can't be loaded.
 */
export async function loadBusinessContext(tenantId: string): Promise<BusinessContext | null> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      name: true,
      businessType: true,
      subType: true,
      city: true,
      state: true,
    },
  })
  if (!tenant) return null

  const chatbot = await db.chatbot.findFirst({
    where: { tenantId, isActive: true },
    select: {
      businessHoursStart: true,
      businessHoursEnd: true,
      welcomeMsg: true,
      fallbackMsg: true,
    },
  })

  const hours = chatbot
    ? `${chatbot.businessHoursStart || "09:00"} to ${chatbot.businessHoursEnd || "21:00"}`
    : undefined

  switch (tenant.businessType) {
    case "salon":
      return loadSalonContext(tenantId, tenant.name, hours)
    case "retail":
      return loadRetailContext(tenantId, tenant.name, hours)
    case "restaurant":
      return loadRestaurantContext(tenantId, tenant.name, hours)
    case "medical_store":
      return loadMedicalStoreContext(tenantId, tenant.name, hours, tenant.subType)
    case "electronics":
      return loadElectronicsContext(tenantId, tenant.name, hours)
    case "coaching":
      return loadCoachingContext(tenantId, tenant.name)
    case "real_estate":
      return loadRealEstateContext(tenantId, tenant.name)
    case "auto_service":
      return loadAutoServiceContext(tenantId, tenant.name, hours)
    case "travel":
      return loadTravelContext(tenantId, tenant.name)
    case "agency":
      return loadAgencyContext(tenantId, tenant.name)
    default:
      return loadGenericContext(tenantId, tenant.name, hours, tenant.businessType)
  }
}

// ─── Salon ────────────────────────────────────────────────────────────────────
async function loadSalonContext(
  tenantId: string,
  businessName: string,
  hours?: string,
): Promise<BusinessContext> {
  const [services, stylists] = await Promise.all([
    db.salonService.findMany({
      where: { tenantId, isAvailable: true },
      select: { name: true, price: true, duration: true, category: true, description: true },
      take: 10,
    }),
    db.salonStylist.findMany({
      where: { tenantId, isActive: true },
      select: { name: true, role: true, specialties: true, rating: true },
      take: 5,
    }),
  ])

  const summary = `${businessName} is a salon offering ${services.length} services including ${services
    .slice(0, 5)
    .map((s) => s.name)
    .join(", ")}. ${stylists.length > 0 ? `Stylists: ${stylists.map((s) => s.name).join(", ")}.` : ""} Hours: ${hours || "09:00-21:00"}.`

  return {
    businessType: "salon",
    businessName,
    summary,
    stats: { services: services.length, stylists: stylists.length },
    topItems: services.slice(0, 5).map((s) => ({
      name: s.name,
      price: s.price,
      category: s.category,
      description: s.description || undefined,
    })),
    hours,
    staff: stylists.map((s) => ({
      name: s.name,
      role: s.role,
      specialties: s.specialties ? safeParseArray(s.specialties) : undefined,
    })),
  }
}

// ─── Retail / Kirana ─────────────────────────────────────────────────────────
async function loadRetailContext(
  tenantId: string,
  businessName: string,
  hours?: string,
): Promise<BusinessContext> {
  const listings = await db.assetListing.findMany({
    where: { tenantId, isPublished: true },
    select: {
      title: true,
      price: true,
      sellingPrice: true,
      category: true,
      description: true,
      quantityInStock: true,
      unit: true,
    },
    take: 10,
  })

  const categories = new Set(listings.map((l) => l.category).filter(Boolean))

  const summary = `${businessName} is a kirana/retail store with ${listings.length} products across ${categories.size} categories including ${[...categories].slice(0, 5).join(", ")}. Hours: ${hours || "09:00-21:00"}.`

  return {
    businessType: "retail",
    businessName,
    summary,
    stats: { products: listings.length, categories: categories.size },
    topItems: listings.slice(0, 5).map((l) => ({
      name: l.title,
      price: l.sellingPrice > 0 ? l.sellingPrice : l.price,
      category: l.category || undefined,
      description: l.description || undefined,
    })),
    hours,
  }
}

// ─── Restaurant ──────────────────────────────────────────────────────────────
async function loadRestaurantContext(
  tenantId: string,
  businessName: string,
  hours?: string,
): Promise<BusinessContext> {
  const [menuItems, brands] = await Promise.all([
    db.restMenuItem.findMany({
      where: { tenantId, isAvailable: true },
      select: { name: true, price: true, category: true, description: true, isVeg: true },
      take: 10,
    }),
    db.restBrand.findMany({
      where: { tenantId, isActive: true },
      select: { name: true, description: true },
      take: 3,
    }),
  ])

  const categories = new Set(menuItems.map((m) => m.category).filter(Boolean))
  const summary = `${businessName} is a restaurant with ${menuItems.length} menu items across ${categories.size} categories including ${[...categories].slice(0, 5).join(", ")}. ${brands.length > 0 ? `Brands: ${brands.map((b) => b.name).join(", ")}.` : ""} Hours: ${hours || "11:00-23:00"}.`

  return {
    businessType: "restaurant",
    businessName,
    summary,
    stats: { menuItems: menuItems.length, categories: categories.size, brands: brands.length },
    topItems: menuItems.slice(0, 5).map((m) => ({
      name: m.name,
      price: m.price,
      category: m.category || undefined,
      description: m.description || undefined,
    })),
    hours,
  }
}

// ─── Medical Store (Pharmacy + Clinic) ───────────────────────────────────────
async function loadMedicalStoreContext(
  tenantId: string,
  businessName: string,
  hours?: string,
  subType?: string | null,
): Promise<BusinessContext> {
  const [listings, doctors] = await Promise.all([
    db.assetListing.findMany({
      where: { tenantId, isPublished: true },
      select: { title: true, price: true, sellingPrice: true, category: true, description: true },
      take: 10,
    }),
    subType === "clinic"
      ? db.clinicDoctor.findMany({
          where: { tenantId, isActive: true },
          select: { name: true, specialization: true, consultationFee: true },
          take: 5,
        })
      : Promise.resolve([]),
  ])

  const isClinic = subType === "clinic"
  const summary = `${businessName} is a ${isClinic ? "medical store with a clinic" : "pharmacy/medical store"} with ${listings.length} products${isClinic && doctors.length > 0 ? ` and ${doctors.length} doctors (${doctors.map((d) => d.name).join(", ")})` : ""}. Hours: ${hours || "09:00-21:00"}.`

  return {
    businessType: "medical_store",
    businessName,
    summary,
    stats: { products: listings.length, doctors: doctors.length, isClinic: isClinic ? 1 : 0 },
    topItems: listings.slice(0, 5).map((l) => ({
      name: l.title,
      price: l.sellingPrice > 0 ? l.sellingPrice : l.price,
      category: l.category || undefined,
      description: l.description || undefined,
    })),
    hours,
    staff: isClinic
      ? doctors.map((d) => ({
          name: d.name,
          role: d.specialization || "Doctor",
          specialties: undefined,
        }))
      : undefined,
  }
}

// ─── Electronics ──────────────────────────────────────────────────────────────
async function loadElectronicsContext(
  tenantId: string,
  businessName: string,
  hours?: string,
): Promise<BusinessContext> {
  const [listings, products] = await Promise.all([
    db.assetListing.findMany({
      where: { tenantId, isPublished: true },
      select: { title: true, price: true, sellingPrice: true, category: true, description: true },
      take: 10,
    }),
    db.elecProduct.findMany({
      where: { tenantId },
      select: { name: true, brand: true, category: true, price: true, warrantyMonths: true },
      take: 10,
    }),
  ])

  const categories = new Set(products.map((p) => p.category).filter(Boolean))
  const summary = `${businessName} is an electronics dealer with ${products.length} products across ${categories.size} categories including ${[...categories].slice(0, 5).join(", ")}. ${listings.length > 0 ? `${listings.length} products listed online.` : ""} Hours: ${hours || "10:00-20:00"}.`

  return {
    businessType: "electronics",
    businessName,
    summary,
    stats: { products: products.length, onlineListings: listings.length, categories: categories.size },
    topItems: products.slice(0, 5).map((p) => ({
      name: `${p.brand} ${p.name}`,
      price: p.price,
      category: p.category || undefined,
    })),
    hours,
  }
}

// ─── Coaching ────────────────────────────────────────────────────────────────
async function loadCoachingContext(tenantId: string, businessName: string): Promise<BusinessContext> {
  const batches = await db.coachingBatch.findMany({
    where: { tenantId, status: "active" },
    select: { name: true, course: true, maxStudents: true, timing: true },
    take: 10,
  })

  const courses = new Set(batches.map((b) => b.course).filter(Boolean))
  const summary = `${businessName} is a coaching institute with ${batches.length} active batches across ${courses.size} courses including ${[...courses].slice(0, 5).join(", ")}.`

  return {
    businessType: "coaching",
    businessName,
    summary,
    stats: { activeBatches: batches.length, courses: courses.size },
    topItems: batches.slice(0, 5).map((b) => ({
      name: b.name,
      description: `${b.course} • ${b.timing || "TBA"}`,
    })),
  }
}

// ─── Real Estate ────────────────────────────────────────────────────────────
async function loadRealEstateContext(tenantId: string, businessName: string): Promise<BusinessContext> {
  const properties = await db.crmProperty.findMany({
    where: { tenantId, status: "available" },
    select: { title: true, propertyType: true, location: true, price: true, city: true, configuration: true },
    take: 10,
  })

  const locations = new Set(properties.map((p) => p.location || p.city).filter(Boolean))
  const summary = `${businessName} is a real estate agency with ${properties.length} available properties in ${locations.size} locations including ${[...locations].slice(0, 5).join(", ")}.`

  return {
    businessType: "real_estate",
    businessName,
    summary,
    stats: { availableProperties: properties.length, locations: locations.size },
    topItems: properties.slice(0, 5).map((p) => ({
      name: p.title,
      price: p.price,
      category: p.propertyType || undefined,
      description: `${p.configuration || ""} ${p.location || p.city || ""}`.trim(),
    })),
  }
}

// ─── Auto Service ───────────────────────────────────────────────────────────
async function loadAutoServiceContext(
  tenantId: string,
  businessName: string,
  hours?: string,
): Promise<BusinessContext> {
  const packages = await db.autoServicePackage.findMany({
    where: { tenantId, isActive: true },
    select: { name: true, category: true, basePrice: true, estimatedHours: true, vehicleType: true },
    take: 10,
  })

  const categories = new Set(packages.map((p) => p.category).filter(Boolean))
  const summary = `${businessName} is an auto service center offering ${packages.length} service packages including ${[...categories].slice(0, 5).join(", ")}. Hours: ${hours || "09:00-19:00"}.`

  return {
    businessType: "auto_service",
    businessName,
    summary,
    stats: { servicePackages: packages.length, categories: categories.size },
    topItems: packages.slice(0, 5).map((p) => ({
      name: p.name,
      price: p.basePrice,
      category: p.category || undefined,
      description: `${p.vehicleType} • ${p.estimatedHours || 1}h`,
    })),
    hours,
  }
}

// ─── Travel ──────────────────────────────────────────────────────────────────
async function loadTravelContext(tenantId: string, businessName: string): Promise<BusinessContext> {
  const itineraries = await db.travelItinerary.findMany({
    where: { tenantId, status: "active" },
    select: { title: true, destination: true, pricePerPerson: true, duration: true },
    take: 10,
  })

  const destinations = new Set(itineraries.map((i) => i.destination).filter(Boolean))
  const summary = `${businessName} is a travel agency with ${itineraries.length} active packages to ${destinations.size} destinations including ${[...destinations].slice(0, 5).join(", ")}.`

  return {
    businessType: "travel",
    businessName,
    summary,
    stats: { activePackages: itineraries.length, destinations: destinations.size },
    topItems: itineraries.slice(0, 5).map((i) => ({
      name: i.title,
      price: i.pricePerPerson,
      description: `${i.destination} • ${i.duration || ""}`,
    })),
  }
}

// ─── Agency ──────────────────────────────────────────────────────────────────
async function loadAgencyContext(tenantId: string, businessName: string): Promise<BusinessContext> {
  const clients = await db.agencyClient.findMany({
    where: { tenantId, status: { in: ["active", "trial"] } },
    select: { clientName: true, clientType: true },
    take: 10,
  })

  const clientTypes = new Set(clients.map((c) => c.clientType).filter(Boolean))
  const summary = `${businessName} is a digital agency managing ${clients.length} active clients across ${clientTypes.size} business types including ${[...clientTypes].slice(0, 5).join(", ")}.`

  return {
    businessType: "agency",
    businessName,
    summary,
    stats: { activeClients: clients.length, clientTypes: clientTypes.size },
    topItems: clients.slice(0, 5).map((c) => ({
      name: c.clientName,
      category: c.clientType,
    })),
  }
}

// ─── Generic (catch-all) ─────────────────────────────────────────────────────
async function loadGenericContext(
  tenantId: string,
  businessName: string,
  hours: string | undefined,
  businessType: string,
): Promise<BusinessContext> {
  const listings = await db.assetListing.findMany({
    where: { tenantId, isPublished: true },
    select: { title: true, price: true, sellingPrice: true, category: true },
    take: 5,
  })

  const summary = `${businessName} is a ${businessType} business.${hours ? ` Hours: ${hours}.` : ""}${listings.length > 0 ? ` ${listings.length} products listed.` : ""}`

  return {
    businessType,
    businessName,
    summary,
    stats: { products: listings.length },
    topItems: listings.slice(0, 5).map((l) => ({
      name: l.title,
      price: l.sellingPrice > 0 ? l.sellingPrice : l.price,
      category: l.category || undefined,
    })),
    hours,
  }
}

// ─── Helper ──────────────────────────────────────────────────────────────────
function safeParseArray(json: string | null | undefined): string[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}
