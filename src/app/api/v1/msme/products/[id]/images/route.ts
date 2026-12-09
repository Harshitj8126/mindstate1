import { NextRequest } from "next/server"
import { z } from "zod"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { addImage, getImages } from "@/lib/msme-erp/product-image-service"
export const runtime = "nodejs"

const schema = z.object({
  imageUrl: z.string(),
  altText: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
  fileSizeBytes: z.number().int().optional(),
  sortOrder: z.number().int().optional(),
  isPrimary: z.boolean().optional(),
})

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: productId } = await params
  const images = await getImages(ctx.tenant.id, productId)
  return json({ images })
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req); if (!ctx) return errorResponse("Not authenticated", 401)
  const { id: productId } = await params
  let body: any; try { body = await req.json() } catch { return errorResponse("Invalid JSON", 422) }
  const parsed = schema.safeParse(body); if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Validation failed", 422)
  try {
    const image = await addImage(ctx.tenant.id, { productId, ...parsed.data })
    return json({ image }, 201)
  } catch (err: any) {
    return errorResponse(err?.message || "Failed to add image", 422)
  }
}
