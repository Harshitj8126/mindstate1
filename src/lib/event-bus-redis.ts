// ─── Redis Pub/Sub Backplane (Phase 5) ───────────────────────────────────────
//
// Optional Redis-backed pub/sub for the inbox-event-bus. When REDIS_URL is set
// AND ioredis is installed, events are published to Redis so multiple Node.js
// instances can broadcast to each other (horizontal scaling).
// When REDIS_URL is NOT set OR ioredis is not installed: in-memory only.
//
// This file is a NO-OP stub when ioredis is not installed. The actual Redis
// import is done inside inbox-event-bus.ts (also conditionally) to avoid
// Turbopack's static module resolution trying to bundle a package that
// doesn't exist.

const REDIS_URL = process.env.REDIS_URL || ""
export const isRedisEnabled = !!REDIS_URL

// ─── No-op stubs — the actual Redis pub/sub is handled inside inbox-event-bus.ts
// via dynamic import of "ioredis" (only when REDIS_URL is set). This file
// exists for the API interface but is completely inert in dev mode.

export async function publish(channel: string, event: any): Promise<void> {
  // No-op — handled by inbox-event-bus.ts directly
}

export async function subscribe(
  channel: string,
  listener: (event: any) => void,
): Promise<() => void> {
  // No-op — return unsubscribe function
  return () => {}
}
