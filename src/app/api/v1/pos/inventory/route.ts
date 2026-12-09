import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const url = req.nextUrl
  const search = url.searchParams.get("search") || ""
  const category = url.searchParams.get("category")
  const onlyAvailable = url.searchParams.get("available") === "true"
  const page = parseInt(url.searchParams.get("page") || "1")
  const pageSize = Math.min(100, parseInt(url.searchParams.get("pageSize") || "50"))

  const where: any = { tenantId: ctx.tenant.id }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { skuId: { contains: search } },
      { category: { contains: search } },
    ]
  }
  if (category) where.category = category
  if (onlyAvailable) where.isAvailable = true

  const [items, total, categories] = await Promise.all([
    db.inventoryItem.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    db.inventoryItem.count({ where }),
    db.inventoryItem.findMany({
      where: { tenantId: ctx.tenant.id },
      select: { category: true },
      distinct: ["category"],
    }),
  ])

  return json({
    items,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    categories: categories.map((c) => c.category),
  })
}
