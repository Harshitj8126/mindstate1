// src/lib/r1-receptionist/customer-resolver.ts
//
// R1 Receptionist — Phase 1A: resolve a Customer row from a phone number.
// Creates a new Customer record if the phone is unknown. Updates
// lastVisitAt + visitCount for returning customers.
//
// The Customer model (prisma/schema.prisma line 5940) is the CRM customer
// record — name, phone, LTV, churn risk, segment. R1 uses it for
// personalization (returning customer greeting). Phase 1B will use it for
// "last 3 orders" context injection into ragQuery.
//
// Note: the AssetConsumer model (line 8016) is SEPARATE — used by the
// ASSET marketplace for cart/order ownership. Phase 3's order flow will
// resolve an AssetConsumer in addition to (not instead of) this Customer.

import { db } from "@/lib/db"
import crypto from "crypto"

export async function resolveCustomer(params: {
  tenantId: string
  phone: string
  name?: string
}): Promise<ResolvedCustomer> {
  // Customers are scoped per-tenant — find by (tenantId, phone)
  let customer = await db.customer.findFirst({
    where: { tenantId: params.tenantId, phone: params.phone },
  })

  const isNew = !customer
  if (!customer) {
    // Create a new Customer. customerHash = sha256(tenantId:phone) — same
    // pattern used by Conversation.customerIdentifierHash in whatsapp-service.
    const customerHash = sha256(`${params.tenantId}:${params.phone}`)
    customer = await db.customer.create({
      data: {
        tenantId: params.tenantId,
        name: params.name || params.phone, // default to phone if no name
        phone: params.phone,
        customerHash,
        segment: "new", // first-time
        firstVisitAt: new Date(),
        lastVisitAt: new Date(),
        visitCount: 1,
        isOptedIn: true, // opted in by virtue of messaging
      },
    })
  } else {
    // Returning customer — bump lastVisitAt + visitCount. Re-fetch the
    // updated row so the returned object reflects the new visitCount
    // (Prisma's update returns the updated row by default, but we want to
    // preserve the original select fields too — re-fetch via findFirst to
    // keep the shape consistent with the new-customer branch).
    customer = await db.customer.update({
      where: { id: customer.id },
      data: {
        lastVisitAt: new Date(),
        visitCount: { increment: 1 },
      },
    })
  }

  return {
    customer,
    isNew,
    name: customer.name ?? null,
  }
}

// ─── Minimal SHA-256 helper (Node crypto) ────────────────────────────────────
// Same hex digest pattern as whatsapp-service sha256().
function sha256(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex")
}
