import { NextRequest } from "next/server"
import { json } from "@/lib/api-helpers"
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  return json({ context: body?.context || {}, message: { order: { id: `draft_${Date.now()}`, status: "draft" } } })
}
