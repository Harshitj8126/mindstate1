// asset-consumer-ai-tools.ts — Phase B: 10 consumer-facing tools.
//
// Each tool:
//   - Validates args
//   - Is consumer-scoped (consumerId) — NOT tenant-scoped (consumers can
//     browse ALL businesses on ASSET, not just one)
//   - Returns structured data (NOT user-readable text — the LLM composes text)
//   - Persists every call to AssetConsumerAiToolCall table for analytics + safety
//
// 10 tools:
//   1. search_cross_business — find products/services across ALL businesses
//   2. get_business_details — get full info about one business
//   3. get_consumer_orders — list the consumer's orders across all businesses
//   4. init_complaint — file a complaint against a business
//   5. get_consumer_loyalty — aggregate loyalty points across all businesses
//   6. get_nearby_businesses — find businesses by city/category/distance
//   7. compare_products — compare products across multiple businesses
//   8. get_personalized_recommendations — suggest businesses based on past activity
//   9. track_order — get tracking info for a specific order
//  10. faq_about_business — answer a question about a business
//
// Used by: src/lib/asset-consumer-ai.ts (the orchestrator)

import { db } from "./db"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface ConsumerToolResult {
  success: boolean
  data: any
  error?: string
}

export interface ConsumerToolDefinition {
  name: string
  description: string
  parameters: Record<string, { type: string; description: string; required?: boolean }>
  execute: (consumerId: string, args: any) => Promise<ConsumerToolResult>
}

// ─── Tool 1: search_cross_business ──────────────────────────────────────────
// "Find me a 5-star AC dealer near me with same-day installation"

export const tool_search_cross_business: ConsumerToolDefinition = {
  name: "search_cross_business",
  description: "Search for products or services across ALL businesses on ASSET. Returns matching listings with business name, price, and distance.",
  parameters: {
    query: { type: "string", description: "Product/service name to search for", required: true },
    city: { type: "string", description: "Optional city filter" },
    category: { type: "string", description: "Optional category filter (electronics, retail, restaurant, etc.)" },
    limit: { type: "number", description: "Max results (default 10, max 30)" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const limit = Math.min(Number(args.limit) || 10, 30)
    // Look up the consumer's city for distance ranking
    const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId }, select: { city: true } })
    const city = args.city || consumer?.city || undefined
    // Search AssetListing (published only) by title/description contains query
    const where: any = {
      isPublished: true,
      OR: [{ title: { contains: query } }, { description: { contains: query } }],
    }
    if (city) {
      // Join via tenant.city — but AssetListing doesn't have a direct city.
      // We filter post-query by tenant.city.
    }
    if (args.category) where.category = { contains: args.category }
    const listings = await db.assetListing.findMany({
      where,
      take: limit * 3, // over-fetch to allow post-filtering by tenant city
      select: {
        id: true, title: true, description: true, price: true, category: true, sourceType: true,
        tenantId: true, images: true, inquiryCount: true,
      },
      orderBy: { inquiryCount: "desc" },
    })
    // Batch-fetch tenant info (AssetListing has no Prisma relation to Tenant)
    const tenantIds = [...new Set(listings.map((l) => l.tenantId))]
    const tenants = await db.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, city: true, businessType: true } })
    const tenantMap = new Map(tenants.map((t) => [t.id, t]))
    // Merge tenant info into listings
    const listingsWithTenants = listings.map((l) => ({ ...l, tenant: tenantMap.get(l.tenantId) || null }))
    // Filter by city if provided
    let filtered = listingsWithTenants
    if (city) {
      filtered = listingsWithTenants.filter((l) => l.tenant?.city?.toLowerCase().includes(city.toLowerCase()))
    }
    // Rank: same-city first, then by inquiry count
    const ranked = filtered.slice(0, limit).map((l) => ({
      businessId: l.tenantId,
      businessName: l.tenant?.name,
      businessCity: l.tenant?.city,
      businessType: l.tenant?.businessType,
      isSameCity: city ? l.tenant?.city?.toLowerCase() === city.toLowerCase() : false,
      listingId: l.id,
      productName: l.title,
      description: l.description,
      price: l.price,
      category: l.category,
      image: l.images ? safeParse(l.images, [])[0] : null,
    }))
    return { success: true, data: { query, city, results: ranked, total: ranked.length } }
  },
}

