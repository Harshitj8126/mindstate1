// src/lib/refund-policy-service.ts
//
// Refund Policy Engine — per-tenant refund policy library + per-listing override.
// Per Consumer Protection (E-Commerce) Rules 2020, the policy must be displayed
// before purchase + snapshotted at order time.

import { db } from "./db"

const VALID_ARCHETYPES = [
  "no_refund",
  "replacement_only",
  "return_full",
  "return_partial",
  "store_credit",
  "non_refundable_service",
] as const

type Archetype = (typeof VALID_ARCHETYPES)[number]

interface CreatePolicyInput {
  name: string
  archetype: Archetype
  returnWindowDays: number
  restockingFeePct?: number
  refundMethod?: "source" | "store_credit" | "wallet"
  isReturnable?: boolean
  returnShippingFee?: number
  replacementOnly?: boolean
  applicableCategories?: string[]
  description?: string
}

// ─── Create a custom refund policy for a tenant ────────────────────────────

export async function createRefundPolicy(tenantId: string, data: CreatePolicyInput) {
  if (!VALID_ARCHETYPES.includes(data.archetype)) {
    throw new Error(`Invalid archetype: ${data.archetype}. Must be one of: ${VALID_ARCHETYPES.join(", ")}`)
  }
  if (data.returnWindowDays < 0) {
    throw new Error("returnWindowDays must be >= 0")
  }
  // For no_refund / non_refundable_service, returnWindowDays must be 0
  if ((data.archetype === "no_refund" || data.archetype === "non_refundable_service") && data.returnWindowDays > 0) {
    throw new Error(`returnWindowDays must be 0 for archetype "${data.archetype}"`)
  }

  return db.refundPolicy.create({
    data: {
      tenantId,
      name: data.name,
      archetype: data.archetype,
      returnWindowDays: data.returnWindowDays,
      restockingFeePct: data.restockingFeePct ?? 0,
      refundMethod: data.refundMethod ?? "source",
      isReturnable: data.isReturnable ?? (data.archetype !== "no_refund" && data.archetype !== "non_refundable_service"),
      returnShippingFee: data.returnShippingFee ?? 0,
      replacementOnly: data.replacementOnly ?? (data.archetype === "replacement_only"),
      applicableCategories: data.applicableCategories ? JSON.stringify(data.applicableCategories) : null,
      description: data.description,
    },
  })
}

// ─── List all policies for a tenant ────────────────────────────────────────

export async function listRefundPolicies(tenantId: string, filters?: { isActive?: boolean }) {
  const where: any = { tenantId }
  if (filters?.isActive !== undefined) where.isActive = filters.isActive
  return db.refundPolicy.findMany({
    where,
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  })
}

// ─── Get one policy ────────────────────────────────────────────────────────

export async function getRefundPolicy(tenantId: string, policyId: string) {
  return db.refundPolicy.findFirst({ where: { id: policyId, tenantId } })
}

// ─── Update a policy ───────────────────────────────────────────────────────

export async function updateRefundPolicy(tenantId: string, policyId: string, patch: any) {
  const existing = await db.refundPolicy.findFirst({ where: { id: policyId, tenantId } })
  if (!existing) throw new Error("Policy not found")

  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.archetype !== undefined) {
    if (!VALID_ARCHETYPES.includes(patch.archetype)) throw new Error("Invalid archetype")
    data.archetype = patch.archetype
  }
  if (patch.returnWindowDays !== undefined) data.returnWindowDays = patch.returnWindowDays
  if (patch.restockingFeePct !== undefined) data.restockingFeePct = patch.restockingFeePct
  if (patch.refundMethod !== undefined) data.refundMethod = patch.refundMethod
  if (patch.isReturnable !== undefined) data.isReturnable = patch.isReturnable
  if (patch.returnShippingFee !== undefined) data.returnShippingFee = patch.returnShippingFee
  if (patch.replacementOnly !== undefined) data.replacementOnly = patch.replacementOnly
  if (patch.applicableCategories !== undefined) {
    data.applicableCategories = patch.applicableCategories ? JSON.stringify(patch.applicableCategories) : null
  }
  if (patch.description !== undefined) data.description = patch.description
  if (patch.isActive !== undefined) data.isActive = patch.isActive

  return db.refundPolicy.update({ where: { id: policyId }, data })
}

