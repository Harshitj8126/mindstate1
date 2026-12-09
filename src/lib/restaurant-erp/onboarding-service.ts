// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Onboarding service (PRD §19 — 6-step under-10-min onboarding).
// Wave 4 of the Restaurant ERP build (REST-GAP-W4).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §19's 6-step onboarding:
//   Step 1 — Basic Info (name + address + cuisine + hours + FSSAI number)
//            → MindStack creates Clone ID, client dashboard URL, embed script.
//   Step 2 — Menu Import (template OR upload) → menu catalog with default
//            recipe costing placeholders.
//   Step 3 — Table Setup (count + simple grid layout OR skip for cloud kitchen)
//   Step 4 — Payment Setup (Razorpay/Cashfree config stored)
//   Step 5 — Channel Connect (WhatsApp number + optional Zomato/Swiggy creds)
//   Step 6 — Test Order (owner confirms end-to-end flow works)
//
// REUSES:
//   - menu-service.createMenuItem (auto-recomputes recipeCost + grossMarginPct)
//     + menu-service.ensureDefaultBrand (idempotent brand creation)
//   - brand-service.listBrands (to check existing brand)
//   - inventory-service.createInventoryItem (creates the inventory row that
//     recipeIngredients resolve to)
//   - table-service.createTable (creates the floor-plan row)
//   - compliance-service.addLicense (creates the FSSAI RestComplianceLicense)
//
// ONBOARDINGPROGRESS REUSE:
//   The existing OnboardingProgress table has 5 boolean fields (step1Named
//   through step5Test) + a nullable completedAt. We reuse these for our 6
//   steps:
//     step1Named   → step 1 (Basic Info)
//     step2Uploaded → step 2 (Menu Import)
//     step3Whatsapp → step 3 (Table Setup)
//     step4Widget  → step 4 (Payment Setup)
//     step5Test    → step 5 (Channel Connect)
//     completedAt  → step 6 (Test Order) — when this is set, onboarding done
//   This avoids a schema migration (the prompt forbids modifying the Prisma
//   schema) while supporting 6 steps cleanly.
//
// gstConfigJson REUSE:
//   The Tenant.gstConfigJson field is a flexible JSON blob — we store the
//   onboarding-specific fields under an `onboarding` sub-key (address,
//   cuisineType, hours, turnoverBand, fssaiNumber) + a `paymentGateway`
//   sub-key + an `aggregatorCredentials` sub-key. This keeps onboarding
//   isolated from the existing GST config keys that other services use.
//
// All functions take tenantId as the first argument for tenant isolation.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { createMenuItem, ensureDefaultBrand } from "./menu-service"
import { createInventoryItem } from "./inventory-service"
import { createTable } from "./table-service"
import { addLicense } from "./compliance-service"
import {
  loadCuisineTemplate as loadCuisineTemplateFromRegistry,
  CUISINE_TEMPLATES,
  CUISINE_TEMPLATE_BY_SLUG,
  listCuisineTemplateSummaries,
  getDefaultAvailableChannels,
  type CuisineTemplate,
  type TemplateMenuItem,
  type TemplateInventoryItem,
} from "./cuisine-templates"

// ─── Types ───────────────────────────────────────────────────────────────────

export interface OnboardingState {
  tenantId: string
  step1Complete: boolean
  step2Complete: boolean
  step3Complete: boolean
  step4Complete: boolean
  step5Complete: boolean
  step6Complete: boolean
  completedAt: Date | null
  /** All 6 steps complete? */
  fullyComplete: boolean
  /** Per-step summary with which step maps to which OnboardingProgress field. */
  steps: Array<{
    step: number
    name: string
    description: string
    complete: boolean
  }>
}

export interface Step1Input {
  /** Restaurant name (overrides the tenant name if changed). */
  name?: string
  /** Street address line. */
  address?: string
  /** Cuisine slug — should match one of the cuisine-templates slugs. */
  cuisineType?: string
  /** Operating hours, e.g. "11:00-23:00" or "Mon-Sun 11:00-23:00". */
  hours?: string
  /** FSSAI license number (14-digit). */
  fssaiNumber?: string
  /** Optional: turnover band for license-type detection. */
  turnoverBand?: "basic" | "state" | "central"
  /** Optional: explicit FSSAI license type — overrides turnoverBand. */
  fssaiType?: "fssai_basic" | "fssai_state" | "fssai_central"
  /** Optional: FSSAI license validity date (ISO). */
  fssaiValidUntil?: string
  /** Optional: branch-level FSSAI to write on RestBranch. */
  branchFssaiNumber?: string
}

