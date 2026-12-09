// ONDC Beckn protocol — search
import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
import { db } from "@/lib/db"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const query = body?.intent?.item?.descriptor?.name || body?.query || ""
  // Search published ASSET listings
  const listings = await db.assetListing.findMany({
    where: { isPublished: true, OR: [{ title: { contains: query } }, { description: { contains: query } }] },
    take: 50,
    select: { id: true, title: true, description: true, sellingPrice: true, images: true, category: true, tenantId: true },
  })
  return json({ context: body?.context || {}, message: { catalog: { "bpp/providers": [{ id: "mindstack", items: listings.map(l => ({ id: l.id, descriptor: { name: l.title, short_desc: l.description || "" }, price: { currency: "INR", value: String(l.sellingPrice) } })) }] } } })
}