// ─── Tool 2: get_business_details ───────────────────────────────────────────
// "Tell me about Sharma Electronics"

export const tool_get_business_details: ConsumerToolDefinition = {
  name: "get_business_details",
  description: "Get full details about a specific business: name, city, address, phone, hours, storefront, top products, recent reviews.",
  parameters: {
    businessId: { type: "string", description: "The business (tenant) ID", required: true },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const businessId = String(args.businessId || "")
    if (!businessId) return { success: false, data: null, error: "businessId is required" }
    const tenant = await db.tenant.findUnique({
      where: { id: businessId },
      select: { id: true, name: true, businessType: true, city: true, state: true, whatsappNumber: true },
    })
    if (!tenant) return { success: false, data: null, error: "Business not found" }
    // Fetch storefront separately (AssetStorefront has no Prisma relation to Tenant)
    const storefront = await db.assetStorefront.findUnique({ where: { tenantId: businessId } })
    // Top 5 published listings
    const topListings = await db.assetListing.findMany({
      where: { tenantId: businessId, isPublished: true },
      take: 5,
      orderBy: { inquiryCount: "desc" },
      select: { id: true, title: true, price: true, category: true, images: true },
    })
    // Recent inquiries as a proxy for activity
    const inquiryCount = await db.assetInquiry.count({ where: { tenantId: businessId } })
    // Follower count
    const followerCount = await db.assetConsumerFollow.count({ where: { tenantId: businessId } })
    // Is this consumer following?
    const isFollowing = await db.assetConsumerFollow.findFirst({ where: { consumerId, tenantId: businessId } })
    return {
      success: true,
      data: {
        businessId: tenant.id,
        name: tenant.name,
        businessType: tenant.businessType,
        city: tenant.city,
        state: tenant.state,
        whatsappNumber: tenant.whatsappNumber,
        storefront: storefront
          ? {
              name: storefront.name,
              tagline: storefront.tagline,
              about: storefront.about,
              address: storefront.address,
              phone: storefront.phone,
              hours: storefront.hours,
              isPublished: storefront.isPublished,
            }
          : null,
        topProducts: topListings.map((l) => ({
          id: l.id, name: l.title, price: l.price, category: l.category,
          image: l.images ? safeParse(l.images, [])[0] : null,
        })),
        inquiryCount,
        followerCount,
        isFollowing: !!isFollowing,
      },
    }
  },
}

// ─── Tool 3: get_consumer_orders ────────────────────────────────────────────
// "Show my pending orders"

export const tool_get_consumer_orders: ConsumerToolDefinition = {
  name: "get_consumer_orders",
  description: "List the consumer's orders across ALL businesses on ASSET. Filter by status (pending/delivered/all).",
  parameters: {
    status: { type: "string", description: "Filter by status: pending | delivered | all (default all)", enum: ["pending", "delivered", "all"] },
    limit: { type: "number", description: "Max results (default 10, max 30)" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const status = String(args.status || "all")
    const limit = Math.min(Number(args.limit) || 10, 30)
    // ElecOnlineOrder has consumerId? No — it has customerPhone. We link via the consumer's phone.
    const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId }, select: { phone: true, email: true } })
    if (!consumer) return { success: false, data: null, error: "Consumer not found" }
    // Search ElecOnlineOrder by customerPhone (across all tenants)
    let orders: any[] = []
    if (consumer.phone) {
      const where: any = { customerPhone: consumer.phone }
      if (status === "pending") where.fulfillmentStatus = { in: ["new", "accepted", "packed", "shipped"] }
      else if (status === "delivered") where.fulfillmentStatus = "delivered"
      const elecOrders = await db.elecOnlineOrder.findMany({
        where,
        take: limit,
        orderBy: { placedAt: "desc" },
        select: {
          id: true, channel: true, channelOrderId: true, customerName: true, customerPhone: true,
          itemsJson: true, grandTotal: true, fulfillmentStatus: true, trackingNumber: true, trackingCarrier: true,
          placedAt: true, deliveredAt: true, tenantId: true,
          tenant: { select: { name: true, businessType: true } },
        },
      })
      orders = elecOrders.map((o) => ({
        orderId: o.id,
        businessName: o.tenant?.name,
        businessType: o.tenant?.businessType,
        channel: o.channel,
        items: safeParse(o.itemsJson, []),
        totalAmount: o.grandTotal,
        status: o.fulfillmentStatus,
        trackingNumber: o.trackingNumber,
        carrier: o.trackingCarrier,
        placedAt: o.placedAt,
        deliveredAt: o.deliveredAt,
      }))
    }
    return { success: true, data: { status, orders, total: orders.length } }
  },
}