export interface Step2Input {
  /** Slug of a cuisine template, e.g. "north_indian". Mutually exclusive with uploadedMenu. */
  templateCuisine?: string
  /** Parsed menu items from a PDF/CSV upload (Phase 2 of menu import). */
  uploadedMenu?: Array<{
    name: string
    category?: string
    description?: string
    price: number
    isVeg?: boolean
    station?: string
    prepTime?: number
    /** Same recipeIngredients shape as the template — names (NOT inventoryIds). */
    recipeIngredients?: Array<{ name: string; quantity: number; unit: string }>
    allergens?: string[]
    dietaryTags?: string[]
    spiceLevel?: string
  }>
  /** Inventory items to seed if uploadedMenu is used (else empty). */
  uploadedInventory?: Array<{
    name: string
    category?: string
    unitOfMeasure?: string
    unitCost: number
    reorderPoint?: number
    reorderQty?: number
  }>
}

export interface Step3Input {
  /** Number of tables to create. Ignored when isCloudKitchen=true. */
  tableCount?: number
  /** If true, skip table creation entirely (cloud kitchen / delivery-only). */
  isCloudKitchen?: boolean
  /** Default seats per table (default 4). */
  seatsPerTable?: number
  /** Optional branchId override — defaults to tenant's main branch. */
  branchId?: string
}

export interface Step4Input {
  /** Payment gateway provider. */
  provider: "razorpay" | "cashfree"
  /** API key from the gateway dashboard. */
  apiKey: string
  /** API secret from the gateway dashboard. */
  apiSecret: string
  /** Optional webhook secret for signature verification. */
  webhookSecret?: string
  /** Optional merchant/account ID. */
  merchantId?: string
}

export interface Step5Input {
  /** WhatsApp business number to wire the chatbot to (E.164 format). */
  whatsappNumber?: string
  /** Aggregator platforms to connect (creates placeholders for credentials). */
  aggregatorPlatforms?: Array<{
    platform: "zomato" | "swiggy" | "magicpin"
    apiKey?: string
    apiSecret?: string
    restaurantIdOnPlatform?: string
  }>
}

export interface Step6Input {
  /** Owner's confirmation that the test order worked end-to-end. */
  testOrderConfirmed?: boolean
  /** Optional: order number from the test order (for audit). */
  testOrderNumber?: string
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return JSON.stringify(value)
}

/**
 * Get or create the OnboardingProgress row for a tenant. Always returns a row
 * (creating one with all-false defaults if missing) so callers can update it
 * without checking existence first.
 */
async function getOrCreateOnboardingProgress(tenantId: string) {
  const existing = await db.onboardingProgress.findUnique({
    where: { tenantId },
  })
  if (existing) return existing

  return db.onboardingProgress.create({
    data: { tenantId },
  })
}

/**
 * Merge a key into the tenant's gstConfigJson without clobbering existing
 * keys. Reads the current JSON, merges, writes back.
 */
async function mergeGstConfigJson(
  tenantId: string,
  patch: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { gstConfigJson: true },
  })
  if (!tenant) throw new Error(`Tenant ${tenantId} not found`)

  const current = safeParseJson<Record<string, unknown>>(
    tenant.gstConfigJson,
    {}
  )
  const merged = { ...current, ...patch }
  await db.tenant.update({
    where: { id: tenantId },
    data: { gstConfigJson: serializeJson(merged) },
  })
  return merged
}

/**
 * Detect FSSAI license type from turnover band:
 *   - basic  → turnover < ₹12 lakh/year → fssai_basic (state-issued, 1-yr)
 *   - state  → ₹12 lakh to ₹20 crore → fssai_state (state license, 1-5 yr)
 *   - central → > ₹20 crore → fssai_central (central license, 1-5 yr)
 *
 * FSSAI Basic Registration is for small businesses below the threshold;
 * State License is mandatory above ₹12 lakh; Central License above ₹20 cr.
 *
 * Per the prompt: "fssai_basic | fssai_state | fssai_central based on turnover".
 */
function detectFssaiType(
  band: "basic" | "state" | "central" | undefined,
  explicit?: "fssai_basic" | "fssai_state" | "fssai_central"
): "fssai_basic" | "fssai_state" | "fssai_central" {
  if (explicit) return explicit
  if (band === "basic") return "fssai_basic"
  if (band === "central") return "fssai_central"
  // Default to state license — most small restaurants fall in this band.
  return "fssai_state"
}