// ─── Soft delete (isActive=false). Hard delete only if no listings use it. ───

export async function deleteRefundPolicy(tenantId: string, policyId: string) {
  const existing = await db.refundPolicy.findFirst({ where: { id: policyId, tenantId } })
  if (!existing) throw new Error("Policy not found")
  if (existing.isDefault) throw new Error("Cannot delete the default policy — set another as default first")

  // Check if any listings use this policy
  const listingCount = await db.assetListing.count({ where: { refundPolicyId: policyId } })
  if (listingCount > 0) {
    // Soft delete instead — listings still reference it
    return db.refundPolicy.update({ where: { id: policyId }, data: { isActive: false } })
  }

  // Hard delete — no listings use it
  return db.refundPolicy.delete({ where: { id: policyId } })
}

// ─── Set as tenant default (unset previous default) ────────────────────────

export async function setDefaultRefundPolicy(tenantId: string, policyId: string) {
  const existing = await db.refundPolicy.findFirst({ where: { id: policyId, tenantId } })
  if (!existing) throw new Error("Policy not found")

  // Unset previous default
  await db.refundPolicy.updateMany({
    where: { tenantId, isDefault: true },
    data: { isDefault: false },
  })
  // Set new default
  return db.refundPolicy.update({ where: { id: policyId }, data: { isDefault: true } })
}

// ─── Auto-seed default policies per vertical on tenant signup ──────────────
// Per PRD Appendix A: 17 policy subtypes across 10 verticals

interface DefaultPolicy {
  name: string
  archetype: Archetype
  returnWindowDays: number
  restockingFeePct: number
  refundMethod: "source" | "store_credit" | "wallet"
  isDefault?: boolean
  description?: string
}

