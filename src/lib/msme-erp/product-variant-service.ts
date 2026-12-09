// product-variant-service.ts — MSME product variants CRUD.
//
// MSME ERP Phase 1.
//
// Product variants — color / size / style / grade / capacity / length / weight.
// Each variant can be its own InventoryItem (for stock tracking per variant).
// Variant-level price override (null = inherit from product).

import { db } from "../db"

export interface VariantInput {
  productId: string
  variantName: string
  variantSkuCode?: string
  variantBarcode?: string
  attributesJson: Record<string, any>  // { color:"red", size:"L", style:"regular" }
  mrp?: number
  salePrice?: number
  costPrice?: number
  inventoryItemId?: string  // optional — link to InventoryItem for stock tracking
  imageId?: string
  isActive?: boolean
  sortOrder?: number
}

export async function createVariant(tenantId: string, input: VariantInput) {
  // Validate the product exists.
  const product = await db.msmeProduct.findFirst({
    where: { id: input.productId, tenantId, isActive: true },
    select: { id: true, name: true },
  })
  if (!product) throw new Error(`Product ${input.productId} not found or inactive`)

  return db.msmeProductVariant.create({
    data: {
      tenantId,
      productId: input.productId,
      variantName: input.variantName,
      variantSkuCode: input.variantSkuCode || null,
      variantBarcode: input.variantBarcode || null,
      attributesJson: JSON.stringify(input.attributesJson),
      mrp: input.mrp ?? null,
      salePrice: input.salePrice ?? null,
      costPrice: input.costPrice ?? null,
      inventoryItemId: input.inventoryItemId || null,
      imageId: input.imageId || null,
      isActive: input.isActive ?? true,
      sortOrder: input.sortOrder ?? 0,
    },
  })
}

export async function getVariants(tenantId: string, productId: string) {
  return db.msmeProductVariant.findMany({
    where: { tenantId, productId, isActive: true },
    orderBy: { sortOrder: "asc" },
    select: {
      id: true, variantName: true, variantSkuCode: true, variantBarcode: true,
      attributesJson: true, mrp: true, salePrice: true, costPrice: true,
      imageId: true, isActive: true, sortOrder: true,
    },
  })
}

export async function updateVariant(
  tenantId: string,
  variantId: string,
  patch: Partial<VariantInput> & { isActive?: boolean },
) {
  const existing = await db.msmeProductVariant.findFirst({
    where: { id: variantId, tenantId },
    select: { id: true },
  })
  if (!existing) throw new Error(`Variant ${variantId} not found`)

  return db.msmeProductVariant.update({
    where: { id: variantId },
    data: {
      ...(patch.variantName ? { variantName: patch.variantName } : {}),
      ...(patch.variantSkuCode !== undefined ? { variantSkuCode: patch.variantSkuCode || null } : {}),
      ...(patch.variantBarcode !== undefined ? { variantBarcode: patch.variantBarcode || null } : {}),
      ...(patch.attributesJson ? { attributesJson: JSON.stringify(patch.attributesJson) } : {}),
      ...(patch.mrp !== undefined ? { mrp: patch.mrp } : {}),
      ...(patch.salePrice !== undefined ? { salePrice: patch.salePrice } : {}),
      ...(patch.costPrice !== undefined ? { costPrice: patch.costPrice } : {}),
      ...(patch.inventoryItemId !== undefined ? { inventoryItemId: patch.inventoryItemId || null } : {}),
      ...(patch.imageId !== undefined ? { imageId: patch.imageId } : {}),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
    },
  })
}

/**
 * Soft-delete a variant. Refuses if the variant has stock > 0 on the linked
 * InventoryItem.
 */
export async function deleteVariant(tenantId: string, variantId: string): Promise<void> {
  const variant = await db.msmeProductVariant.findFirst({
    where: { id: variantId, tenantId },
    select: { id: true, inventoryItemId: true, variantName: true },
  })
  if (!variant) throw new Error(`Variant ${variantId} not found`)

  // Check stock on linked InventoryItem.
  if (variant.inventoryItemId) {
    const inventory = await db.inventoryItem.findUnique({
      where: { id: variant.inventoryItemId },
      select: { quantityInStock: true },
    })
    if (inventory && inventory.quantityInStock > 0) {
      throw new Error(`Cannot delete a variant with stock (${inventory.quantityInStock} units on hand)`)
    }
  }

  await db.msmeProductVariant.update({
    where: { id: variantId },
    data: { isActive: false },
  })
}