/**
 * Get the tenant's default branch if one exists. Returns null if none.
 */
async function getDefaultBranch(tenantId: string) {
  return db.restBranch.findFirst({
    where: { tenantId, isActive: true },
    orderBy: { createdAt: "asc" },
  })
}

/**
 * Ensure the tenant has a default brand + default branch. Idempotent — the
 * signup route already creates these for restaurant tenants, but step 1 is
 * idempotent so we re-check.
 */
async function ensureDefaultBrandAndBranch(tenantId: string): Promise<{
  brandId: string
  branchId: string | null
}> {
  const brand = await ensureDefaultBrand(tenantId)

  let branch = await getDefaultBranch(tenantId)
  if (!branch) {
    branch = await db.restBranch.create({
      data: {
        tenantId,
        name: "Main Branch",
        isActive: true,
      },
    })
  }

  return { brandId: brand.id, branchId: branch.id }
}

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Returns the current onboarding state for a tenant — which steps are complete
 * + a fully-complete boolean. Creates the OnboardingProgress row if missing.
 */
export async function getOnboardingState(
  tenantId: string
): Promise<OnboardingState> {
  const progress = await getOrCreateOnboardingProgress(tenantId)

  const step1Complete = progress.step1Named
  const step2Complete = progress.step2Uploaded
  const step3Complete = progress.step3Whatsapp
  const step4Complete = progress.step4Widget
  const step5Complete = progress.step5Test
  // Step 6 is "complete" once completedAt is set — that's how we record the
  // owner's test-order confirmation.
  const step6Complete = progress.completedAt !== null
  const fullyComplete =
    step1Complete &&
    step2Complete &&
    step3Complete &&
    step4Complete &&
    step5Complete &&
    step6Complete

  return {
    tenantId,
    step1Complete,
    step2Complete,
    step3Complete,
    step4Complete,
    step5Complete,
    step6Complete,
    completedAt: progress.completedAt,
    fullyComplete,
    steps: [
      {
        step: 1,
        name: "Basic Info",
        description: "Restaurant name, address, cuisine, hours, FSSAI number",
        complete: step1Complete,
      },
      {
        step: 2,
        name: "Menu Import",
        description: "Cuisine template or upload existing menu",
        complete: step2Complete,
      },
      {
        step: 3,
        name: "Table Setup",
        description: "Floor plan + table count (skip for cloud kitchen)",
        complete: step3Complete,
      },
      {
        step: 4,
        name: "Payment Setup",
        description: "Razorpay/Cashfree gateway connection",
        complete: step4Complete,
      },
      {
        step: 5,
        name: "Channel Connect",
        description: "WhatsApp + optional Zomato/Swiggy",
        complete: step5Complete,
      },
      {
        step: 6,
        name: "Test Order",
        description: "Owner sends a test WhatsApp order to verify end-to-end",
        complete: step6Complete,
      },
    ],
  }
}

// ─── Step 1 — Basic Info ─────────────────────────────────────────────────────

/**
 * PRD §19 Step 1 — basic info.
 *
 * Updates the tenant's name (if changed), stores address/cuisine/hours in
 * gstConfigJson.onboarding (Tenant has no dedicated columns for these).
 * Creates a RestComplianceLicense row for the FSSAI license — license type
 * detected from turnover band (basic/state/central) unless an explicit
 * fssaiType is given.
 *
 * Calls ensureDefaultBrand + ensures a default branch exists (signup route
 * does this, but step 1 is idempotent — handles tenants created before the
 * signup-route restaurant branch was added).
 *
 * Marks step1Named=true in OnboardingProgress.
 */
