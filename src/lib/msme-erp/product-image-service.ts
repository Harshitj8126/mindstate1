// product-image-service.ts — MSME multi-image per product CRUD.
//
// MSME ERP Phase 1.
//
// Multiple images per product. One isPrimary per product (demote any other
// primary when a new one is set).

import { db } from "../db"

export interface ProductImageInput {
  productId: string
  imageUrl: string
  altText?: string
  width?: number
  height?: number
  fileSizeBytes?: number
  sortOrder?: number
  isPrimary?: boolean
}

export async function addImage(tenantId: string, input: ProductImageInput) {
  // If isPrimary=true, demote any other primary image for the same product.
  if (input.isPrimary) {
    await db.msmeProductImage.updateMany({
      where: { tenantId, productId: input.productId, isPrimary: true },
      data: { isPrimary: false },
    })
  }

  return db.msmeProductImage.create({
    data: {
      tenantId,
      productId: input.productId,
      imageUrl: input.imageUrl,
      altText: input.altText || null,
      width: input.width || null,
      height: input.height || null,
      fileSizeBytes: input.fileSizeBytes || null,
      sortOrder: input.sortOrder ?? 0,
      isPrimary: input.isPrimary ?? false,
    },
  })
}

export async function getImages(tenantId: string, productId: string) {
  return db.msmeProductImage.findMany({
    where: { tenantId, productId },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, imageUrl: true, altText: true, width: true, height: true,
      fileSizeBytes: true, sortOrder: true, isPrimary: true,
    },
  })
}

export async function updateImage(
  tenantId: string,
  imageId: string,
  patch: { altText?: string; sortOrder?: number; isPrimary?: boolean },
) {
  const existing = await db.msmeProductImage.findFirst({
    where: { id: imageId, tenantId },
    select: { id: true, productId: true },
  })
  if (!existing) throw new Error(`Image ${imageId} not found`)

  // If isPrimary=true, demote any other primary image for the same product.
  if (patch.isPrimary === true) {
    await db.msmeProductImage.updateMany({
      where: { tenantId, productId: existing.productId, isPrimary: true, id: { not: imageId } },
      data: { isPrimary: false },
    })
  }

  return db.msmeProductImage.update({
    where: { id: imageId },
    data: {
      ...(patch.altText !== undefined ? { altText: patch.altText } : {}),
      ...(patch.sortOrder !== undefined ? { sortOrder: patch.sortOrder } : {}),
      ...(patch.isPrimary !== undefined ? { isPrimary: patch.isPrimary } : {}),
    },
  })
}

export async function deleteImage(tenantId: string, imageId: string): Promise<void> {
  // Hard delete (image files in S3 managed by existing file-upload service).
  await db.msmeProductImage.deleteMany({ where: { id: imageId, tenantId } })
}

export async function setPrimaryImage(
  tenantId: string,
  productId: string,
  imageId: string,
): Promise<void> {
  const image = await db.msmeProductImage.findFirst({
    where: { id: imageId, tenantId, productId },
    select: { id: true },
  })
  if (!image) throw new Error(`Image ${imageId} not found for product ${productId}`)

  // Demote all other primary images for this product.
  await db.msmeProductImage.updateMany({
    where: { tenantId, productId, isPrimary: true, id: { not: imageId } },
    data: { isPrimary: false },
  })

  // Promote this one.
  await db.msmeProductImage.update({
    where: { id: imageId },
    data: { isPrimary: true },
  })
}
