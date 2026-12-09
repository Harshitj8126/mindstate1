// Cross-industry tool registry — defines tools for ALL 10 business types,
// not just kirana/retail. Phase 4 of the enterprise chatbot.
//
// Each industry has its own set of tools that let the AI agent:
// - Search the business's catalog/menu/drugs/properties
// - Check live availability/stock
// - Create orders/bookings/reservations
// - Get pricing
// - Check customer dues/loyalty
//
// The unified agent loop (in ai-agent-loop.ts) uses this registry to
// determine which tools are available for the current tenant's business type.

import { db } from "./db"
import { getRealEstateAiTools } from "./real-estate-ai-tools"

// ─── Tool definition types ──────────────────────────────────────────────────
export interface ToolDefinition {
  name: string
  description: string
  parameters: Record<string, { type: string; description: string; required?: boolean; enum?: string[] }>
  // Enterprise safety: tools that modify state (create_order, book_appointment,
  // create_reservation, etc.) must be flagged with `mutates: true`. The agent
  // loop will require explicit user confirmation before executing these tools.
  // Read-only tools (search_*, get_*, check_*) have `mutates: false` (default)
  // and execute immediately without confirmation.
  mutates?: boolean
}

export interface ToolResult {
  success: boolean
  data: any
  error?: string
}

export type ToolExecutor = (tenantId: string, args: any) => Promise<ToolResult>

export interface RegisteredTool {
  definition: ToolDefinition
  executor: ToolExecutor
  industries: string[] // which business types can use this tool
}

// ─── Tool registry ──────────────────────────────────────────────────────────
const toolRegistry = new Map<string, RegisteredTool>()

/**
 * Register a tool. Tools are scoped to specific business types.
 */
export function registerTool(tool: RegisteredTool) {
  toolRegistry.set(tool.definition.name, tool)
}

/**
 * Get all tools available for a specific business type.
 */
export function getToolsForIndustry(businessType: string): ToolDefinition[] {
  const tools: ToolDefinition[] = []
  for (const tool of toolRegistry.values()) {
    if (tool.industries.includes(businessType) || tool.industries.includes("*")) {
      tools.push(tool.definition)
    }
  }
  return tools
}

/**
 * Get the full RegisteredTool (with executor + mutates flag) for a given name.
 * Used by the agent loop to check if a tool requires confirmation before
 * executing.
 */
export function getRegisteredTool(toolName: string): RegisteredTool | undefined {
  return toolRegistry.get(toolName)
}

/**
 * Check if a tool mutates state (requires user confirmation before executing).
 */
export function isMutationTool(toolName: string): boolean {
  const tool = toolRegistry.get(toolName)
  return !!tool?.definition?.mutates
}

/**
 * Execute a tool by name.
 */
export async function executeTool(tenantId: string, toolName: string, args: any): Promise<ToolResult> {
  const tool = toolRegistry.get(toolName)
  if (!tool) {
    return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  }
  // Verify the tool is allowed for this tenant's business type
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { businessType: true },
  })
  if (!tenant) {
    return { success: false, data: null, error: "Tenant not found" }
  }
  if (!tool.industries.includes(tenant.businessType) && !tool.industries.includes("*")) {
    return { success: false, data: null, error: `Tool ${toolName} not available for ${tenant.businessType}` }
  }
  try {
    return await tool.executor(tenantId, args)
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Tool execution failed" }
  }
}

// ─── Universal tools (available for ALL industries) ─────────────────────────

// 1. search_knowledge_base — search uploaded documents
registerTool({
  definition: {
    name: "search_knowledge_base",
    description: "Search the business's uploaded documents (warranty cards, manuals, brochures, price lists) for information. Use this for warranty, return policy, installation guide, service, or any document-based question.",
    parameters: {
      query: { type: "string", description: "The search query", required: true },
    },
  },
  industries: ["*"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true }, select: { id: true } })
    if (!chatbot) return { success: false, data: null, error: "No active chatbot" }
    const { retrieveContext } = await import("./retrieval")
    const { results } = await retrieveContext(tenantId, chatbot.id, query, 3, 0.05)
    return {
      success: true,
      data: results.map((r) => ({
        documentName: r.documentName,
        text: r.text.slice(0, 500),
        relevance: Math.round(r.similarity * 100),
      })),
    }
  },
})

