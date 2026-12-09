import { json } from "@/lib/api-helpers"
export const runtime = "nodejs"

// ─── GET /api/v1/asset/consumer/ai/health ───────────────────────────────────
// Public health check (no auth required). Used by uptime monitors + the
// ASSET mobile app to verify the AI service is reachable.
export async function GET() {
  return json({ ok: true, service: "asset-consumer-ai", version: "1.0" })
}
