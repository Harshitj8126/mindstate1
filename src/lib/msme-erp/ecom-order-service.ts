// ecom-order-service.ts — ASSET order intake for MSME e-commerce.
// MSME ERP Phase 3.

import { db } from "../db"

export async function createEcomOrder(tenantId: string, input: {
  consumerId?: string; customerName: string; customerPhone: string; customerEmail?: string; customerAddress?: string; customerCity?: string; customerState?: string; customerPincode?: string;
  orderType?: string; items: Array<{ listingId: string; qty: number }>; bookingChannel?: string; paymentMethod?: string
}) {
  // Validate each listing is active + available.
  const listingIds = input.items.map(i => i.listingId)
  const listings = await db.msmeEcomListing.findMany({ where: { id: { in: listingIds }, tenantId, status: "active", isAvailable: true } })
  if (listings.length !== input.items.length) throw new Error("Some listings are not active or available")

  // Compute totals.
  let subtotal = 0, taxAmount = 0
  const itemsJson = input.items.map(item => {
    const listing = listings.find(l => l.id === item.listingId)!
    const lineTotal = item.qty * listing.price
    subtotal += lineTotal
    // Tax is simplified — use 12% as default.
    taxAmount += lineTotal * 0.12
    return { listingId: item.listingId, name: listing.title, qty: item.qty, unitPrice: listing.price, lineTotal }
  })

  const grandTotal = subtotal + taxAmount
  const orderCount = await db.msmeEcomOrder.count({ where: { tenantId } })
  const orderNumber = `EO-${String(orderCount + 1).padStart(5, "0")}`

  const order = await db.msmeEcomOrder.create({
    data: {
      tenantId, orderNumber,
      consumerId: input.consumerId || null,
      customerName: input.customerName, customerPhone: input.customerPhone, customerEmail: input.customerEmail || null,
      customerAddress: input.customerAddress || null, customerCity: input.customerCity || null,
      customerState: input.customerState || null, customerPincode: input.customerPincode || null,
      orderType: input.orderType || "b2c",
      itemsJson: JSON.stringify(itemsJson),
      subtotal, taxAmount, grandTotal,
      paymentMethod: input.paymentMethod || null,
      bookingChannel: input.bookingChannel || "asset_app",
      orderItems: { create: itemsJson.map(it => ({ tenantId, listingId: it.listingId, name: it.name, qty: it.qty, unitPrice: it.unitPrice, lineTotal: it.lineTotal })) },
    },
  })
  return order
}

export async function confirmOrder(tenantId: string, orderId: string) {
  const order = await db.msmeEcomOrder.findFirst({ where: { id: orderId, tenantId } })
  if (!order) throw new Error("Order not found")
  if (order.fulfillmentStatus !== "pending") throw new Error("Order is not pending")

  // Create UniversalInvoice.
  const invCount = await db.universalInvoice.count({ where: { tenantId, kind: "invoice" } })
  const invoiceNumber = `EO/${new Date().getFullYear()}/${String(invCount + 1).padStart(4, "0")}`
  const invoice = await db.universalInvoice.create({
    data: {
      tenantId, invoiceNumber, kind: "invoice",
      customerName: order.customerName, customerPhone: order.customerPhone,
      subtotalProducts: order.subtotal, totalTaxable: order.subtotal,
      cgstAmount: order.taxAmount / 2, sgstAmount: order.taxAmount / 2,
      grandTotal: order.grandTotal, balanceDue: order.grandTotal,
      paymentStatus: "unpaid", status: "sent",
    },
  })
  return db.msmeEcomOrder.update({ where: { id: orderId }, data: { fulfillmentStatus: "confirmed", invoiceId: invoice.id } })
}

export async function markPacked(tenantId: string, orderId: string) {
  return db.msmeEcomOrder.update({ where: { id: orderId }, data: { fulfillmentStatus: "packed" } })
}

export async function markShipped(tenantId: string, orderId: string, input: { trackingId: string; courierPartner: string }) {
  return db.msmeEcomOrder.update({
    where: { id: orderId },
    data: { fulfillmentStatus: "shipped", shippedAt: new Date(), trackingId: input.trackingId, courierPartner: input.courierPartner, trackingUrl: `https://track.${input.courierPartner}.com/${input.trackingId}` },
  })
}

export async function markDelivered(tenantId: string, orderId: string) {
  return db.msmeEcomOrder.update({ where: { id: orderId }, data: { fulfillmentStatus: "delivered", deliveredAt: new Date() } })
}

export async function cancelOrder(tenantId: string, orderId: string, reason?: string) {
  const order = await db.msmeEcomOrder.findFirst({ where: { id: orderId, tenantId } })
  if (!order) throw new Error("Order not found")
  // Restock: create StockMovement IN for each item.
  const items = JSON.parse(order.itemsJson)
  for (const item of items) {
    if (item.listingId) {
      const listing = await db.msmeEcomListing.findUnique({ where: { id: item.listingId }, select: { productId: true } })
      if (listing?.productId) {
        const inv = await db.inventoryItem.findFirst({ where: { id: listing.productId, tenantId } })
        if (inv) {
          await db.inventoryItem.update({ where: { id: inv.id }, data: { quantityInStock: inv.quantityInStock + item.qty } })
          await db.msmeEcomListing.update({ where: { id: item.listingId }, data: { stockQty: inv.quantityInStock + item.qty, isAvailable: true } })
        }
      }
    }
  }
  return db.msmeEcomOrder.update({ where: { id: orderId }, data: { fulfillmentStatus: "cancelled" } })
}

export async function processPayment(tenantId: string, orderId: string, input: { paymentGatewayRef: string; amount?: number; paymentMethod?: string }) {
  const order = await db.msmeEcomOrder.findFirst({ where: { id: orderId, tenantId }, select: { id: true, invoiceId: true, grandTotal: true } })
  if (!order) throw new Error("Order not found")
  const amount = input.amount || order.grandTotal

  if (order.invoiceId) {
    await db.universalPayment.create({
      data: { tenantId, invoiceId: order.invoiceId, amount, method: input.paymentMethod || "upi", status: "captured", paymentDate: new Date() },
    })
  }
  return db.msmeEcomOrder.update({ where: { id: orderId }, data: { paymentStatus: "paid", paidAt: new Date(), paymentGatewayRef: input.paymentGatewayRef, paymentMethod: input.paymentMethod || "upi" } })
}

export async function getOrders(tenantId: string, filter: { fulfillmentStatus?: string; paymentStatus?: string; page?: number; pageSize?: number } = {}) {
  const where: any = { tenantId }
  if (filter.fulfillmentStatus) where.fulfillmentStatus = filter.fulfillmentStatus
  if (filter.paymentStatus) where.paymentStatus = filter.paymentStatus
  const page = filter.page || 1, pageSize = filter.pageSize || 24
  const [orders, total] = await Promise.all([
    db.msmeEcomOrder.findMany({ where, skip: (page - 1) * pageSize, take: pageSize, orderBy: { createdAt: "desc" }, include: { orderItems: true } }),
    db.msmeEcomOrder.count({ where }),
  ])
  return { orders, total, page, pageSize }
}