// 2. get_customer — look up a customer by phone
registerTool({
  definition: {
    name: "get_customer",
    description: "Look up a customer by phone number. Returns their name, loyalty tier, khaata balance, and visit history.",
    parameters: {
      phone: { type: "string", description: "Customer phone number", required: true },
    },
  },
  industries: ["*"],
  executor: async (tenantId, args) => {
    const phone = String(args.phone || "").trim()
    if (!phone) return { success: false, data: null, error: "Phone is required" }
    const customer = await db.customer.findFirst({
      where: { tenantId, phone: { contains: phone.replace(/\D/g, "") } },
      select: { id: true, name: true, phone: true, loyaltyTier: true, khaataBalance: true, totalSpent: true, visitCount: true, lastVisitAt: true },
    })
    return { success: true, data: customer || null }
  },
})

// 3. get_business_hours — get the chatbot's business hours
registerTool({
  definition: {
    name: "get_business_hours",
    description: "Get the business hours (open/close time) for this business.",
    parameters: {},
  },
  industries: ["*"],
  executor: async (tenantId) => {
    const chatbot = await db.chatbot.findFirst({ where: { tenantId, isActive: true }, select: { businessHoursStart: true, businessHoursEnd: true } })
    return { success: true, data: chatbot ? { open: chatbot.businessHoursStart, close: chatbot.businessHoursEnd } : null }
  },
})

// ─── Retail/Kirana tools (from existing kirana-ai-tools) ────────────────────

// 4. search_products — search inventory by name/brand/barcode
registerTool({
  definition: {
    name: "search_products",
    description: "Search the store's inventory for products by name, brand, or barcode. Returns product name, price, stock, and availability.",
    parameters: {
      query: { type: "string", description: "Product name, brand, or barcode to search for", required: true },
      limit: { type: "number", description: "Max results (default 5, max 20)" },
    },
  },
  industries: ["retail"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const { lookupProduct } = await import("./kirana-barcode")
    // First try exact barcode lookup
    const exact = await lookupProduct(tenantId, query)
    if (exact) {
      return { success: true, data: [{ id: exact.id, name: exact.name, brand: exact.brand, price: exact.unitPrice, mrp: exact.mrp, stock: exact.quantityInStock, available: exact.availableStock > 0 }] }
    }
    // Fallback to name search
    const items = await db.inventoryItem.findMany({
      where: { tenantId, isActive: true, OR: [{ name: { contains: query } }, { brand: { contains: query } }] },
      select: { id: true, name: true, brand: true, unitPrice: true, mrp: true, quantityInStock: true, isAvailable: true, imageUrl: true },
      take: Math.min(args.limit || 5, 20),
    })
    return { success: true, data: items.map((i) => ({ id: i.id, name: i.name, brand: i.brand, price: i.unitPrice, mrp: i.mrp, stock: i.quantityInStock, available: i.isAvailable, image: i.imageUrl })) }
  },
})

// 5. get_live_stock — check live stock for a product
registerTool({
  definition: {
    name: "get_live_stock",
    description: "Check the current live stock level for a specific product. ALWAYS call this before telling a customer about availability.",
    parameters: {
      productId: { type: "string", description: "Product ID", required: true },
    },
  },
  industries: ["retail"],
  executor: async (tenantId, args) => {
    const product = await db.inventoryItem.findFirst({
      where: { id: args.productId, tenantId },
      select: { id: true, name: true, quantityInStock: true, reservedStock: true, lowStockThreshold: true, unitPrice: true, isAvailable: true },
    })
    if (!product) return { success: false, data: null, error: "Product not found" }
    return {
      success: true,
      data: {
        id: product.id,
        name: product.name,
        quantityInStock: product.quantityInStock,
        reservedStock: product.reservedStock,
        availableStock: product.quantityInStock - product.reservedStock,
        isLowStock: product.quantityInStock <= product.lowStockThreshold,
        price: product.unitPrice,
        available: product.isAvailable,
      },
    }
  },
})