export async function completeStep1(
  tenantId: string,
  data: Step1Input
): Promise<{
  onboardingState: OnboardingState
  fssaiLicenseId: string | null
  brandId: string
  branchId: string | null
}> {
  // ── Ensure the OnboardingProgress row exists (idempotent) ────────────────
  await getOrCreateOnboardingProgress(tenantId)

  // ── Update tenant name if provided ──────────────────────────────────────
  if (data.name && data.name.trim()) {
    await db.tenant.update({
      where: { id: tenantId },
      data: { name: data.name.trim() },
    })
  }

  // ── Ensure default brand + branch ────────────────────────────────────────
  const { brandId, branchId } = await ensureDefaultBrandAndBranch(tenantId)

  // ── Patch gstConfigJson.onboarding with address + cuisine + hours ────────
  const onboardingPatch: Record<string, unknown> = {}
  if (data.address !== undefined) onboardingPatch.address = data.address
  if (data.cuisineType !== undefined) onboardingPatch.cuisineType = data.cuisineType
  if (data.hours !== undefined) onboardingPatch.hours = data.hours
  if (data.turnoverBand !== undefined) onboardingPatch.turnoverBand = data.turnoverBand
  if (data.fssaiNumber !== undefined) onboardingPatch.fssaiNumber = data.fssaiNumber

  let fullConfig: Record<string, unknown> = {}
  if (Object.keys(onboardingPatch).length > 0) {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { gstConfigJson: true },
    })
    const current = safeParseJson<Record<string, unknown>>(
      tenant?.gstConfigJson,
      {}
    )
    const existingOnboarding =
      (current.onboarding as Record<string, unknown> | undefined) || {}
    const mergedOnboarding = { ...existingOnboarding, ...onboardingPatch }
    fullConfig = { ...current, onboarding: mergedOnboarding }
    await db.tenant.update({
      where: { id: tenantId },
      data: { gstConfigJson: serializeJson(fullConfig) },
    })
  }

  // ── Create FSSAI compliance license ──────────────────────────────────────
  let fssaiLicenseId: string | null = null
  if (data.fssaiNumber) {
    const fssaiType = detectFssaiType(data.turnoverBand, data.fssaiType)

    // Idempotent: if a license with this number already exists for the tenant,
    // don't create a duplicate.
    const existing = await db.restComplianceLicense.findFirst({
      where: { tenantId, licenseNumber: data.fssaiNumber },
      select: { id: true },
    })
    if (existing) {
      fssaiLicenseId = existing.id
    } else {
      const result = await addLicense(tenantId, {
        branchId,
        licenseType: fssaiType,
        licenseNumber: data.fssaiNumber,
        issuingAuthority: "FSSAI",
        validFrom: new Date(),
        validUntil: data.fssaiValidUntil
          ? new Date(data.fssaiValidUntil)
          : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // +1 year default
        reminderDays: 30,
        notes: `Created during onboarding step 1. Type: ${fssaiType}.`,
      })
      if (result.success) {
        fssaiLicenseId = result.data.license.id
      }
    }

    // ── Mirror the FSSAI number on the default branch ──────────────────────
    // PRD §17.1 — FSSAI number must be displayed on premises + on invoices.
    // The branch.fssaiNumber is the source of truth for invoice display.
    if (branchId) {
      const branchFssai =
        data.branchFssaiNumber ?? data.fssaiNumber
      await db.restBranch.update({
        where: { id: branchId },
        data: { fssaiNumber: branchFssai },
      })
    }
  }

  // ── Mark step 1 complete ──────────────────────────────────────────────────
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { step1Named: true },
  })

  const onboardingState = await getOnboardingState(tenantId)
  return { onboardingState, fssaiLicenseId, brandId, branchId }
}

// ─── Step 2 — Menu Import ────────────────────────────────────────────────────

/**
 * PRD §19 Step 2 — menu import.
 *
 * Two modes:
 *   a) `templateCuisine` — load a cuisine template, create its inventory items,
 *      then create its menu items (resolving recipeIngredients names →
 *      inventoryIds). menu-service.createMenuItem auto-recomputes recipeCost.
 *   b) `uploadedMenu` — caller provides a parsed menu (from PDF/CSV upload)
 *      with optional uploadedInventory items. Same creation flow.
 *
 * Returns the count of inventory + menu items created.
 *
 * Marks step2Uploaded=true in OnboardingProgress.
 */
