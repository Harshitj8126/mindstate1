import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const itemIds = body?.intent?.items?.map((i: any) => i.id) || []
  const listings = await db.assetListing.findMany({ where: { id: { in: itemIds }, isPublished: true }, select: { id: true, title: true, sellingPrice: true, quantityInStock: true } })
  return json({ context: body?.context || {}, message: { catalog: { items: listings } } })
}
