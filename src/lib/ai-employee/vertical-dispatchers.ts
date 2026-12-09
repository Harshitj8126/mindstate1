// src/lib/ai-employee/vertical-dispatchers.ts
//
// Phase F2 gap-fix C5 — Cross-vertical dispatchers for the AI Employee
// predictive functions.
//
// These functions replace the hardcoded `db.salon*` queries in the
// predictive + responsive modules. Each dispatcher reads the tenant's
// `businessType` and queries the correct table for that vertical.
//
// For verticals that don't have the relevant table (e.g. a restaurant
// doesn't have `SalonFeedback`), the dispatcher returns an empty array —
// the predictive function handles this gracefully.
//
// See: backups/AI-EMPLOYEE-ENTERPRISE-20261008/MASTER-PROMPT.md (Phase F2)

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────

export interface UpcomingBooking {
  id: string
  tenantId: string
  customerName: string | null
  customerPhone: string | null
  scheduledAt: Date
  status: string
  bookingType: string
}

export interface StockLevel {
  id: string
  tenantId: string
  name: string
  quantity: number
  reorderLevel: number
  isLow: boolean
  productType: string
}

export interface CustomerFeedback {
  id: string
  tenantId: string
  customerName: string | null
  rating: number
  feedback: string | null
  createdAt: Date
  source: string
}

export interface CustomerLTV {
  id: string
  tenantId: string
  name: string | null
  phone: string | null
  lifetimeValue: number
  totalOrders: number
}

export interface OrderHistoryItem {
  id: string
  tenantId: string
  items: Array<{ name: string; quantity: number }>
  totalAmount: number
  createdAt: Date
  source: string
}

// ─── getUpcomingBookings ──────────────────────────────────────────────────

export async function getUpcomingBookings(tenantId: string, businessType: string): Promise<UpcomingBooking[]> {
  const now = new Date()
  const in48h = new Date(now.getTime() + 48 * 60 * 60 * 1000)
  const bookings: UpcomingBooking[] = []

  try {
    switch (businessType) {
      case "salon": {
        const appts = await db.salonAppointment.findMany({
          where: { tenantId, scheduledAt: { gte: now, lte: in48h }, status: { in: ["confirmed", "pending", "booked"] } },
          select: { id: true, tenantId: true, customerName: true, customerPhone: true, scheduledAt: true, status: true },
          take: 50,
        }).catch(() => [])
        for (const a of appts) {
          bookings.push({ id: a.id, tenantId: a.tenantId, customerName: a.customerName, customerPhone: a.customerPhone, scheduledAt: a.scheduledAt, status: a.status, bookingType: "salon_appointment" })
        }
        break
      }
      case "restaurant": {
        const reservations = await db.restReservation.findMany({
          where: { tenantId, reservationTime: { gte: now, lte: in48h }, status: { in: ["confirmed", "pending"] } },
          select: { id: true, tenantId: true, customerName: true, customerPhone: true, reservationTime: true, status: true },
          take: 50,
        }).catch(() => [])
        for (const r of reservations) {
          bookings.push({ id: r.id, tenantId: r.tenantId, customerName: r.customerName, customerPhone: r.customerPhone, scheduledAt: r.reservationTime, status: r.status, bookingType: "rest_reservation" })
        }
        break
      }
      case "real_estate": {
        const visits = await db.crmSiteVisit.findMany({
          where: { tenantId, scheduledAt: { gte: now, lte: in48h }, status: { in: ["scheduled", "confirmed"] } },
          select: { id: true, tenantId: true, visitorName: true, visitorPhone: true, scheduledAt: true, status: true },
          take: 50,
        }).catch(() => [])
        for (const v of visits) {
          bookings.push({ id: v.id, tenantId: v.tenantId, customerName: v.visitorName, customerPhone: v.visitorPhone, scheduledAt: v.scheduledAt, status: v.status, bookingType: "crm_site_visit" })
        }
        break
      }
      case "medical_store": {
        const appts = await db.clinicAppointment.findMany({
          where: { tenantId, scheduledAt: { gte: now, lte: in48h }, status: { in: ["confirmed", "pending", "booked"] } },
          select: { id: true, tenantId: true, patientName: true, patientPhone: true, scheduledAt: true, status: true },
          take: 50,
        }).catch(() => [])
        for (const a of appts) {
          bookings.push({ id: a.id, tenantId: a.tenantId, customerName: a.patientName, customerPhone: a.patientPhone, scheduledAt: a.scheduledAt, status: a.status, bookingType: "clinic_appointment" })
        }
        break
      }
      case "auto_service": {
        const bkgs = await db.autoServiceBooking.findMany({
          where: { tenantId, scheduledAt: { gte: now, lte: in48h }, status: { in: ["booked", "confirmed"] } },
          select: { id: true, tenantId: true, customerName: true, customerPhone: true, scheduledAt: true, status: true },
          take: 50,
        }).catch(() => [])
        for (const b of bkgs) {
          bookings.push({ id: b.id, tenantId: b.tenantId, customerName: b.customerName, customerPhone: b.customerPhone, scheduledAt: b.scheduledAt, status: b.status, bookingType: "auto_service_booking" })
        }
        break
      }
      default: break
    }
  } catch (err: any) {
    console.warn(`[vertical-dispatchers] getUpcomingBookings failed for ${businessType}:`, err?.message)
  }

  return bookings
}

