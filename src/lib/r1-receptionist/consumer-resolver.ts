// src/lib/r1-receptionist/consumer-resolver.ts
//
// R1 Receptionist — Phase 3: AssetConsumer Resolver.
//
// Resolves an AssetConsumer for a customer by phone. The ASSET ordering flow
// uses AssetConsumer (not the CRM Customer) for cart ownership. Creates an
// AssetConsumer record if the customer doesn't have one yet.
//
// Note: AssetConsumer.firebaseUid is the only hard-required field on create
// (it's @unique + not nullable). For R1-created consumers (who don't have a
// Firebase UID), we generate a synthetic one: "r1-<sha256(phone)>".
// AssetConsumer.phone is optional but we set it so we can find the consumer
// by phone on subsequent visits.
//
// AssetStorefront.tenantId is @unique (one storefront per tenant) + has no
// Prisma relation — we look it up by scalar tenantId.

import { db } from "@/lib/db"
import crypto from "crypto"

export async function resolveConsumer(params: {
  tenantId: string
  phone: string
  name?: string
}): Promise<{ consumer: any; isNew: boolean; storefrontId: string }> {
  // Find the tenant's default (first published) storefront
  const storefront = await db.assetStorefront.findFirst({
    where: { tenantId: params.tenantId, isPublished: true },
  })
  if (!storefront) {
    throw new Error(`No published storefront for tenant ${params.tenantId}. Publish a storefront first.`)
  }

  // Find an existing AssetConsumer with this phone (per tenant)
  let consumer = await db.assetConsumer.findFirst({
    where: { phone: params.phone },
  })

  const isNew = !consumer
  if (!consumer) {
    // Create a new AssetConsumer. firebaseUid is required + @unique — generate
    // a synthetic one for R1-created consumers (they don't have Firebase auth).
    const firebaseUid = `r1-${crypto.createHash("sha256").update(params.phone).digest("hex").slice(0, 24)}`
    consumer = await db.assetConsumer.create({
      data: {
        firebaseUid,
        phone: params.phone,
        displayName: params.name || params.phone,
      },
    })
  }

  return { consumer, isNew, storefrontId: storefront.id }
}

export async function getStorefrontForTenant(tenantId: string): Promise<any> {
  const storefront = await db.assetStorefront.findFirst({
    where: { tenantId, isPublished: true },
  })
  if (!storefront) {
    throw new Error(`No published storefront for tenant ${tenantId}`)
  }
  return storefront
}
