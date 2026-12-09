import { NextRequest } from "next/server"
import { adminJson } from "@/lib/api-helpers"
import { alertCheckCron } from "@/lib/admin/zai-key-service"

export async function POST(req: NextRequest) {
  await alertCheckCron()
  return adminJson({ success: true })
}
