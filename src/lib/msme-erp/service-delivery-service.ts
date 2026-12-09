// service-delivery-service.ts — MSME service delivery with customer signature + photos.
//
// MSME ERP Phase 2.

import { db } from "../db"

export interface ServiceDeliveryInput {
  serviceRequestId: string
  deliveredByContactId?: string
  deliveredByName: string
  deliveredAt: Date
  location?: string
  locationLat?: number
  locationLng?: number
  deliveryNotes?: string
  customerSignatureBase64?: string
  photosJson?: string  // JSON array of image URLs
}

export async function recordDelivery(tenantId: string, input: ServiceDeliveryInput) {
  // Verify the service request exists.
  const sr = await db.msmeServiceRequest.findFirst({
    where: { id: input.serviceRequestId, tenantId },
    select: { id: true, serviceId: true },
  })
  if (!sr) throw new Error(`Service request ${input.serviceRequestId} not found`)

  const delivery = await db.msmeServiceDelivery.create({
    data: {
      tenantId,
      serviceRequestId: input.serviceRequestId,
      deliveredByContactId: input.deliveredByContactId || null,
      deliveredByName: input.deliveredByName,
      deliveredAt: input.deliveredAt,
      location: input.location || null,
      locationLat: input.locationLat || null,
      locationLng: input.locationLng || null,
      deliveryNotes: input.deliveryNotes || null,
      customerSignatureBase64: input.customerSignatureBase64 || null,
      photosJson: input.photosJson || null,
      status: "delivered",
    },
  })

  // Auto-create invoice for fixed/per_session pricing models.
  let invoiceId: string | null = null
  if (sr.serviceId) {
    const service = await db.msmeService.findFirst({
      where: { id: sr.serviceId },
      select: { pricingModel: true, defaultPrice: true },
    })
    if (service && (service.pricingModel === "fixed" || service.pricingModel === "per_session")) {
      const invCount = await db.universalInvoice.count({ where: { tenantId, kind: "invoice" } })
      const invoiceNumber = `DLV/${new Date().getFullYear()}/${String(invCount + 1).padStart(4, "0")}`
      const invoice = await db.universalInvoice.create({
        data: {
          tenantId,
          invoiceNumber,
          kind: "invoice",
          customerName: "Service delivery",
          subtotalProducts: service.defaultPrice,
          totalTaxable: service.defaultPrice,
          grandTotal: service.defaultPrice,
          paidAmount: 0,
          balanceDue: service.defaultPrice,
          paymentStatus: "unpaid",
          status: "sent",
        },
      })
      invoiceId = invoice.id
      await db.msmeServiceDelivery.update({
        where: { id: delivery.id },
        data: { invoiceId },
      })
    }
  }

  return { delivery, invoiceId }
}

export async function getDeliveries(
  tenantId: string,
  filter: { serviceRequestId?: string; deliveredByContactId?: string; startDate?: Date; endDate?: Date } = {},
) {
  const where: any = { tenantId }
  if (filter.serviceRequestId) where.serviceRequestId = filter.serviceRequestId
  if (filter.deliveredByContactId) where.deliveredByContactId = filter.deliveredByContactId
  if (filter.startDate || filter.endDate) {
    where.deliveredAt = {}
    if (filter.startDate) where.deliveredAt.gte = filter.startDate
    if (filter.endDate) where.deliveredAt.lte = filter.endDate
  }
  return db.msmeServiceDelivery.findMany({
    where,
    orderBy: { deliveredAt: "desc" },
    select: {
      id: true, deliveredByName: true, deliveredAt: true,
      location: true, deliveryNotes: true, status: true, invoiceId: true,
      serviceRequest: { select: { serviceRequestId: true, title: true, customerName: true } },
    },
  })
}

export async function cancelDelivery(tenantId: string, deliveryId: string, reason?: string) {
  const delivery = await db.msmeServiceDelivery.findFirst({
    where: { id: deliveryId, tenantId },
    select: { id: true, invoiceId: true, status: true },
  })
  if (!delivery) throw new Error(`Delivery ${deliveryId} not found`)
  if (delivery.status === "cancelled") throw new Error("Already cancelled")

  // If invoice was paid, refund (Phase 3 — for now just mark cancelled).
  return db.msmeServiceDelivery.update({
    where: { id: deliveryId },
    data: { status: "cancelled", deliveryNotes: reason || null },
  })
}

export async function rescheduleDelivery(tenantId: string, deliveryId: string, newDate: Date) {
  const delivery = await db.msmeServiceDelivery.findFirst({
    where: { id: deliveryId, tenantId },
    select: {
      id: true, serviceRequestId: true, deliveredByContactId: true,
      deliveredByName: true, location: true, locationLat: true, locationLng: true,
    },
  })
  if (!delivery) throw new Error(`Delivery ${deliveryId} not found`)

  // Mark old delivery as rescheduled.
  await db.msmeServiceDelivery.update({
    where: { id: deliveryId },
    data: { status: "rescheduled" },
  })

  // Create a new delivery with the new date.
  return db.msmeServiceDelivery.create({
    data: {
      tenantId,
      serviceRequestId: delivery.serviceRequestId,
      deliveredByContactId: delivery.deliveredByContactId,
      deliveredByName: delivery.deliveredByName,
      deliveredAt: newDate,
      location: delivery.location,
      locationLat: delivery.locationLat,
      locationLng: delivery.locationLng,
      status: "delivered",
    },
  })
}