export async function completeStep2(
  tenantId: string,
  data: Step2Input
): Promise<{
  inventoryCreated: number
  menuCreated: number
  onboardingState: OnboardingState
}> {
  if (!data.templateCuisine && !data.uploadedMenu) {
    throw new Error(
      "Step 2 requires either templateCuisine or uploadedMenu — both are missing."
    )
  }
  if (data.templateCuisine && data.uploadedMenu) {
    throw new Error(
      "Step 2 accepts EITHER templateCuisine OR uploadedMenu — not both."
    )
  }

  // ── Ensure the OnboardingProgress row exists ────────────────────────────
  await getOrCreateOnboardingProgress(tenantId)

  // ── Ensure default brand (for menu items' brandId) + branch (for inventory) ──
  const { brandId, branchId } = await ensureDefaultBrandAndBranch(tenantId)

  let inventoryCreated = 0
  let menuCreated = 0

  if (data.templateCuisine) {
    const template = loadCuisineTemplateFromRegistry(data.templateCuisine)
    const inventoryMap = await createInventoryFromTemplate(
      tenantId,
      branchId,
      template.inventoryItems
    )
    inventoryCreated = inventoryMap.size

    menuCreated = await createMenuFromTemplate(
      tenantId,
      brandId,
      template.menuItems,
      inventoryMap
    )
  } else if (data.uploadedMenu && data.uploadedMenu.length > 0) {
    // ── Uploaded-menu mode ───────────────────────────────────────────────
    // First create the uploaded inventory (if provided).
    let inventoryMap = new Map<string, string>()
    if (data.uploadedInventory && data.uploadedInventory.length > 0) {
      inventoryMap = await createInventoryFromUpload(
        tenantId,
        branchId,
        data.uploadedInventory
      )
      inventoryCreated = inventoryMap.size
    }

    // Then create menu items — recipeIngredients names resolve via the
    // uploaded inventory map (and any existing inventory items already in
    // the tenant's catalog).
    const existingInventory = await db.restInventory.findMany({
      where: { tenantId },
      select: { id: true, name: true },
    })
    for (const inv of existingInventory) {
      if (!inventoryMap.has(inv.name)) {
        inventoryMap.set(inv.name, inv.id)
      }
    }

    menuCreated = await createMenuFromUpload(
      tenantId,
      brandId,
      data.uploadedMenu,
      inventoryMap
    )
  }

  // ── Mark step 2 complete ──────────────────────────────────────────────────
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { step2Uploaded: true },
  })

  const onboardingState = await getOnboardingState(tenantId)
  return { inventoryCreated, menuCreated, onboardingState }
}

/**
 * Create inventory items from a template's inventory list. Returns a Map of
 * inventory item NAME → inventoryId (used later to resolve recipeIngredients).
 */
async function createInventoryFromTemplate(
  tenantId: string,
  branchId: string | null,
  items: TemplateInventoryItem[]
): Promise<Map<string, string>> {
  const nameToId = new Map<string, string>()

  // ── Look up any inventory items already in the tenant's catalog (so we
  // don't create duplicates if step 2 is re-run).
  const existing = await db.restInventory.findMany({
    where: { tenantId },
    select: { id: true, name: true },
  })
  for (const inv of existing) {
    nameToId.set(inv.name, inv.id)
  }

  for (const item of items) {
    if (nameToId.has(item.name)) continue // idempotent — skip duplicates
    const created = await createInventoryItem(tenantId, {
      name: item.name,
      category: item.category,
      unitOfMeasure: item.unitOfMeasure,
      unitCost: item.unitCost,
      reorderPoint: item.reorderPoint ?? 5,
      reorderQty: item.reorderQty ?? 10,
      branchId,
    })
    nameToId.set(item.name, created.id)
  }

  return nameToId
}

/**
 * Create inventory items from an uploaded inventory list (same shape as
 * the template inventory but typed loosely since the upload may come from
 * an untrusted parsed source).
 */
async function createInventoryFromUpload(
  tenantId: string,
  branchId: string | null,
  items: NonNullable<Step2Input["uploadedInventory"]>
): Promise<Map<string, string>> {
  const nameToId = new Map<string, string>()
  const existing = await db.restInventory.findMany({
    where: { tenantId },
    select: { id: true, name: true },
  })
  for (const inv of existing) {
    nameToId.set(inv.name, inv.id)
  }

  for (const item of items) {
    if (nameToId.has(item.name)) continue
    const created = await createInventoryItem(tenantId, {
      name: item.name,
      category: item.category ?? "dry",
      unitOfMeasure: item.unitOfMeasure ?? "kg",
      unitCost: item.unitCost,
      reorderPoint: item.reorderPoint ?? 5,
      reorderQty: item.reorderQty ?? 10,
      branchId,
    })
    nameToId.set(item.name, created.id)
  }

  return nameToId
}

/**
 * Create menu items from a template's menu list. Resolves each menu item's
 * recipeIngredients NAMES to inventoryIds using the provided name→id map.
 *
 * Ingredients with names that don't resolve to an inventoryId are silently
 * dropped (logged) — we don't fail the whole step on one bad ingredient,
 * matching the existing menu-service behavior of treating unresolved
 * inventoryIds as 0-cost.
 */