// 6. create_order — create a POS order (retail)
registerTool({
  definition: {
    name: "create_order",
    description: "Create a POS order for a customer. ONLY call after the customer explicitly confirms the order. Requires items + paymentMode.",
    parameters: {
      items: { type: "array", description: "Array of {productId, quantity}", required: true },
      paymentMode: { type: "string", description: "Payment method", enum: ["cash", "upi", "khaata"], required: true },
      customerPhone: { type: "string", description: "Customer phone (optional)" },
      customerName: { type: "string", description: "Customer name (optional)" },
    },
    mutates: true, // creates an order — requires user confirmation
  },
  industries: ["retail"],
  executor: async (tenantId, args) => {
    try {
      const { recordKiranaSale } = await import("./kirana-inventory")
      const { createCheckout } = await import("./kirana-checkout")
      const { createCustomerOrderPayment } = await import("./razorpay-service")

      // 1. Record the sale (creates OrderEvent + deducts stock)
      const sale = await recordKiranaSale(
        tenantId,
        args.items.map((i: any) => ({ productId: i.productId, quantity: Number(i.quantity) })),
        args.paymentMode || "cash",
        { customerPhone: args.customerPhone, customerName: args.customerName },
      )

      // 2. ALSO create a UniversalInvoice so the order appears in the
      // dashboard "Bills" tab (this is the fix for the user's bug — chatbot
      // orders were only in OrderEvent, not in UniversalInvoice).
      let invoiceNumber = sale.invoiceNumber
      let universalInvoiceId: string | undefined
      let paymentUrl: string | undefined
      try {
        // Fetch product details for the invoice line items
        const products = await db.inventoryItem.findMany({
          where: { id: { in: args.items.map((i: any) => i.productId) } },
          select: { id: true, name: true, unitPrice: true, unitOfMeasure: true, gstRate: true, hsnCode: true },
        })
        const checkoutResult = await createCheckout(tenantId, {
          source: "walk_in", // chatbot orders are treated as walk_in for billing
          customerName: args.customerName || "Chatbot Customer",
          customerPhone: args.customerPhone,
          items: args.items.map((i: any) => {
            const p = products.find((pr) => pr.id === i.productId)
            return {
              productId: i.productId,
              name: p?.name || "Product",
              quantity: Number(i.quantity),
              unitPrice: p?.unitPrice || 0,
              unitOfMeasure: p?.unitOfMeasure || "pcs",
              gstRate: p?.gstRate || 0,
              hsnCode: p?.hsnCode,
            }
          }),
          paymentMethod: args.paymentMode || "upi",
        })
        invoiceNumber = checkoutResult.invoiceNumber
        universalInvoiceId = checkoutResult.invoiceId
      } catch (invErr) {
        console.error("[tool-registry] create_order: UniversalInvoice creation failed (non-critical):", invErr)
        // Continue — the OrderEvent was already created, so the order is recorded
      }

      // 3. Create a Razorpay payment link if payment is UPI/card (not cash/khaata)
      if (args.paymentMode === "upi" || args.paymentMode === "card") {
        try {
          const paymentResult = await createCustomerOrderPayment({
            tenantId,
            orderEventId: sale.orderEventId,
            universalInvoiceId,
            invoiceNumber,
            amount: sale.totalAmount,
            customerName: args.customerName,
            customerPhone: args.customerPhone,
            source: "chatbot",
          })
          if (paymentResult.success && paymentResult.paymentUrl) {
            paymentUrl = paymentResult.paymentUrl
          }
        } catch (payErr) {
          console.error("[tool-registry] create_order: Razorpay payment link failed (non-critical):", payErr)
        }
      }

      // ─── Send push notification to the merchant ──────────────────────────
      try {
        const { sendPushNotification, logNotification } = await import("./push-service")
        await sendPushNotification(tenantId, {
          title: "🔔 New Order!",
          body: `₹${sale.totalAmount} from ${args.customerName || "Customer"} — Invoice ${invoiceNumber}`,
          tag: "order_placed",
          url: "/dashboard",
        })
        await logNotification(tenantId, "order_placed", "New Order!", `₹${sale.totalAmount} from ${args.customerName || "Customer"} — Invoice ${invoiceNumber}`, undefined, "/dashboard")
      } catch (pushErr) {
        console.error("[tool-registry] Push notification failed (non-critical):", pushErr)
      }

      return {
        success: true,
        data: {
          invoiceNumber,
          totalAmount: sale.totalAmount,
          paymentUrl,
          universalInvoiceId,
        },
      }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message }
    }
  },
})

// ─── Restaurant tools ────────────────────────────────────────────────────────

