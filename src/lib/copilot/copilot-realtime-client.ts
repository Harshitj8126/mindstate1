// src/lib/copilot/copilot-realtime-client.ts
//
// Phase E4 — HTTP client for the copilot-realtime mini-service (port 3006).
//
// The `frontend:navigate` tool handler calls `publishCopilotEvent` to emit
// a Socket.IO event to the frontend subscriber. The mini-service exposes a
// POST /publish endpoint that broadcasts to a tenant's room.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E4)

const COPILOT_REALTIME_URL = process.env.COPILOT_REALTIME_URL || "http://127.0.0.1:3006"

/**
 * Publish a copilot event to a tenant's room. The mini-service broadcasts
 * the event to all connected frontend subscribers in that room.
 *
 * Used by the `frontend:navigate` tool handler to tell the frontend to
 * switch dashboard tabs.
 */
export async function publishCopilotEvent(
  tenantId: string,
  event: string,
  payload: any
): Promise<{ ok: boolean }> {
  try {
    const res = await fetch(`${COPILOT_REALTIME_URL}/publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ room: `tenant:${tenantId}`, event, payload }),
      // Short timeout — if the realtime service is down, we don't want to
      // block the agent loop. The tool still succeeds (the user can navigate
      // manually).
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return { ok: true }
  } catch (err: any) {
    // Don't throw — the caller (frontend:navigate handler) treats this as
    // a soft failure (the tool still succeeds, just without the UI update).
    console.warn("[copilot-realtime-client] publish failed:", err?.message)
    return { ok: false }
  }
}

/**
 * Health check — used by tests to verify the mini-service is running.
 */
export async function checkCopilotRealtimeHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${COPILOT_REALTIME_URL}/health`, {
      signal: AbortSignal.timeout(2000),
    })
    return res.ok
  } catch {
    return false
  }
}