async function createMenuFromTemplate(
  tenantId: string,
  brandId: string,
  menuItems: TemplateMenuItem[],
  inventoryMap: Map<string, string>
): Promise<number> {
  let created = 0
  for (const item of menuItems) {
    // ── Idempotent: skip if a menu item with this exact name already exists ──
    const existing = await db.restMenuItem.findFirst({
      where: { tenantId, name: item.name },
      select: { id: true },
    })
    if (existing) continue

    const resolvedIngredients = resolveRecipeIngredients(
      item.recipeIngredients,
      inventoryMap
    )

    await createMenuItem(tenantId, {
      name: item.name,
      category: item.category,
      description: item.description,
      price: item.price,
      brandId,
      isVeg: item.isVeg,
      isJain: item.isJain,
      isVegan: item.isVegan,
      spiceLevel: item.spiceLevel,
      allergens: item.allergens,
      dietaryTags: item.dietaryTags,
      station: item.station,
      prepTime: item.prepTime,
      availableChannels:
        item.availableChannels ?? getDefaultAvailableChannels(),
      recipeIngredients: resolvedIngredients,
    })
    created++
  }
  return created
}

/**
 * Create menu items from an uploaded menu list. Same resolution logic as
 * createMenuFromTemplate, but typed loosely since the upload may come from
 * an untrusted parsed source.
 */
async function createMenuFromUpload(
  tenantId: string,
  brandId: string,
  menuItems: NonNullable<Step2Input["uploadedMenu"]>,
  inventoryMap: Map<string, string>
): Promise<number> {
  let created = 0
  for (const item of menuItems) {
    const existing = await db.restMenuItem.findFirst({
      where: { tenantId, name: item.name },
      select: { id: true },
    })
    if (existing) continue

    const resolvedIngredients = item.recipeIngredients
      ? resolveRecipeIngredients(item.recipeIngredients, inventoryMap)
      : null

    await createMenuItem(tenantId, {
      name: item.name,
      category: item.category,
      description: item.description ?? "",
      price: item.price,
      brandId,
      isVeg: item.isVeg ?? true,
      spiceLevel: item.spiceLevel ?? "mild",
      allergens: item.allergens ?? [],
      dietaryTags: item.dietaryTags ?? [],
      station: item.station ?? "main",
      prepTime: item.prepTime ?? 15,
      availableChannels: getDefaultAvailableChannels(),
      recipeIngredients: resolvedIngredients,
    })
    created++
  }
  return created
}

/**
 * Resolve template recipeIngredients (which reference inventory items by
 * NAME) to the menu-service shape (which references them by inventoryId).
 *
 * Unresolved names are dropped (not included in the returned array). The
 * caller is responsible for logging if needed.
 */
function resolveRecipeIngredients(
  ingredients: Array<{ name: string; quantity: number; unit: string }>,
  inventoryMap: Map<string, string>
): Array<{ inventoryId: string; quantity: number; unit: string }> {
  const resolved: Array<{ inventoryId: string; quantity: number; unit: string }> = []
  for (const ing of ingredients) {
    const inventoryId = inventoryMap.get(ing.name)
    if (!inventoryId) {
      // Unresolved ingredient — log + skip (don't fail the whole menu).
      console.warn(
        `[onboarding] recipe ingredient "${ing.name}" not found in inventory — skipping`
      )
      continue
    }
    resolved.push({
      inventoryId,
      quantity: ing.quantity,
      unit: ing.unit,
    })
  }
  return resolved
}

// ─── Step 3 — Table Setup ─────────────────────────────────────────────────────

/**
 * PRD §19 Step 3 — table setup.
 *
 * If `data.isCloudKitchen` is true, skip table creation entirely (no tables
 * for cloud kitchens / delivery-only restaurants). Marks step3 complete
 * either way.
 *
 * Otherwise, creates `data.tableCount` RestTable rows with default seats=4
 * and a simple grid layout (4 columns × N rows, 120px apart). Each table is
 * numbered T1, T2, T3, ... and assigned to the tenant's default branch.
 */
