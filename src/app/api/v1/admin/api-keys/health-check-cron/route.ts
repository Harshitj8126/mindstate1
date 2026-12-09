import { NextRequest } from "next/server"
import { adminJson } from "@/lib/api-helpers"
import { healthCheckCron } from "@/lib/admin/zai-key-service"

export async function POST(req: NextRequest) {
  await healthCheckCron()
  return adminJson({ success: true })
}
