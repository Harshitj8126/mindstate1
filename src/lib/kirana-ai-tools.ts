// ─────────────────────────────────────────────────────────────────────────────
// Kirana vertical — AI function-calling tools (Part 6: BizzAI)
// ─────────────────────────────────────────────────────────────────────────────
// 14 tools the AI ordering orchestrator can call to interact with the kirana
// backend: search products, look up stock + price, manage carts, place orders,
// fetch order status + invoices. Each tool returns a uniform shape
// {success, data, error?} so the AI loop can append results back to the
// conversation history.
//
// Used by kirana-ai-ordering.ts (processAiOrder) via executeTool().

import { db } from "@/lib/db"
import { lookupProduct } from "./kirana-barcode"
import {
  createCart as cartCreate,
  addToCart as cartAdd,
  updateCartItem as cartUpdate,
  removeFromCart as cartRemove,
  calculateCart as cartCalc,
} from "./kirana-cart"
import { recordKiranaSale } from "./kirana-inventory"
import { autoCreateDeliveryForOrder } from "./delivery-tracker"
import { geocodeAddress } from "./geo-helper"

// ─── Tool result shape ───────────────────────────────────────────────────────
export interface ToolResult {
  success: boolean
  data: any
  error?: string
}

// ─── Tool 1: search_products ─────────────────────────────────────────────────
export async function tool_search_products(tenantId: string, args: { query: string; limit?: number }): Promise<ToolResult> {
  const limit = Math.min(50, Math.max(1, args.limit ?? 10))
  const products = await db.inventoryItem.findMany({
    where: {
      tenantId,
      isActive: true,
      OR: [
        { name: { contains: args.query } },
        { brand: { contains: args.query } },
        { skuId: { contains: args.query } },
        { category: { contains: args.query } },
        ...(args.query.length >= 8 ? [{ barcode: args.query }] : []),
      ],
    },
    select: {
      id: true, name: true, brand: true, unitPrice: true, mrp: true,
      quantityInStock: true, reservedStock: true, unitOfMeasure: true,
      packSize: true, gstRate: true, category: true,
    },
    take: limit,
  })
  return {
    success: true,
    data: products.map((p) => ({
      ...p,
      availableStock: p.quantityInStock - p.reservedStock,
    })),
  }
}

// ─── Tool 2: search_products_by_barcode ──────────────────────────────────────
export async function tool_search_products_by_barcode(tenantId: string, args: { code: string }): Promise<ToolResult> {
  const product = await lookupProduct(tenantId, args.code)
  if (!product) {
    return { success: false, data: null, error: `No product found for code "${args.code}"` }
  }
  return { success: true, data: product }
}

// ─── Tool 3: get_live_stock ──────────────────────────────────────────────────
export async function tool_get_live_stock(tenantId: string, args: { productId: string }): Promise<ToolResult> {
  const product = await db.inventoryItem.findFirst({
    where: { tenantId, id: args.productId, isActive: true },
    select: {
      id: true, name: true, quantityInStock: true, reservedStock: true,
      unitOfMeasure: true, reorderLevel: true,
    },
  })
  if (!product) {
    return { success: false, data: null, error: `Product ${args.productId} not found` }
  }
  return {
    success: true,
    data: {
      ...product,
      availableStock: product.quantityInStock - product.reservedStock,
      isLowStock: product.quantityInStock <= product.reorderLevel,
    },
  }
}

// ─── Tool 4: get_price ───────────────────────────────────────────────────────
export async function tool_get_price(tenantId: string, args: { productId: string }): Promise<ToolResult> {
  const product = await db.inventoryItem.findFirst({
    where: { tenantId, id: args.productId, isActive: true },
    select: { id: true, name: true, unitPrice: true, mrp: true, gstRate: true, packSize: true, unitOfMeasure: true },
  })
  if (!product) {
    return { success: false, data: null, error: `Product ${args.productId} not found` }
  }
  return { success: true, data: product }
}

// ─── Tool 5: get_customer ────────────────────────────────────────────────────
export async function tool_get_customer(tenantId: string, args: { phone?: string; customerId?: string }): Promise<ToolResult> {
  const where: any = { tenantId }
  if (args.customerId) where.id = args.customerId
  else if (args.phone) where.phone = args.phone
  else return { success: false, data: null, error: "Provide phone or customerId" }

  const customer = await db.customer.findFirst({
    where,
    select: {
      id: true, name: true, phone: true, segment: true,
      totalSpent: true, totalOrders: true, khaataBalance: true,
      creditLimit: true, loyaltyTier: true, loyaltyPointsBalance: true,
      lastVisitAt: true,
    },
  })
  if (!customer) {
    return { success: false, data: null, error: "Customer not found" }
  }
  return { success: true, data: customer }
}