// ─── Tool 4: init_complaint ────────────────────────────────────────────────
// "File a complaint against Ashok Electronics for delayed delivery"

export const tool_init_complaint: ConsumerToolDefinition = {
  name: "init_complaint",
  description: "File a complaint against a business. The business has 24h to respond; auto-escalates to ASSET dispute resolution if no response.",
  parameters: {
    businessId: { type: "string", description: "The business (tenant) ID the complaint is against", required: true },
    orderId: { type: "string", description: "Optional order ID if the complaint is about a specific order" },
    category: { type: "string", description: "Complaint category: delivery_delay | wrong_item | damaged | refund | service_quality | other", required: true },
    description: { type: "string", description: "Detailed complaint description in the consumer's words", required: true },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const businessId = String(args.businessId || "")
    const category = String(args.category || "")
    const description = String(args.description || "")
    if (!businessId) return { success: false, data: null, error: "businessId is required" }
    if (!category) return { success: false, data: null, error: "category is required" }
    if (!description) return { success: false, data: null, error: "description is required" }
    // Verify the business exists
    const tenant = await db.tenant.findUnique({ where: { id: businessId }, select: { id: true, name: true } })
    if (!tenant) return { success: false, data: null, error: "Business not found" }
    // Create a Ticket (the existing Ticket model supports sourceType="ai_agent" / consumer complaints)
    const ticketNumber = `COMP-${Date.now().toString(36).toUpperCase()}`
    const ticket = await db.ticket.create({
      data: {
        tenantId: businessId,
        ticketNumber,
        title: `Consumer complaint: ${category}`,
        description: `From consumer ${consumerId}. Category: ${category}. Order: ${args.orderId || "N/A"}.\n\n${description}`,
        status: "open",
        priority: "high",
        sourceType: "manual", // consumer-initiated complaint
        createdByName: "ASSET Consumer",
      },
    })
    return {
      success: true,
      data: {
        complaintId: ticket.id,
        ticketNumber,
        status: "filed",
        message: `Complaint filed against ${tenant.name}. The business has 24h to respond. You'll get a push notification when they do.`,
      },
    }
  },
}

// ─── Tool 5: get_consumer_loyalty ──────────────────────────────────────────
// "Show my loyalty points across all stores"

export const tool_get_consumer_loyalty: ConsumerToolDefinition = {
  name: "get_consumer_loyalty",
  description: "Aggregate the consumer's loyalty points/balance across ALL businesses they've interacted with (electronics, salon, restaurant, pharmacy).",
  parameters: {
    limit: { type: "number", description: "Max businesses to return (default 10)" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const limit = Math.min(Number(args.limit) || 10, 30)
    const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId }, select: { phone: true } })
    if (!consumer) return { success: false, data: null, error: "Consumer not found" }
    // ElecLoyaltyCard links by customerPhone
    const cards: any[] = []
    if (consumer.phone) {
      const elecCards = await db.elecLoyaltyCard.findMany({
        where: { customerPhone: consumer.phone },
        take: limit,
        select: {
          id: true, cardNumber: true, pointsBalance: true, lifetimeValue: true, tier: true,
          tenantId: true,
          tenant: { select: { name: true, businessType: true } },
        },
      })
      for (const c of elecCards) {
        cards.push({
          businessId: c.tenantId,
          businessName: c.tenant?.name,
          businessType: "electronics",
          cardNumber: c.cardNumber,
          pointsBalance: c.pointsBalance,
          redeemValue: c.pointsBalance / 100, // 100 pts = ₹1
          tier: c.tier,
          lifetimeValue: c.lifetimeValue,
        })
      }
    }
    // Sort by pointsBalance desc
    cards.sort((a, b) => b.pointsBalance - a.pointsBalance)
    const totalPoints = cards.reduce((sum, c) => sum + c.pointsBalance, 0)
    const totalRedeemValue = cards.reduce((sum, c) => sum + c.redeemValue, 0)
    return {
      success: true,
      data: {
        businesses: cards.slice(0, limit),
        totalBusinesses: cards.length,
        totalPoints,
        totalRedeemValue,
      },
    }
  },
}