// 7. search_menu — search restaurant menu items
registerTool({
  definition: {
    name: "search_menu",
    description: "Search the restaurant's menu for dishes. Returns name, price, veg/non-veg, availability, and category.",
    parameters: {
      query: { type: "string", description: "Dish name or category to search for", required: true },
    },
  },
  industries: ["restaurant"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const items = await db.restMenuItem.findMany({
      where: { tenantId, OR: [{ name: { contains: query } }, { category: { contains: query } }] },
      select: { id: true, name: true, price: true, isVeg: true, isAvailable: true, category: true, description: true, isSpecial: true },
      take: 10,
    })
    return {
      success: true,
      data: items.map((i) => ({ id: i.id, name: i.name, price: i.price, veg: i.isVeg, available: i.isAvailable, category: i.category, special: i.isSpecial, description: i.description })),
    }
  },
})

// 8. get_todays_specials — get today's special dishes
registerTool({
  definition: {
    name: "get_todays_specials",
    description: "Get today's special dishes at the restaurant.",
    parameters: {},
  },
  industries: ["restaurant"],
  executor: async (tenantId) => {
    const today = new Date()
    const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate())
    const endOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999)
    const specials = await db.restDailySpecial.findMany({
      where: { tenantId, isActive: true, availableDate: { gte: startOfDay, lte: endOfDay } },
      select: { specialName: true, description: true, price: true, isLunch: true, isDinner: true },
    })
    return { success: true, data: specials }
  },
})

// 9. create_reservation — create a restaurant table reservation
registerTool({
  definition: {
    name: "create_reservation",
    description: "Create a table reservation. ONLY call after the customer confirms.",
    parameters: {
      customerName: { type: "string", description: "Customer name", required: true },
      customerPhone: { type: "string", description: "Customer phone", required: true },
      partySize: { type: "number", description: "Number of people", required: true },
      reservationTime: { type: "string", description: "ISO date-time for the reservation", required: true },
      notes: { type: "string", description: "Special requests (optional)" },
    },
    mutates: true, // creates a reservation — requires user confirmation
  },
  industries: ["restaurant"],
  executor: async (tenantId, args) => {
    const reservation = await db.restReservation.create({
      data: {
        tenantId,
        customerName: args.customerName,
        customerPhone: args.customerPhone,
        partySize: Number(args.partySize),
        scheduledAt: new Date(args.reservationTime),
        status: "confirmed",
        source: "whatsapp",
        notes: args.notes || null,
      },
    })
    return { success: true, data: { id: reservation.id, status: reservation.status } }
  },
})

// ─── Medical store tools ────────────────────────────────────────────────────

// 10. search_drugs — search medicine/drug catalog
registerTool({
  definition: {
    name: "search_drugs",
    description: "Search the pharmacy's drug catalog. Returns name, strength, price, stock, schedule, and whether prescription is required.",
    parameters: {
      query: { type: "string", description: "Drug name or generic name to search", required: true },
    },
  },
  industries: ["medical_store"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const drugs = await db.medDrug.findMany({
      where: { tenantId, OR: [{ name: { contains: query } }, { genericName: { contains: query } }] },
      select: { id: true, name: true, genericName: true, strength: true, price: true, stockQuantity: true, isAvailable: true, schedule: true, requiresPrescription: true, form: true },
      take: 10,
    })
    return {
      success: true,
      data: drugs.map((d) => ({ id: d.id, name: d.name, genericName: d.genericName, strength: d.strength, price: d.price, stock: d.stockQuantity, available: d.isAvailable, schedule: d.schedule, prescriptionRequired: d.requiresPrescription, form: d.form })),
    }
  },
})

// ─── Electronics tools ──────────────────────────────────────────────────────

// 11. search_products_electronics — search electronics catalog
registerTool({
  definition: {
    name: "search_electronics",
    description: "Search the electronics store's product catalog. Returns name, brand, price, warranty, and availability.",
    parameters: {
      query: { type: "string", description: "Product name or brand to search", required: true },
    },
  },
  industries: ["electronics"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const products = await db.elecProduct.findMany({
      where: { tenantId, OR: [{ name: { contains: query } }, { brand: { contains: query } }] },
      select: { id: true, name: true, brand: true, model: true, price: true, isAvailable: true, warrantyMonths: true },
      take: 10,
    })
    return {
      success: true,
      data: products.map((p) => ({ id: p.id, name: p.name, brand: p.brand, model: p.model, price: p.price, available: p.isAvailable, warrantyMonths: p.warrantyMonths })),
    }
  },
})