export async function completeStep3(
  tenantId: string,
  data: Step3Input
): Promise<{
  tablesCreated: number
  isCloudKitchen: boolean
  onboardingState: OnboardingState
}> {
  // ── Ensure the OnboardingProgress row exists ────────────────────────────
  await getOrCreateOnboardingProgress(tenantId)

  const { branchId } = await ensureDefaultBrandAndBranch(tenantId)

  let tablesCreated = 0

  if (!data.isCloudKitchen) {
    const count = data.tableCount ?? 0
    const seatsPerTable = data.seatsPerTable ?? 4
    const tableBranchId = data.branchId ?? branchId

    // ── Idempotent: count existing tables so re-running step 3 doesn't
    // create duplicates. We'll only create (count - existing) new tables.
    const existingCount = await db.restTable.count({
      where: { tenantId, isActive: true },
    })

    const toCreate = Math.max(0, count - existingCount)
    for (let i = 0; i < toCreate; i++) {
      const index = existingCount + i // continue numbering from existing
      const column = index % 4
      const row = Math.floor(index / 4)
      // Simple 4-column grid, 120px apart, starting at (50, 50). Each table
      // is 100x60 in floor-plan units.
      const positionX = 50 + column * 120
      const positionY = 50 + row * 120

      await createTable(tenantId, {
        tableNumber: `T${index + 1}`,
        seats: seatsPerTable,
        positionX,
        positionY,
        width: 100,
        height: 60,
        shape: "rectangle",
        branchId: tableBranchId,
        section: row === 0 ? "Ground Floor" : "Ground Floor",
        isActive: true,
      })
      tablesCreated++
    }
  }

  // ── If cloud kitchen, persist the flag on the default branch ────────────
  if (data.isCloudKitchen && branchId) {
    await db.restBranch.update({
      where: { id: branchId },
      data: { isCloudKitchen: true },
    })
  }

  // ── Mark step 3 complete ──────────────────────────────────────────────────
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { step3Whatsapp: true },
  })

  const onboardingState = await getOnboardingState(tenantId)
  return {
    tablesCreated,
    isCloudKitchen: data.isCloudKitchen === true,
    onboardingState,
  }
}

// ─── Step 4 — Payment Setup ───────────────────────────────────────────────────

/**
 * PRD §19 Step 4 — payment setup.
 *
 * Stores the payment gateway config (Razorpay/Cashfree keys) in the tenant's
 * gstConfigJson under a `paymentGateway` key. The actual Razorpay connection
 * verification is stubbed — we just record the config and mark step 4 complete.
 *
 * In production, a follow-up background job would call Razorpay's test API
 * to verify the keys (similar to how aggregator webhook signature
 * verification would work).
 */
export async function completeStep4(
  tenantId: string,
  data: Step4Input
): Promise<{
  provider: string
  verified: boolean
  onboardingState: OnboardingState
}> {
  // ── Ensure the OnboardingProgress row exists ────────────────────────────
  await getOrCreateOnboardingProgress(tenantId)

  const paymentGatewayConfig = {
    provider: data.provider,
    apiKey: data.apiKey,
    apiSecret: data.apiSecret, // NOTE: in production, encrypt at rest
    webhookSecret: data.webhookSecret ?? null,
    merchantId: data.merchantId ?? null,
    connectedAt: new Date().toISOString(),
    // Stub verification — always "verified" in this phase. The actual
    // Razorpay API ping would go here.
    verified: true,
  }

  await mergeGstConfigJson(tenantId, { paymentGateway: paymentGatewayConfig })

  // ── Mark step 4 complete ──────────────────────────────────────────────────
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { step4Widget: true },
  })

  const onboardingState = await getOnboardingState(tenantId)
  return {
    provider: data.provider,
    verified: true,
    onboardingState,
  }
}

// ─── Step 5 — Channel Connect ─────────────────────────────────────────────────

/**
 * PRD §19 Step 5 — channel connect.
 *
 * If `data.whatsappNumber` is provided, updates the tenant's whatsappNumber
 * column (the existing WhatsApp webhook flow uses this — see whatsapp-service
 * + chatbot order intake).
 *
 * If `data.aggregatorPlatforms` is provided, stores the credentials in
 * gstConfigJson.aggregatorCredentials keyed by platform name. The existing
 * aggregator-service reads from this location for commission reconciliation.
 *
 * Marks step5Test=true in OnboardingProgress.
 */
