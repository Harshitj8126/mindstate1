import { db } from "@/lib/db"
import { json } from "@/lib/api-helpers"

export async function GET() {
  const checks: Record<string, "ok" | "degraded" | "down"> = {
    database: "down",
    api: "ok",
  }

  try {
    await db.$queryRaw`SELECT 1`
    checks.database = "ok"
  } catch {
    checks.database = "down"
  }

  const status = Object.values(checks).every((v) => v === "ok") ? "ok" : "degraded"

  return json({
    status,
    service: "MindStack AI",
    version: "1.0.0",
    timestamp: new Date().toISOString(),
    checks,
  })
}