// ─── Real estate tools ───────────────────────────────────────────────────────

// 12. search_properties — search real estate properties
registerTool({
  definition: {
    name: "search_properties",
    description: "Search available properties. Returns name, type, price, location, and configuration.",
    parameters: {
      query: { type: "string", description: "Property name, type, or location to search", required: true },
    },
  },
  industries: ["real_estate"],
  executor: async (tenantId, args) => {
    const query = String(args.query || "").trim()
    if (!query) return { success: false, data: null, error: "Query is required" }
    const properties = await db.crmProperty.findMany({
      where: { tenantId, OR: [{ title: { contains: query } }, { location: { contains: query } }, { propertyType: { contains: query } }] },
      select: { id: true, title: true, propertyType: true, price: true, location: true, configuration: true, status: true },
      take: 10,
    })
    return {
      success: true,
      data: properties.map((p) => ({ id: p.id, name: p.title, type: p.propertyType, price: p.price, location: p.location, configuration: p.configuration, status: p.status })),
    }
  },
})

// 13-20. AI tools for the real-estate chatbot (Part 8: AI property matching +
// EMI estimate + site visit + brochure + availability + project + RERA +
// lead creation). Imported from src/lib/real-estate-ai-tools.ts (top-of-file
// import) and wired into the registry below. Conditional on
// businessType === "real_estate" via the tool.industries array.
for (const tool of getRealEstateAiTools()) {
  registerTool(tool)
}

// ─── Transactional classifier ───────────────────────────────────────────────

/**
 * Classify whether a customer message is transactional (wants to take an
 * action like ordering, booking, buying) or informational (just asking).
 */
export function isTransactional(message: string): boolean {
  const lower = message.toLowerCase()
  // Transactional intent patterns
  const patterns = [
    /\bi want\b/i, /\bi need\b/i, /\bgive me\b/i, /\bget me\b/i,
    /\bbook\b/i, /\border\b/i, /\bbuy\b/i, /\bpurchase\b/i,
    /\breserve\b/i, /\bconfirm\b/i, /\byes.*order/i, /\bplace.*order/i,
    /\bpack\b/i, /\bdeliver/i, /\bsend me\b/i,
    /\bdo.*order/i, /\bcan.*order/i, /\bwant.*order/i,
    /\billa\b/i, /\bchahiye\b/i, /\bchahiya\b/i, /\bde do\b/i,
    /\bde do\b/i, /\bbook karo\b/i, /\border karo\b/i,
    /\bbook karna/i, /\border karna/i, /\b_reserve\b/i,
    /\btable.*book/i, /\breserv/i,
  ]
  return patterns.some((p) => p.test(lower))
}

/**
 * Get all tool definitions for a business type as a JSON schema
 * (for the LLM system prompt or OpenAI-style tools parameter).
 */
export function getToolSchemaForIndustry(businessType: string): string {
  const tools = getToolsForIndustry(businessType)
  return JSON.stringify(tools, null, 2)
}

// ─── Phase D — Multimodal tools (available for ALL industries) ──────────────
// These tools wrap the Z.AI VLM (glm-4v) for image understanding.
// They're registered with industries: ["*"] so ALL 3 AI agent systems
// (customer-facing, AI Copilot, ASSET Consumer AI) can use them.

import { executeMultimodalTool, MULTIMODAL_TOOLS } from "./ai-multimodal-tools"

for (const tool of MULTIMODAL_TOOLS) {
  registerTool({
    definition: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters as any,
      // Image tools are read-only EXCEPT parse_bill_to_invoice which creates a draft invoice
      mutates: tool.name === "parse_bill_to_invoice",
    },
    industries: ["*"],
    executor: async (tenantId, args) => {
      return executeMultimodalTool({ tenantId: tenantId || undefined }, tool.name, args)
    },
  })
}

// ─── Phase 2: Auto Service AI tools (industries: ["auto_service"]) ──────────
import { AUTO_AI_TOOLS, executeAutoAiTool } from "./auto-erp/auto-ai-tools"

for (const tool of AUTO_AI_TOOLS) {
  registerTool({
    definition: {
      name: tool.name,
      description: tool.description,
      parameters: tool.params as any,
    },
    industries: ["auto_service"],
    executor: async (tenantId, args) => {
      return executeAutoAiTool(tenantId || "", tool.name, args)
    },
  })
}