const VERTICAL_DEFAULTS: Record<string, DefaultPolicy[]> = {
  retail: [
    { name: "7-day return", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "7-day return, full refund, no restocking fee" },
    { name: "No refund (perishable)", archetype: "no_refund", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", description: "No refund for perishable items" },
  ],
  restaurant: [
    { name: "No refund (food)", archetype: "no_refund", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "No refund once order accepted (food is perishable)" },
    { name: "Cancel before acceptance", archetype: "return_full", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", description: "Full refund if cancelled before merchant accepts" },
  ],
  medical_store: [
    { name: "No refund (Schedule H/H1)", archetype: "no_refund", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "No refund for prescription medicines (Schedule H/H1)" },
    { name: "Replacement only (OTC, unopened)", archetype: "replacement_only", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", description: "7-day replacement for unopened OTC products" },
  ],
  salon: [
    { name: "Non-refundable service", archetype: "non_refundable_service", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "Services are non-refundable after booking" },
    { name: "Cancel 24h before", archetype: "return_full", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", description: "Full refund if cancelled 24h before appointment" },
    { name: "7-day return (product, unopened)", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", description: "7-day return for unopened products" },
  ],
  electronics: [
    { name: "10-day replacement/return", archetype: "replacement_only", returnWindowDays: 10, restockingFeePct: 5, refundMethod: "source", isDefault: true, description: "10-day replacement only, 5% restocking fee" },
  ],
  real_estate: [
    { name: "Non-refundable (token)", archetype: "non_refundable_service", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "Token amount is non-refundable" },
  ],
  auto_service: [
    { name: "Non-refundable (parts installed)", archetype: "non_refundable_service", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "Non-refundable once parts are installed" },
    { name: "7-day return (parts not installed)", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", description: "7-day return for unused parts" },
  ],
  travel: [
    { name: "Per airline/hotel policy", archetype: "non_refundable_service", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "Refund per airline/hotel cancellation policy" },
  ],
  coaching: [
    { name: "7-day return (course)", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "7-day return for course enrollment" },
    { name: "7-day return (material, unopened)", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", description: "7-day return for unopened study material" },
  ],
  agency: [
    { name: "Non-refundable (custom work)", archetype: "non_refundable_service", returnWindowDays: 0, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "Non-refundable for custom work" },
  ],
  msme: [
    { name: "7-day return", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "7-day return, full refund" },
  ],
  other: [
    { name: "7-day return", archetype: "return_full", returnWindowDays: 7, restockingFeePct: 0, refundMethod: "source", isDefault: true, description: "7-day return, full refund" },
  ],
}

export async function seedDefaultPoliciesForTenant(tenantId: string, businessType: string) {
  // Check if tenant already has policies (idempotent)
  const existing = await db.refundPolicy.count({ where: { tenantId } })
  if (existing > 0) return // Already seeded

  const defaults = VERTICAL_DEFAULTS[businessType] || VERTICAL_DEFAULTS.other
  for (const policy of defaults) {
    await db.refundPolicy.create({
      data: {
        tenantId,
        name: policy.name,
        archetype: policy.archetype,
        returnWindowDays: policy.returnWindowDays,
        restockingFeePct: policy.restockingFeePct,
        refundMethod: policy.refundMethod,
        isReturnable: policy.archetype !== "no_refund" && policy.archetype !== "non_refundable_service",
        replacementOnly: policy.archetype === "replacement_only",
        description: policy.description,
        isDefault: policy.isDefault ?? false,
      },
    })
  }
}

// ─── Resolve the effective policy for a listing ─────────────────────────────
// listing override → tenant default → vertical default → null

export async function getEffectivePolicyForListing(listingId: string) {
  const listing = await db.assetListing.findUnique({
    where: { id: listingId },
    select: { tenantId: true, refundPolicyId: true },
  })
  if (!listing) return null

  // 1. Listing-level override
  if (listing.refundPolicyId) {
    const policy = await db.refundPolicy.findFirst({
      where: { id: listing.refundPolicyId, tenantId: listing.tenantId, isActive: true },
    })
    if (policy) return policy
  }

  // 2. Tenant default
  const tenantDefault = await db.refundPolicy.findFirst({
    where: { tenantId: listing.tenantId, isDefault: true, isActive: true },
  })
  if (tenantDefault) return tenantDefault

  // 3. Any active policy for this tenant
  const anyPolicy = await db.refundPolicy.findFirst({
    where: { tenantId: listing.tenantId, isActive: true },
  })
  return anyPolicy
}

// ─── Compute isReturnable, returnWindowDays, restockingFeePct from policy ──

export async function computeListingRefundFields(listingId: string) {
  const policy = await getEffectivePolicyForListing(listingId)
  if (!policy) {
    return {
      isReturnable: true,
      returnWindowDays: 7,
      restockingFeePct: 0,
      refundMethod: "source",
      policyName: "Default 7-day return",
      policyDescription: null,
    }
  }
  return {
    isReturnable: policy.isReturnable,
    returnWindowDays: policy.returnWindowDays,
    restockingFeePct: policy.restockingFeePct,
    refundMethod: policy.refundMethod,
    policyName: policy.name,
    policyDescription: policy.description,
  }
}

// ─── Get a snapshot of the policy at a point in time (for order placement) ──

export async function snapshotPolicy(policyId: string) {
  const policy = await db.refundPolicy.findUnique({ where: { id: policyId } })
  if (!policy) return null
  return {
    policyId: policy.id,
    archetype: policy.archetype,
    returnWindowDays: policy.returnWindowDays,
    restockingFeePct: policy.restockingFeePct,
    refundMethod: policy.refundMethod,
    isReturnable: policy.isReturnable,
    replacementOnly: policy.replacementOnly,
    description: policy.description,
  }
}