// ─── getStockLevels ───────────────────────────────────────────────────────
//
// R4 Phase 1A bug fix: this dispatcher had 4 bugs that silently returned
// wrong data for restaurant/medical_store/electronics/msme tenants:
//   1. Restaurant fell through to InventoryItem (should query RestInventory).
//   2. Medical_store used quantityInStock + isActive (should use stockQuantity + isAvailable).
//   3. Electronics used stockQty (nonexistent — should use stockQuantity).
//   4. Msme used stockQty (nonexistent — must JOIN through inventoryItem.quantityInStock).
//
// R4 uses its own dispatchers (src/lib/r4-inventory/vertical-dispatchers.ts)
// for the richer StockFact, but this file is fixed for R5 + R7's benefit.

export async function getStockLevels(tenantId: string, businessType: string): Promise<StockLevel[]> {
  const items: StockLevel[] = []

  try {
    switch (businessType) {
      case "retail":
      case "coaching":
      case "travel":
      case "agency":
      case "services": {
        const inv = await db.inventoryItem.findMany({
          where: { tenantId, isActive: true },
          select: { id: true, tenantId: true, name: true, quantityInStock: true, lowStockThreshold: true, isAvailable: true },
          take: 200,
        }).catch(() => [])
        for (const i of inv) {
          items.push({ id: i.id, tenantId: i.tenantId, name: i.name, quantity: i.quantityInStock, reorderLevel: i.lowStockThreshold, isLow: i.quantityInStock <= i.lowStockThreshold, productType: "inventory_item" })
        }
        break
      }
      case "restaurant": {
        // Bug fix: restaurant uses RestInventory (currentStock + reorderPoint), not InventoryItem
        const inv = await (db as any).restInventory?.findMany({
          where: { tenantId },
          select: { id: true, tenantId: true, name: true, currentStock: true, reorderPoint: true },
          take: 200,
        }).catch(() => [])
        for (const i of (inv as any[]) || []) {
          items.push({
            id: i.id, tenantId: i.tenantId, name: i.name,
            quantity: i.currentStock, reorderLevel: i.reorderPoint,
            isLow: i.currentStock <= i.reorderPoint,
            productType: "rest_inventory",
          })
        }
        break
      }
      case "salon": {
        const products = await db.salonProduct.findMany({
          where: { tenantId, isActive: true },
          select: { id: true, tenantId: true, name: true, quantity: true, lowStockThreshold: true },
          take: 200,
        }).catch(() => [])
        // Bug fix: salon uses lowStockThreshold (not reorderLevel — salon has no reorderLevel field)
        for (const p of products) {
          items.push({
            id: p.id, tenantId: p.tenantId, name: p.name,
            quantity: p.quantity, reorderLevel: p.lowStockThreshold,
            isLow: p.quantity <= p.lowStockThreshold,
            productType: "salon_product",
          })
        }
        break
      }
      case "medical_store": {
        // Bug fix: medical_store uses stockQuantity + isAvailable (NOT quantityInStock + isActive)
        const drugs = await db.medDrug.findMany({
          where: { tenantId, isAvailable: true },
          select: { id: true, tenantId: true, name: true, stockQuantity: true, reorderLevel: true },
          take: 200,
        }).catch(() => [])
        for (const d of drugs) {
          items.push({
            id: d.id, tenantId: d.tenantId, name: d.name,
            quantity: d.stockQuantity, reorderLevel: d.reorderLevel,
            isLow: d.stockQuantity <= d.reorderLevel,
            productType: "med_drug",
          })
        }
        break
      }
      case "electronics": {
        // Bug fix: electronics uses stockQuantity (NOT stockQty — that field doesn't exist)
        const products = await (db as any).elecProduct?.findMany({
          where: { tenantId, isAvailable: true, isActive: true },
          select: { id: true, tenantId: true, name: true, stockQuantity: true, reorderLevel: true },
          take: 200,
        }).catch(() => [])
        for (const p of (products as any[]) || []) {
          items.push({
            id: p.id, tenantId: p.tenantId, name: p.name,
            quantity: p.stockQuantity, reorderLevel: p.reorderLevel,
            isLow: p.stockQuantity <= p.reorderLevel,
            productType: "elec_product",
          })
        }
        break
      }
      case "msme": {
        // Bug fix: MsmeProduct has NO stockQty field — must JOIN through inventoryItem.quantityInStock
        // Skip MsmeProducts with null inventoryItemId (service products have no stock)
        const products = await db.msmeProduct.findMany({
          where: { tenantId, isActive: true, inventoryItemId: { not: null } },
          select: {
            id: true, tenantId: true, name: true, reorderLevel: true,
            inventoryItem: { select: { quantityInStock: true } },
          },
          take: 200,
        }).catch(() => [])
        for (const p of products) {
          if (!p.inventoryItem) continue // defensive — skip if JOIN returned null
          const qty = p.inventoryItem.quantityInStock || 0
          const reorder = p.reorderLevel || 10
          items.push({
            id: p.id, tenantId: p.tenantId, name: p.name,
            quantity: qty, reorderLevel: reorder,
            isLow: qty <= reorder,
            productType: "msme_product",
          })
        }
        break
      }
      default: break
    }
  } catch (err: any) {
    console.warn(`[vertical-dispatchers] getStockLevels failed for ${businessType}:`, err?.message)
  }

  return items
}

