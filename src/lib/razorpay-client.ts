// src/lib/razorpay-client.ts
//
// Per-tenant + platform-level Razorpay SDK instance factory.
//
// Per-tenant instances are created from TenantPaymentConfig (keyIdEncrypted +
// keySecretEncrypted). The encrypted payloads are decrypted via the existing
// credential-vault (AES-256-GCM). The platform instance uses
// process.env.RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET — used for marketplace
// orders where MindStack is the payment aggregator (Phase 1B checkout creates
// the Razorpay order via the platform instance; per-tenant instances are used
// by Phase 2 Razorpay Route split settlement + Phase 4 direct merchant auth).
//
// Both instance types are cached in a Map keyed by tenantId (or "platform")
// so repeated checkouts in the same process don't pay the SDK init cost twice.

import Razorpay from "razorpay"
import { db } from "@/lib/db"
import { decryptCredential } from "@/lib/integrations/credential-vault"

const tenantCache = new Map<string, Razorpay>()
let platformInstance: Razorpay | null = null

export async function getTenantRazorpay(tenantId: string): Promise<Razorpay> {
  const cached = tenantCache.get(tenantId)
  if (cached) return cached
  const config = await db.tenantPaymentConfig.findUnique({ where: { tenantId } })
  if (!config || !config.keyIdEncrypted || !config.keySecretEncrypted) {
    throw new Error(`No Razorpay keys configured for tenant ${tenantId}`)
  }
  const keyId = decryptCredential(config.keyIdEncrypted).value
  const keySecret = decryptCredential(config.keySecretEncrypted).value
  const instance = new Razorpay({ key_id: keyId, key_secret: keySecret })
  tenantCache.set(tenantId, instance)
  return instance
}

export function getPlatformRazorpay(): Razorpay {
  if (platformInstance) return platformInstance
  const keyId = process.env.RAZORPAY_KEY_ID
  const keySecret = process.env.RAZORPAY_KEY_SECRET
  if (!keyId || !keySecret) {
    throw new Error("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set in env")
  }
  platformInstance = new Razorpay({ key_id: keyId, key_secret: keySecret })
  return platformInstance
}

export function getPlatformRazorpayKeyId(): string {
  return process.env.RAZORPAY_KEY_ID || ""
}

export function getPlatformRazorpaySecret(): string {
  return process.env.RAZORPAY_KEY_SECRET || ""
}

export function clearRazorpayCache(tenantId?: string): void {
  if (tenantId) {
    tenantCache.delete(tenantId)
  } else {
    tenantCache.clear()
    platformInstance = null
  }
}
