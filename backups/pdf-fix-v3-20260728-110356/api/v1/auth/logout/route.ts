import { json, clearAuthCookie } from "@/lib/api-helpers"

export async function POST() {
  const res = json({ success: true })
  return clearAuthCookie(res)
}