// ─── getCustomerFeedback ──────────────────────────────────────────────────

export async function getCustomerFeedback(tenantId: string, businessType: string, days = 30): Promise<CustomerFeedback[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const feedback: CustomerFeedback[] = []

  try {
    switch (businessType) {
      case "salon": {
        const reviews = await db.salonFeedback.findMany({
          where: { tenantId, createdAt: { gte: since } },
          select: { id: true, tenantId: true, customerName: true, rating: true, feedback: true, createdAt: true },
          take: 100,
        }).catch(() => [])
        for (const r of reviews) {
          feedback.push({ id: r.id, tenantId: r.tenantId, customerName: r.customerName, rating: r.rating, feedback: r.feedback, createdAt: r.createdAt, source: "salon_feedback" })
        }
        break
      }
      case "restaurant": {
        const reviews = await db.restFeedback.findMany({
          where: { tenantId, createdAt: { gte: since } },
          select: { id: true, tenantId: true, rating: true, comments: true, createdAt: true, sentimentLabel: true },
          take: 100,
        }).catch(() => [])
        for (const r of reviews) {
          feedback.push({ id: r.id, tenantId: r.tenantId, customerName: null, rating: r.rating, feedback: r.comments, createdAt: r.createdAt, source: "rest_feedback" })
        }
        break
      }
      case "electronics": {
        const reviews = await db.elecReview.findMany({
          where: { tenantId, createdAt: { gte: since } },
          select: { id: true, tenantId: true, customerName: true, rating: true, review: true, createdAt: true },
          take: 100,
        }).catch(() => [])
        for (const r of reviews) {
          feedback.push({ id: r.id, tenantId: r.tenantId, customerName: r.customerName, rating: r.rating, feedback: r.review, createdAt: r.createdAt, source: "elec_review" })
        }
        break
      }
      default: break
    }
  } catch (err: any) {
    console.warn(`[vertical-dispatchers] getCustomerFeedback failed for ${businessType}:`, err?.message)
  }

  return feedback
}

// ─── getCustomerLTV ────────────────────────────────────────────────────────

export async function getCustomerLTV(tenantId: string, businessType: string, limit = 50): Promise<CustomerLTV[]> {
  try {
    const customers = await db.customer.findMany({
      where: { tenantId },
      select: { id: true, tenantId: true, name: true, phone: true, lifetimeValue: true, totalOrders: true },
      orderBy: { lifetimeValue: "desc" },
      take: limit,
    }).catch(() => [])
    return customers.map((c) => ({
      id: c.id, tenantId: c.tenantId, name: c.name, phone: c.phone,
      lifetimeValue: c.lifetimeValue || 0, totalOrders: c.totalOrders || 0,
    }))
  } catch (err: any) {
    console.warn(`[vertical-dispatchers] getCustomerLTV failed:`, err?.message)
    return []
  }
}

// ─── getOrderHistory ──────────────────────────────────────────────────────

export async function getOrderHistory(tenantId: string, businessType: string, days = 30): Promise<OrderHistoryItem[]> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
  const orders: OrderHistoryItem[] = []

  try {
    const events = await db.orderEvent.findMany({
      where: { tenantId, createdAt: { gte: since } },
      select: { id: true, tenantId: true, items: true, totalAmount: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    }).catch(() => [])

    for (const e of events) {
      let items: Array<{ name: string; quantity: number }> = []
      try {
        const parsed = typeof e.items === "string" ? JSON.parse(e.items) : e.items
        if (Array.isArray(parsed)) {
          items = parsed.map((p: any) => ({ name: p.name || p.productName || "item", quantity: Number(p.quantity || 1) }))
        }
      } catch { /* skip */ }
      orders.push({ id: e.id, tenantId: e.tenantId, items, totalAmount: e.totalAmount || 0, createdAt: e.createdAt, source: "order_event" })
    }

    if (businessType === "salon") {
      const appts = await db.salonAppointment.findMany({
        where: { tenantId, scheduledAt: { gte: since }, status: "completed" },
        select: { id: true, tenantId: true, scheduledAt: true, appointmentServices: { select: { service: { select: { name: true } } } } },
        take: 100,
      }).catch(() => [])
      for (const a of appts) {
        orders.push({
          id: a.id, tenantId: a.tenantId,
          items: a.appointmentServices.map((s: any) => ({ name: s.service?.name || "service", quantity: 1 })),
          totalAmount: 0, createdAt: a.scheduledAt, source: "salon_appointment",
        })
      }
    }
  } catch (err: any) {
    console.warn(`[vertical-dispatchers] getOrderHistory failed:`, err?.message)
  }

  return orders
}