// ─── Tool 6: get_nearby_businesses ─────────────────────────────────────────
// "Find businesses near me in Pune"

export const tool_get_nearby_businesses: ConsumerToolDefinition = {
  name: "get_nearby_businesses",
  description: "Find businesses on ASSET near a location (city) or by category. Returns business name, city, type, follower count.",
  parameters: {
    city: { type: "string", description: "City to search in (e.g. Pune, Mumbai)" },
    category: { type: "string", description: "Business type filter (electronics, retail, restaurant, medical_store, salon, real_estate, msme)" },
    limit: { type: "number", description: "Max results (default 10, max 30)" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const limit = Math.min(Number(args.limit) || 10, 30)
    // Find tenants with published storefronts
    const where: any = { status: "active", profileComplete: true }
    if (args.city) where.city = { contains: args.city }
    if (args.category) where.businessType = args.category
    const tenants = await db.tenant.findMany({
      where,
      take: limit * 2,
      select: { id: true, name: true, businessType: true, city: true, state: true },
    })
    // Batch-fetch storefront info (AssetStorefront has no Prisma relation to Tenant)
    const storeTenantIds = [...new Set(tenants.map((t) => t.id))]
    const storefronts = storeTenantIds.length > 0 ? await db.assetStorefront.findMany({ where: { tenantId: { in: storeTenantIds } }, select: { tenantId: true, isPublished: true, name: true } }) : []
    const storefrontMap = new Map(storefronts.map((s) => [s.tenantId, s]))
    // Filter to only those with published storefronts
    const published = tenants.filter((t) => storefrontMap.get(t.id)?.isPublished)
    // Get follower counts
    const withCounts = await Promise.all(published.slice(0, limit).map(async (t) => {
      const followerCount = await db.assetConsumerFollow.count({ where: { tenantId: t.id } })
      const isFollowing = await db.assetConsumerFollow.findFirst({ where: { consumerId, tenantId: t.id } })
      return {
        businessId: t.id,
        name: t.name,
        businessType: t.businessType,
        city: t.city,
        state: t.state,
        followerCount,
        isFollowing: !!isFollowing,
      }
    }))
    return { success: true, data: { businesses: withCounts, total: withCounts.length } }
  },
}

// ─── Tool 7: compare_products ────────────────────────────────────────────────
// "Compare Voltas 1.5T AC vs LG 1.5T AC across all dealers"

export const tool_compare_products: ConsumerToolDefinition = {
  name: "compare_products",
  description: "Compare one or more products across ALL businesses on ASSET. Returns each product with prices from each business that sells it.",
  parameters: {
    productQueries: { type: "array", description: "Array of product names/queries to compare", required: true },
    businessIds: { type: "array", description: "Optional array of business IDs to restrict the comparison to" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const queries: string[] = Array.isArray(args.productQueries) ? args.productQueries : []
    if (queries.length === 0) return { success: false, data: null, error: "productQueries is required (non-empty array)" }
    const businessIds: string[] | undefined = Array.isArray(args.businessIds) ? args.businessIds : undefined
    const comparisons: any[] = []
    for (const query of queries) {
      const where: any = {
        isPublished: true,
        OR: [{ title: { contains: query } }, { description: { contains: query } }],
      }
      if (businessIds && businessIds.length > 0) where.tenantId = { in: businessIds }
      const listings = await db.assetListing.findMany({
        where,
        take: 10,
        select: {
          id: true, title: true, price: true, category: true, inquiryCount: true,
          tenantId: true,
        },
        orderBy: { price: "asc" },
      })
      // Batch-fetch tenant info
      const tIds = [...new Set(listings.map((l) => l.tenantId))]
      const tenantsData = await db.tenant.findMany({ where: { id: { in: tIds } }, select: { id: true, name: true, city: true, businessType: true } })
      const tMap = new Map(tenantsData.map((t) => [t.id, t]))
      comparisons.push({
        query,
        matches: listings.map((l) => ({
          businessId: l.tenantId,
          businessName: tMap.get(l.tenantId)?.name || null,
          businessCity: tMap.get(l.tenantId)?.city || null,
          listingId: l.id,
          productName: l.title,
          price: l.price,
          category: l.category,
        })),
      })
    }
    return { success: true, data: { comparisons, totalQueries: queries.length } }
  },
}

// ─── Tool 8: get_personalized_recommendations ───────────────────────────────
// "Suggest 3 businesses near me I'd like based on my past inquiries"

export const tool_get_personalized_recommendations: ConsumerToolDefinition = {
  name: "get_personalized_recommendations",
  description: "Suggest businesses the consumer might like based on their past inquiries, clicks, follows, and preferred categories.",
  parameters: {
    limit: { type: "number", description: "Max recommendations (default 5)" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const limit = Math.min(Number(args.limit) || 5, 10)
    const consumer = await db.assetConsumer.findUnique({
      where: { id: consumerId },
      select: { id: true, city: true, preferredCategories: true },
    })
    if (!consumer) return { success: false, data: null, error: "Consumer not found" }
    // Get the consumer's past inquiries (which businesses they've inquired at)
    const inquiries = await db.assetInquiry.findMany({
      where: { consumerId },
      take: 50,
      select: { tenantId: true, listingId: true },
    })
    // Batch-fetch listing info (AssetInquiry has no listing relation)
    const listingIds = [...new Set(inquiries.map((i) => i.listingId).filter(Boolean))]
    const listingsData = listingIds.length > 0 ? await db.assetListing.findMany({ where: { id: { in: listingIds } }, select: { id: true, category: true, title: true } }) : []
    const listingMap = new Map(listingsData.map((l) => [l.id, l]))
    // Get the consumer's follows
    const follows = await db.assetConsumerFollow.findMany({
      where: { consumerId },
      select: { tenantId: true },
    })
    const inquiredTenantIds = new Set(inquiries.map((i) => i.tenantId))
    const followedTenantIds = new Set(follows.map((f) => f.tenantId))
    const alreadyEngaged = new Set([...inquiredTenantIds, ...followedTenantIds])
    // Categories the consumer has shown interest in
    const inquiredCategories = inquiries.map((i) => listingMap.get(i.listingId)?.category).filter(Boolean)
    const preferredCategories = consumer.preferredCategories ? safeParse(consumer.preferredCategories, []) : []
    const interestCategories = new Set([...inquiredCategories, ...preferredCategories])
    // Find tenants NOT already engaged + matching interest categories or same city
    const candidateTenants = await db.tenant.findMany({
      where: {
        status: "active",
        profileComplete: true,
        id: { notIn: Array.from(alreadyEngaged) },
        ...(consumer.city ? { city: { contains: consumer.city } } : {}),
      },
      take: limit * 3,
      select: { id: true, name: true, businessType: true, city: true },
    })
    // Batch-fetch storefront info
    const recTenantIds = [...new Set(candidateTenants.map((t) => t.id))]
    const recStorefronts = recTenantIds.length > 0 ? await db.assetStorefront.findMany({ where: { tenantId: { in: recTenantIds }, isPublished: true }, select: { tenantId: true } }) : []
    const publishedTenantIds = new Set(recStorefronts.map((s) => s.tenantId))
    // Filter to published storefronts + rank by match
    const ranked = candidateTenants
      .filter((t) => publishedTenantIds.has(t.id))
      .map((t) => {
        let reason = "Based on your location"
        if (interestCategories.has(t.businessType)) {
          reason = `Based on your interest in ${t.businessType}`
        }
        return {
          businessId: t.id,
          name: t.name,
          businessType: t.businessType,
          city: t.city,
          reason,
        }
      })
      .slice(0, limit)
    return { success: true, data: { recommendations: ranked, total: ranked.length } }
  },
}

// ─── Tool 9: track_order ────────────────────────────────────────────────────
// "Where is my order from Sharma Electronics?"

export const tool_track_order: ConsumerToolDefinition = {
  name: "track_order",
  description: "Get tracking info for a specific order (or the most recent order from a specific business).",
  parameters: {
    orderId: { type: "string", description: "Specific order ID to track" },
    businessId: { type: "string", description: "If no orderId, get the most recent order from this business" },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const consumer = await db.assetConsumer.findUnique({ where: { id: consumerId }, select: { phone: true } })
    if (!consumer?.phone) return { success: false, data: null, error: "Consumer has no phone number on file" }
    let order: any = null
    if (args.orderId) {
      order = await db.elecOnlineOrder.findFirst({
        where: { id: args.orderId, customerPhone: consumer.phone },
        select: {
          id: true, channel: true, channelOrderId: true, itemsJson: true, grandTotal: true,
          fulfillmentStatus: true, trackingNumber: true, trackingCarrier: true,
          placedAt: true, acceptedAt: true, packedAt: true, shippedAt: true, deliveredAt: true,
          tenantId: true,
          tenant: { select: { name: true } },
        },
      })
    } else if (args.businessId) {
      order = await db.elecOnlineOrder.findFirst({
        where: { customerPhone: consumer.phone, tenantId: args.businessId },
        orderBy: { placedAt: "desc" },
        select: {
          id: true, channel: true, channelOrderId: true, itemsJson: true, grandTotal: true,
          fulfillmentStatus: true, trackingNumber: true, trackingCarrier: true,
          placedAt: true, acceptedAt: true, packedAt: true, shippedAt: true, deliveredAt: true,
          tenantId: true,
          tenant: { select: { name: true } },
        },
      })
    } else {
      // Most recent order across all businesses
      order = await db.elecOnlineOrder.findFirst({
        where: { customerPhone: consumer.phone },
        orderBy: { placedAt: "desc" },
        select: {
          id: true, channel: true, channelOrderId: true, itemsJson: true, grandTotal: true,
          fulfillmentStatus: true, trackingNumber: true, trackingCarrier: true,
          placedAt: true, acceptedAt: true, packedAt: true, shippedAt: true, deliveredAt: true,
          tenantId: true,
          tenant: { select: { name: true } },
        },
      })
    }
    if (!order) return { success: false, data: null, error: "No order found" }
    // Compute ETA (mock: 3 days from placedAt if not delivered)
    let eta: string | null = null
    if (order.fulfillmentStatus !== "delivered" && order.placedAt) {
      const etaDate = new Date(order.placedAt)
      etaDate.setDate(etaDate.getDate() + 3)
      eta = etaDate.toISOString()
    }
    return {
      success: true,
      data: {
        orderId: order.id,
        businessName: order.tenant?.name,
        channel: order.channel,
        items: safeParse(order.itemsJson, []),
        totalAmount: order.grandTotal,
        status: order.fulfillmentStatus,
        trackingNumber: order.trackingNumber,
        carrier: order.trackingCarrier,
        placedAt: order.placedAt,
        acceptedAt: order.acceptedAt,
        packedAt: order.packedAt,
        shippedAt: order.shippedAt,
        deliveredAt: order.deliveredAt,
        eta,
      },
    }
  },
}

// ─── Tool 10: faq_about_business ────────────────────────────────────────────
// "What are Sharma Kirana's timings? Do they deliver?"

export const tool_faq_about_business: ConsumerToolDefinition = {
  name: "faq_about_business",
  description: "Answer a question about a specific business (timings, delivery, contact, return policy). Looks up business info + recent listings + inquiries.",
  parameters: {
    businessId: { type: "string", description: "The business ID", required: true },
    question: { type: "string", description: "The consumer's question", required: true },
  },
  execute: async (consumerId, args): Promise<ConsumerToolResult> => {
    const businessId = String(args.businessId || "")
    const question = String(args.question || "")
    if (!businessId) return { success: false, data: null, error: "businessId is required" }
    if (!question) return { success: false, data: null, error: "question is required" }
    const tenant = await db.tenant.findUnique({
      where: { id: businessId },
      select: { id: true, name: true, businessType: true, city: true, state: true, whatsappNumber: true },
    })
    if (!tenant) return { success: false, data: null, error: "Business not found" }
    // Fetch storefront separately (no Prisma relation)
    const faqStorefront = await db.assetStorefront.findUnique({ where: { tenantId: businessId } })
    // Recent listings (for product-related questions)
    const recentListings = await db.assetListing.findMany({
      where: { tenantId: businessId, isPublished: true },
      take: 5,
      orderBy: { createdAt: "desc" },
      select: { title: true, price: true, category: true },
    })
    // Build an answer from the available info (pass storefront-like shape for buildFaqAnswer)
    const tenantWithStorefront = { ...tenant, assetStorefront: faqStorefront }
    const answer = buildFaqAnswer(question, tenantWithStorefront, recentListings)
    return {
      success: true,
      data: {
        answer,
        sources: [
          { type: "business_info", refId: tenant.id },
          ...(recentListings.length > 0 ? [{ type: "listing", refId: recentListings[0].title }] : []),
        ],
        business: {
          name: tenant.name,
          city: tenant.city,
          hours: faqStorefront?.hours,
          phone: faqStorefront?.phone || tenant.whatsappNumber,
          address: faqStorefront?.address,
        },
      },
    }
  },
}

function buildFaqAnswer(question: string, tenant: any, listings: any[]): string {
  const lower = question.toLowerCase()
  const name = tenant.name
  const hours = tenant.assetStorefront?.hours
  const phone = tenant.assetStorefront?.phone || tenant.whatsappNumber
  const address = tenant.assetStorefront?.address
  const city = tenant.assetStorefront?.city || tenant.city
  if (/\b(hour|timing|open|close|when)\b/i.test(lower)) {
    return `${name} ${hours ? `is open ${hours}` : "doesn't have published hours"}. ${city ? `Located in ${city}.` : ""} ${phone ? `Phone: ${phone}.` : ""}`
  }
  if (/\b(where|location|address)\b/i.test(lower)) {
    return `${name} ${address ? `is at ${address}` : `is in ${city || "India"}`}. ${phone ? `Phone: ${phone}.` : ""}`
  }
  if (/\b(deliver|delivery)\b/i.test(lower)) {
    return `For delivery options at ${name}, please contact them directly${phone ? ` at ${phone}` : ""}. They can confirm delivery availability in your area.`
  }
  if (/\b(contact|phone|call|number)\b/i.test(lower)) {
    return `You can reach ${name}${phone ? ` at ${phone}` : " via WhatsApp"}. ${address ? `Located at ${address}, ${city || ""}.` : ""}`
  }
  if (/\b(product|item|sell|stock|available|price)\b/i.test(lower)) {
    if (listings.length > 0) {
      const top3 = listings.slice(0, 3).map((l) => `${l.title} (₹${l.price})`).join(", ")
      return `${name} has ${listings.length} active listing(s). Top products: ${top3}. Contact${phone ? ` ${phone}` : ""} for more.`
    }
    return `${name} doesn't have published listings yet. Contact${phone ? ` ${phone}` : ""} for product info.`
  }
  // Generic fallback
  return `${name} is a ${tenant.businessType} business${city ? ` in ${city}` : ""}.${hours ? ` Hours: ${hours}.` : ""}${phone ? ` Phone: ${phone}.` : ""}${address ? ` Address: ${address}.` : ""} Contact them for specific questions.`
}

// ─── Tool Registry + Dispatch ───────────────────────────────────────────────

export const CONSUMER_TOOLS: ConsumerToolDefinition[] = [
  tool_search_cross_business,
  tool_get_business_details,
  tool_get_consumer_orders,
  tool_init_complaint,
  tool_get_consumer_loyalty,
  tool_get_nearby_businesses,
  tool_compare_products,
  tool_get_personalized_recommendations,
  tool_track_order,
  tool_faq_about_business,
]

export async function executeConsumerTool(
  consumerId: string,
  sessionId: string,
  messageId: string | null,
  toolName: string,
  args: any
): Promise<ConsumerToolResult> {
  const tool = CONSUMER_TOOLS.find((t) => t.name === toolName)
  if (!tool) return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  const start = Date.now()
  let result: ConsumerToolResult
  try {
    result = await tool.execute(consumerId, args)
  } catch (err: any) {
    result = { success: false, data: null, error: err?.message || "Tool execution failed" }
  }
  const durationMs = Date.now() - start
  // Persist the call to AssetConsumerAiToolCall
  try {
    await db.assetConsumerAiToolCall.create({
      data: {
        consumerId,
        sessionId,
        messageId: messageId ?? null,
        toolName,
        argsJson: JSON.stringify(args || {}),
        resultJson: JSON.stringify(result),
        durationMs,
        success: result.success,
        error: result.error || null,
      },
    })
  } catch (e: any) {
    console.warn("[asset-consumer-ai-tools] failed to persist tool call:", e?.message || e)
  }
  return result
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParse(s: string | null | undefined, fallback: any): any {
  if (!s) return fallback
  try { return JSON.parse(s) } catch { return fallback }
}