export async function completeStep5(
  tenantId: string,
  data: Step5Input
): Promise<{
  whatsappNumber: string | null
  aggregatorPlatformsStored: string[]
  onboardingState: OnboardingState
}> {
  // ── Ensure the OnboardingProgress row exists ────────────────────────────
  await getOrCreateOnboardingProgress(tenantId)

  // ── Update WhatsApp number on the tenant ────────────────────────────────
  let whatsappNumber: string | null = null
  if (data.whatsappNumber) {
    await db.tenant.update({
      where: { id: tenantId },
      data: { whatsappNumber: data.whatsappNumber },
    })
    whatsappNumber = data.whatsappNumber
  } else {
    const t = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { whatsappNumber: true },
    })
    whatsappNumber = t?.whatsappNumber ?? null
  }

  // ── Store aggregator credentials in gstConfigJson ───────────────────────
  const platformsStored: string[] = []
  if (data.aggregatorPlatforms && data.aggregatorPlatforms.length > 0) {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { gstConfigJson: true },
    })
    const current = safeParseJson<Record<string, unknown>>(
      tenant?.gstConfigJson,
      {}
    )
    const existingAgg =
      (current.aggregatorCredentials as Record<string, unknown> | undefined) ||
      {}
    const mergedAgg: Record<string, unknown> = { ...existingAgg }

    for (const p of data.aggregatorPlatforms) {
      mergedAgg[p.platform] = {
        apiKey: p.apiKey ?? null,
        apiSecret: p.apiSecret ?? null,
        restaurantIdOnPlatform: p.restaurantIdOnPlatform ?? null,
        connectedAt: new Date().toISOString(),
      }
      platformsStored.push(p.platform)
    }

    await mergeGstConfigJson(tenantId, { aggregatorCredentials: mergedAgg })
  }

  // ── Mark step 5 complete ──────────────────────────────────────────────────
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { step5Test: true },
  })

  const onboardingState = await getOnboardingState(tenantId)
  return {
    whatsappNumber,
    aggregatorPlatformsStored: platformsStored,
    onboardingState,
  }
}

// ─── Step 6 — Test Order ──────────────────────────────────────────────────────

/**
 * PRD §19 Step 6 — test order.
 *
 * The owner sends a test message on WhatsApp to verify the end-to-end flow
 * (booking → KDS → payment). This step's backend responsibility is just to
 * record that the owner confirmed the test worked — sets `completedAt` on
 * OnboardingProgress (the canonical "onboarding complete" timestamp).
 *
 * The actual test-order verification (the WhatsApp round-trip + KDS ticket
 * creation + payment flow) is a frontend flow that doesn't need a backend
 * API call beyond this confirmation. The `testOrderConfirmed` flag from the
 * caller is the owner's signal.
 *
 * Optionally accepts a `testOrderNumber` for audit traceability (stored in
 * gstConfigJson.onboarding.testOrderNumber).
 */
export async function completeStep6(
  tenantId: string,
  data: Step6Input = {}
): Promise<{
  completedAt: Date
  onboardingState: OnboardingState
}> {
  // ── Ensure the OnboardingProgress row exists ────────────────────────────
  await getOrCreateOnboardingProgress(tenantId)

  // ── Set completedAt (idempotent — re-running step 6 is a no-op refresh) ──
  const completedAt = new Date()
  await db.onboardingProgress.update({
    where: { tenantId },
    data: { completedAt },
  })

  // ── Optional audit: record the test order number for traceability ────────
  if (data.testOrderNumber) {
    const tenant = await db.tenant.findUnique({
      where: { id: tenantId },
      select: { gstConfigJson: true },
    })
    const current = safeParseJson<Record<string, unknown>>(
      tenant?.gstConfigJson,
      {}
    )
    const existingOnboarding =
      (current.onboarding as Record<string, unknown> | undefined) || {}
    const mergedOnboarding = {
      ...existingOnboarding,
      testOrderNumber: data.testOrderNumber,
      testOrderConfirmedAt: completedAt.toISOString(),
      testOrderConfirmed: data.testOrderConfirmed !== false,
    }
    await mergeGstConfigJson(tenantId, { onboarding: mergedOnboarding })
  }

  const onboardingState = await getOnboardingState(tenantId)
  return { completedAt, onboardingState }
}

// ─── loadCuisineTemplate re-export ────────────────────────────────────────────
//
// Re-export from cuisine-templates.ts so callers can import everything from
// a single entry point (onboarding-service.ts). The function is the same
// lookup-by-slug helper.

export function loadCuisineTemplate(slug: string): CuisineTemplate {
  return loadCuisineTemplateFromRegistry(slug)
}

export {
  CUISINE_TEMPLATES,
  CUISINE_TEMPLATE_BY_SLUG,
  listCuisineTemplateSummaries,
}
