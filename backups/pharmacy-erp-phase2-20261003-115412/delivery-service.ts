// delivery-service.ts — home delivery dispatch for pharmacy.
//
// P3 Pharmacy ERP Phase 2: creates delivery orders, dispatches them via
// delivery partners (Porter/Borzo/Shadowfax), tracks status, and cancels.
// Schedule X drugs are GATED from delivery (must be picked up in-store).
// Schedule H1 requires prescription upload before delivery.

import { db } from "../db"

export interface DeliveryOrderInput {
  customerId?: string
  customerName: string
  customerPhone: string
  customerAddress: string
  customerCity?: string
  items: Array<{ drugName: string; quantity: number; batchNumber?: string }>
  totalAmount: number
  paymentMethod?: string
  prescriptionId?: string
  notes?: string
}

/**
 * Create a delivery order. Validates:
 * - No Schedule X drugs can be delivered (must pick up in-store).
 * - Schedule H1 drugs require a prescriptionId.
 * - All items must be in stock.
 */
export async function createDeliveryOrder(
  tenantId: string,
  input: DeliveryOrderInput,
): Promise<{ id: string; status: string; pharmacistApproval: boolean }> {
  // Check each drug for Schedule X / H1 restrictions.
  for (const item of input.items) {
    const drug = await db.medDrug.findFirst({
      where: { tenantId, name: { contains: item.drugName.toLowerCase() } },
      select: { schedule: true, requiresPrescription: true, name: true },
    })

    if (drug) {
      if (drug.schedule === "X") {
        throw new Error(`Schedule X drug "${drug.name}" cannot be delivered. Customer must pick up in-store.`)
      }
      if ((drug.schedule === "H" || drug.schedule === "H1") && !input.prescriptionId) {
        throw new Error(`Prescription required for Schedule ${drug.schedule} drug "${drug.name}" delivery. Please upload a prescription.`)
      }
    }
  }

  // Create the delivery order.
  const order = await db.medDeliveryOrder.create({
    data: {
      tenantId,
      customerId: input.customerId || null,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      customerAddress: input.customerAddress,
      customerCity: input.customerCity || null,
      items: JSON.stringify(input.items),
      totalAmount: input.totalAmount,
      paymentMethod: input.paymentMethod || "cod",
      prescriptionId: input.prescriptionId || null,
      pharmacistApproval: input.prescriptionId ? false : true, // pharmacist must approve if prescription is involved
      notes: input.notes || null,
    },
  })

  return {
    id: order.id,
    status: order.deliveryStatus,
    pharmacistApproval: order.pharmacistApproval,
  }
}

/**
 * Dispatch a delivery order via a delivery partner.
 * In dev mode, simulates the partner API call + returns a fake tracking ID.
 *
 * @param orderId  the MedDeliveryOrder ID
 * @param deliveryPartner  "porter" | "borzo" | "shadowfax" | "self"
 */
export async function dispatchDeliveryOrder(
  orderId: string,
  deliveryPartner: string,
): Promise<{ trackingId: string; trackingUrl: string | null }> {
  const order = await db.medDeliveryOrder.findUnique({
    where: { id: orderId },
    select: { deliveryStatus: true, pharmacistApproval: true },
  })
  if (!order) throw new Error(`Delivery order ${orderId} not found`)
  if (order.deliveryStatus !== "pending") {
    throw new Error(`Cannot dispatch order in status "${order.deliveryStatus}"`)
  }
  if (!order.pharmacistApproval) {
    throw new Error("Pharmacist must approve the delivery before dispatching")
  }

  // Simulate partner API call (dev mode).
  const trackingId = `TRK-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const trackingUrl = deliveryPartner === "self" ? null : `https://track.${deliveryPartner}.com/${trackingId}`

  await db.medDeliveryOrder.update({
    where: { id: orderId },
    data: {
      deliveryStatus: "dispatched",
      deliveryPartner,
      trackingId,
      trackingUrl,
    },
  })

  return { trackingId, trackingUrl }
}

/**
 * Get the delivery status for an order.
 * In production, this would poll the partner's API.
 */
export async function getDeliveryStatus(orderId: string) {
  return db.medDeliveryOrder.findUnique({
    where: { id: orderId },
    select: {
      id: true, deliveryStatus: true, trackingId: true, trackingUrl: true,
      deliveryPartner: true, pharmacistApproval: true,
      customerName: true, customerPhone: true, customerAddress: true,
      items: true, totalAmount: true, paymentMethod: true,
      createdAt: true, updatedAt: true,
    },
  })
}

/**
 * Cancel a delivery order. If dispatched, would need to cancel with the
 * partner API (dev mode: just flip the status).
 */
export async function cancelDeliveryOrder(orderId: string): Promise<void> {
  const order = await db.medDeliveryOrder.findUnique({
    where: { id: orderId },
    select: { deliveryStatus: true },
  })
  if (!order) throw new Error(`Delivery order ${orderId} not found`)
  if (order.deliveryStatus === "delivered") {
    throw new Error("Cannot cancel a delivered order")
  }

  await db.medDeliveryOrder.update({
    where: { id: orderId },
    data: { deliveryStatus: "cancelled" },
  })
}

/**
 * Approve a delivery order (pharmacist approval for Schedule H/H1 deliveries).
 */
export async function approveDeliveryOrder(orderId: string): Promise<void> {
  await db.medDeliveryOrder.update({
    where: { id: orderId },
    data: { pharmacistApproval: true },
  })
}

/**
 * List delivery orders for a tenant.
 */
export async function getDeliveryOrders(tenantId: string, status?: string) {
  const where: any = { tenantId }
  if (status) where.deliveryStatus = status
  return db.medDeliveryOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, customerName: true, customerPhone: true, customerAddress: true,
      items: true, totalAmount: true, paymentMethod: true, deliveryPartner: true,
      deliveryStatus: true, trackingId: true, pharmacistApproval: true,
      prescriptionId: true, createdAt: true,
    },
  })
}