// ─── Tool 6: get_customer_dues ───────────────────────────────────────────────
export async function tool_get_customer_dues(tenantId: string, args: { phone?: string; customerId?: string }): Promise<ToolResult> {
  const r = await tool_get_customer(tenantId, args)
  if (!r.success) return r
  return {
    success: true,
    data: {
      customerId: r.data.id,
      name: r.data.name,
      phone: r.data.phone,
      khaataBalance: r.data.khaataBalance,
      creditLimit: r.data.creditLimit,
      availableCredit: r.data.creditLimit > 0 ? Math.max(0, r.data.creditLimit - r.data.khaataBalance) : 0,
    },
  }
}

// ─── Tool 7: create_cart ─────────────────────────────────────────────────────
export async function tool_create_cart(tenantId: string, args: {
  customerPhone?: string
  customerName?: string
  sessionId?: string
  aiConversationId?: string
}): Promise<ToolResult> {
  const cart = await cartCreate({
    tenantId,
    customerPhone: args.customerPhone,
    customerName: args.customerName,
    sessionId: args.sessionId,
    aiConversationId: args.aiConversationId,
  })
  return { success: true, data: { cartId: cart.id, totalAmount: cart.totalAmount, items: cart.items } }
}

// ─── Tool 8: add_to_cart ─────────────────────────────────────────────────────
export async function tool_add_to_cart(tenantId: string, args: {
  cartId: string
  productId: string
  quantity: number
  unitPriceOverride?: number
}): Promise<ToolResult> {
  try {
    const cart = await cartAdd(args)
    return {
      success: true,
      data: {
        cartId: cart.id,
        itemsCount: cart.items.length,
        totalAmount: cart.totalAmount,
        items: cart.items,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err.message }
  }
}

// ─── Tool 9: update_cart_item ────────────────────────────────────────────────
export async function tool_update_cart_item(tenantId: string, args: {
  cartId: string
  productId: string
  newQuantity: number
}): Promise<ToolResult> {
  try {
    const cart = await cartUpdate(args.cartId, args.productId, args.newQuantity)
    return {
      success: true,
      data: {
        cartId: cart.id,
        itemsCount: cart.items.length,
        totalAmount: cart.totalAmount,
        items: cart.items,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err.message }
  }
}

// ─── Tool 10: remove_from_cart ───────────────────────────────────────────────
export async function tool_remove_from_cart(tenantId: string, args: {
  cartId: string
  productId: string
}): Promise<ToolResult> {
  try {
    const cart = await cartRemove(args.cartId, args.productId)
    return {
      success: true,
      data: {
        cartId: cart.id,
        itemsCount: cart.items.length,
        totalAmount: cart.totalAmount,
        items: cart.items,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err.message }
  }
}

// ─── Tool 11: calculate_cart ─────────────────────────────────────────────────
export async function tool_calculate_cart(tenantId: string, args: { cartId: string }): Promise<ToolResult> {
  try {
    const cart = await cartCalc(args.cartId)
    return {
      success: true,
      data: {
        cartId: cart.id,
        status: cart.status,
        subtotal: cart.subtotal,
        taxAmount: cart.taxAmount,
        totalAmount: cart.totalAmount,
        items: cart.items,
        expiresAt: cart.expiresAt,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: err.message }
  }
}

// ─── Tool 12: confirm_order ──────────────────────────────────────────────────
export async function tool_confirm_order(tenantId: string, args: {
  cartId: string
  paymentMode: "cash" | "upi" | "card" | "khaata" | "split" | "bank_transfer"
  paidAmount?: number
  creditApplied?: number
  discountAmount?: number
  upiReference?: string
  changeReturned?: number
  previousDueAmount?: number
}): Promise<ToolResult> {
  // ─── CRITICAL: revalidate stock for every item before checkout ──────────
  // (recordKiranaSale also revalidates inside its transaction, but we do an
  // explicit pass here so we can give the AI a useful error before the
  // transaction rolls back.)
  try {
    const cart = await cartCalc(args.cartId)
    for (const item of cart.items) {
      const stock = await tool_get_live_stock(tenantId, { productId: item.productId })
      if (!stock.success) {
        return { success: false, data: null, error: `Stock check failed for ${item.name}: ${stock.error}` }
      }
      if ((stock.data.availableStock as number) < item.quantity) {
        return {
          success: false,
          data: null,
          error: `Insufficient stock for "${item.name}": only ${stock.data.availableStock} available (cart has ${item.quantity}). Ask the customer to reduce quantity.`,
        }
      }
    }

    const { checkoutCart } = await import("./kirana-cart")
    const result = await checkoutCart(args.cartId, {
      paymentMode: args.paymentMode,
      paidAmount: args.paidAmount,
      creditApplied: args.creditApplied,
      discountAmount: args.discountAmount,
      upiReference: args.upiReference,
      changeReturned: args.changeReturned,
      previousDueAmount: args.previousDueAmount,
    })
    return { success: true, data: result }
  } catch (err: any) {
    return { success: false, data: null, error: err.message }
  }
}

// ─── Tool 13: get_order_status ───────────────────────────────────────────────
export async function tool_get_order_status(tenantId: string, args: { invoiceNumber?: string; orderId?: string }): Promise<ToolResult> {
  const where: any = { tenantId }
  if (args.orderId) where.id = args.orderId
  else if (args.invoiceNumber) where.invoiceNumber = args.invoiceNumber
  else return { success: false, data: null, error: "Provide orderId or invoiceNumber" }

  const order = await db.orderEvent.findFirst({
    where,
    select: {
      id: true, invoiceNumber: true, customerName: true, customerPhone: true,
      totalAmount: true, paidAmount: true, creditApplied: true,
      paymentMode: true, paymentStatus: true, orderState: true,
      hasReturns: true, returnedAmount: true, status: true, createdAt: true,
    },
  })
  if (!order) {
    return { success: false, data: null, error: "Order not found" }
  }
  return { success: true, data: order }
}

// ─── Tool 14: get_invoice ────────────────────────────────────────────────────
export async function tool_get_invoice(tenantId: string, args: { invoiceNumber?: string; orderId?: string }): Promise<ToolResult> {
  const status = await tool_get_order_status(tenantId, args)
  if (!status.success) return status
  try {
    const { generateInvoicePdf } = await import("./kirana-invoice")
    const pdf = await generateInvoicePdf(tenantId, status.data.id)
    return {
      success: true,
      data: {
        invoiceId: pdf.invoiceId,
        invoiceNumber: pdf.invoiceNumber,
        fileName: pdf.fileName,
        generatedAt: pdf.generatedAt,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: `Invoice generation failed: ${err.message}` }
  }
}

// ─── Tool 15: request_delivery (Porter Enterprise) ──────────────────────────
// Triggers a Porter delivery request for a confirmed order. The customer's
// drop address is geocoded (if only text is provided) and the store's lat/lng
// (from StoreDirectory) is used as the pickup. Returns the Porter order id,
// fare, pickup ETA (rider → store) and drop ETA (store → customer).
export async function tool_request_delivery(tenantId: string, args: {
  invoiceNumber: string
  dropAddress: string
  dropLat?: number
  dropLng?: number
  customerName?: string
  customerPhone?: string
  vehicleType?: "two_wheeler" | "three_wheeler" | "tempo"
  packageInstructions?: string
}): Promise<ToolResult> {
  // 1. Validate the order exists + is completed
  const order = await db.orderEvent.findFirst({
    where: { tenantId, invoiceNumber: args.invoiceNumber },
    select: { id: true, invoiceNumber: true, customerName: true, customerPhone: true, orderState: true, status: true },
  })
  if (!order) {
    return { success: false, data: null, error: `Order ${args.invoiceNumber} not found` }
  }
  if (order.orderState !== "completed" && order.status !== "completed") {
    return { success: false, data: null, error: `Order ${args.invoiceNumber} is not yet completed (state: ${order.orderState}). Confirm the order first.` }
  }

  // 2. Lookup the store's pickup coordinates
  const store = await db.storeDirectory.findFirst({
    where: { tenantId },
    select: { name: true, address: true, phone: true, latitude: true, longitude: true, city: true },
  })
  if (!store?.latitude || !store?.longitude) {
    return {
      success: false,
      data: null,
      error: "Store location not configured. The store owner must set latitude/longitude in the Discovery panel before deliveries can be requested.",
    }
  }

  // 3. Geocode the drop address if coordinates weren't provided
  let dropLat = args.dropLat
  let dropLng = args.dropLng
  let dropAddress = args.dropAddress
  if ((dropLat == null || dropLng == null) && args.dropAddress) {
    const geo = await geocodeAddress(args.dropAddress, store.city || undefined)
    if (!geo) {
      return {
        success: false,
        data: null,
        error: `Could not find coordinates for the address "${args.dropAddress}". Ask the customer for a more specific address (landmark, area, pin code) or for their exact location.`,
      }
    }
    dropLat = geo.lat
    dropLng = geo.lng
    dropAddress = geo.displayName || args.dropAddress
  }
  if (dropLat == null || dropLng == null) {
    return { success: false, data: null, error: "Drop coordinates (dropLat, dropLng) or a dropAddress are required." }
  }

  // 4. Create the Porter delivery
  try {
    const delivery = await autoCreateDeliveryForOrder({
      tenantId,
      orderInvoiceNumber: order.invoiceNumber || args.invoiceNumber,
      orderEventId: order.id,
      customerName: args.customerName || order.customerName,
      customerPhone: args.customerPhone || order.customerPhone,
      dropAddress,
      dropLat,
      dropLng,
      storeLat: store.latitude,
      storeLng: store.longitude,
      storeAddress: store.address || undefined,
      storeName: store.name,
      storePhone: store.phone || undefined,
      vehicleType: args.vehicleType,
      packageInstructions: args.packageInstructions,
    })

    if (!delivery) {
      return { success: false, data: null, error: "Failed to create Porter delivery. Please try again." }
    }

    return {
      success: true,
      data: {
        deliveryId: delivery.id,
        porterOrderId: delivery.porterOrderId,
        status: delivery.status,
        vehicleType: delivery.vehicleType,
        fare: delivery.fare,
        pickupEta: delivery.pickupEta,
        dropEta: delivery.eta,
        riderName: delivery.riderName,
        riderPhone: delivery.riderPhone,
        trackingUrl: delivery.trackingUrl,
      },
    }
  } catch (err: any) {
    return { success: false, data: null, error: `Porter delivery failed: ${err.message}` }
  }
}

// ─── Tool 16: track_delivery ────────────────────────────────────────────────
// Returns the live tracking info for a delivery associated with an invoice.
export async function tool_track_delivery(tenantId: string, args: { invoiceNumber?: string; deliveryId?: string }): Promise<ToolResult> {
  let delivery: any = null
  if (args.deliveryId) {
    const { trackDelivery } = await import("./delivery-tracker")
    delivery = await trackDelivery(args.deliveryId)
  } else if (args.invoiceNumber) {
    const { getDeliveryByInvoice } = await import("./delivery-tracker")
    delivery = await getDeliveryByInvoice(tenantId, args.invoiceNumber)
    if (delivery) {
      const { trackDelivery } = await import("./delivery-tracker")
      delivery = await trackDelivery(delivery.id)
    }
  } else {
    return { success: false, data: null, error: "Provide invoiceNumber or deliveryId" }
  }

  if (!delivery) {
    return { success: false, data: null, error: "No delivery found" }
  }
  return {
    success: true,
    data: {
      deliveryId: delivery.id,
      porterOrderId: delivery.porterOrderId,
      status: delivery.status,
      riderName: delivery.riderName,
      riderPhone: delivery.riderPhone,
      riderLat: delivery.riderLat,
      riderLng: delivery.riderLng,
      pickupEta: delivery.pickupEta,
      dropEta: delivery.eta,
      pickedUpAt: delivery.pickedUpAt,
      deliveredAt: delivery.deliveredAt,
    },
  }
}

// ─── Dispatcher ──────────────────────────────────────────────────────────────
export type ToolName =
  | "search_products"
  | "search_products_by_barcode"
  | "get_live_stock"
  | "get_price"
  | "get_customer"
  | "get_customer_dues"
  | "create_cart"
  | "add_to_cart"
  | "update_cart_item"
  | "remove_from_cart"
  | "calculate_cart"
  | "confirm_order"
  | "get_order_status"
  | "get_invoice"
  | "request_delivery"
  | "track_delivery"

export async function executeTool(
  tenantId: string,
  toolName: ToolName,
  args: any
): Promise<ToolResult> {
  switch (toolName) {
    case "search_products":
      return tool_search_products(tenantId, args)
    case "search_products_by_barcode":
      return tool_search_products_by_barcode(tenantId, args)
    case "get_live_stock":
      return tool_get_live_stock(tenantId, args)
    case "get_price":
      return tool_get_price(tenantId, args)
    case "get_customer":
      return tool_get_customer(tenantId, args)
    case "get_customer_dues":
      return tool_get_customer_dues(tenantId, args)
    case "create_cart":
      return tool_create_cart(tenantId, args)
    case "add_to_cart":
      return tool_add_to_cart(tenantId, args)
    case "update_cart_item":
      return tool_update_cart_item(tenantId, args)
    case "remove_from_cart":
      return tool_remove_from_cart(tenantId, args)
    case "calculate_cart":
      return tool_calculate_cart(tenantId, args)
    case "confirm_order":
      return tool_confirm_order(tenantId, args)
    case "get_order_status":
      return tool_get_order_status(tenantId, args)
    case "get_invoice":
      return tool_get_invoice(tenantId, args)
    case "request_delivery":
      return tool_request_delivery(tenantId, args)
    case "track_delivery":
      return tool_track_delivery(tenantId, args)
    default:
      return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  }
}

// ─── Tool definitions (for the AI system prompt) ─────────────────────────────
export interface ToolDefinition {
  name: ToolName
  description: string
  argsDescription: string
}

export function getToolDefinitions(): ToolDefinition[] {
  return [
    {
      name: "search_products",
      description: "Search products by name, brand, SKU, or category. Returns a list with prices + stock.",
      argsDescription: '{"query": string, "limit"?: number}',
    },
    {
      name: "search_products_by_barcode",
      description: "Look up a single product by its barcode, SKU id, or name (first match).",
      argsDescription: '{"code": string}',
    },
    {
      name: "get_live_stock",
      description: "Get the CURRENT live stock for a product. ALWAYS call this before confirming an order — stock is volatile and may have changed since the last turn.",
      argsDescription: '{"productId": string}',
    },
    {
      name: "get_price",
      description: "Get the current selling price (and MRP, GST rate) for a product.",
      argsDescription: '{"productId": string}',
    },
    {
      name: "get_customer",
      description: "Look up a customer by phone or id. Returns segment, lifetime value, khaata balance, loyalty tier.",
      argsDescription: '{"phone"?: string, "customerId"?: string}',
    },
    {
      name: "get_customer_dues",
      description: "Get a customer's outstanding khaata dues + remaining credit limit.",
      argsDescription: '{"phone"?: string, "customerId"?: string}',
    },
    {
      name: "create_cart",
      description: "Create a new empty shopping cart for a customer.",
      argsDescription: '{"customerPhone"?: string, "customerName"?: string, "sessionId"?: string, "aiConversationId"?: string}',
    },
    {
      name: "add_to_cart",
      description: "Add a product to a cart (reserves stock atomically). Returns updated cart with totals.",
      argsDescription: '{"cartId": string, "productId": string, "quantity": number, "unitPriceOverride"?: number}',
    },
    {
      name: "update_cart_item",
      description: "Change the quantity of an item in the cart (set to 0 to remove).",
      argsDescription: '{"cartId": string, "productId": string, "newQuantity": number}',
    },
    {
      name: "remove_from_cart",
      description: "Remove a product from the cart and release its stock reservation.",
      argsDescription: '{"cartId": string, "productId": string}',
    },
    {
      name: "calculate_cart",
      description: "Get the current totals (subtotal, tax, total) + items in a cart.",
      argsDescription: '{"cartId": string}',
    },
    {
      name: "confirm_order",
      description: "Convert a cart into a confirmed OrderEvent (invoice). REVALIDATES stock first — will fail if any item is now out of stock.",
      argsDescription: '{"cartId": string, "paymentMode": "cash|upi|card|khaata|split|bank_transfer", "paidAmount"?: number, "creditApplied"?: number, "discountAmount"?: number, "upiReference"?: string}',
    },
    {
      name: "get_order_status",
      description: "Get the status of a previously-placed order by invoice number or order id.",
      argsDescription: '{"invoiceNumber"?: string, "orderId"?: string}',
    },
    {
      name: "get_invoice",
      description: "Generate (or fetch) a PDF invoice for an order. Returns the file name.",
      argsDescription: '{"invoiceNumber"?: string, "orderId"?: string}',
    },
    {
      name: "request_delivery",
      description: "Request a Porter delivery rider for a CONFIRMED order. The store is the pickup, the customer's address is the drop. Returns the Porter order id, fare, pickup ETA (rider → store, minutes) and drop ETA (store → customer, minutes). Call this AFTER confirm_order if the customer wants home delivery. Vehicle type defaults to two_wheeler.",
      argsDescription: '{"invoiceNumber": string, "dropAddress": string, "dropLat"?: number, "dropLng"?: number, "customerName"?: string, "customerPhone"?: string, "vehicleType"?: "two_wheeler|three_wheeler|tempo", "packageInstructions"?: string}',
    },
    {
      name: "track_delivery",
      description: "Get the live tracking info (rider location, ETA, status) for a delivery associated with an order.",
      argsDescription: '{"invoiceNumber"?: string, "deliveryId"?: string}',
    },
  ]
}
