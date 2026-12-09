// ─────────────────────────────────────────────────────────────────────────────
// streaming-helpers.ts — SSE (Server-Sent Events) utilities
//
// Used by:
//   - src/app/api/v1/query/stream/route.ts (the streaming chatbot endpoint)
//
// Provides three primitives:
//   - encodeSSE(event, data)       — serialize an event + JSON data into SSE bytes
//   - parseSSEChunk(chunk)         — parse raw SSE bytes into discrete events
//                                    (used when consuming Z.AI's stream:true body)
//   - createSSEStream(onData)     — wrap a producer callback in a Response with
//                                    the right headers; the callback gets a
//                                    `send(event, data)` function it can call
//                                    from an async loop.
//
// SSE format reference:
//   event: <event-name>\n
//   data: <json string>\n
//   \n  (blank line = end of event)
//
// We ALWAYS JSON-serialize the `data` field (stringify) so consumers can
// JSON.parse it on the other side without ambiguity.
// ─────────────────────────────────────────────────────────────────────────────

const encoder = new TextEncoder()

// ─── encodeSSE — build the SSE wire format for one event ──────────────────────
export function encodeSSE(event: string, data: unknown): Uint8Array {
  const json = typeof data === "string" ? data : JSON.stringify(data)
  // Each event is: `event: <name>\ndata: <json>\n\n`
  // Multi-line `data` is valid SSE (each line prefixed with `data: `), but
  // since our data is always a single-line JSON string we just use one line.
  return encoder.encode(`event: ${event}\ndata: ${json}\n\n`)
}

// ─── parseSSEChunk — parse raw SSE bytes (from a fetch ReadableStream) ────────
//
// Z.AI's `chat.completions.create({stream:true})` returns a ReadableStream of
// SSE-formatted chunks. Each event looks like:
//   data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n
//
// Multiple events can be batched in a single chunk. This function splits them
// and returns an array of {event?, data} objects (event is optional because
// OpenAI-compatible SSE often omits it and uses `data:` only).
export function parseSSEChunk(chunk: Uint8Array): { event?: string; data: string }[] {
  const text = new TextDecoder().decode(chunk)
  const events: { event?: string; data: string }[] = []

  // Split on blank-line boundaries (SSE events are separated by \n\n).
  // Some servers emit \r\n\r\n — handle both.
  const rawEvents = text.split(/\r?\n\r?\n/)
  for (const raw of rawEvents) {
    if (!raw.trim()) continue
    let eventName: string | undefined
    const dataLines: string[] = []
    // Each event is a series of `field: value` lines
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue // comment / heartbeat
      const colonIdx = line.indexOf(":")
      if (colonIdx === -1) continue
      const field = line.slice(0, colonIdx).trim()
      // Per SSE spec: a single leading space after the colon is stripped
      let value = line.slice(colonIdx + 1)
      if (value.startsWith(" ")) value = value.slice(1)
      if (field === "event") eventName = value
      else if (field === "data") dataLines.push(value)
    }
    // If no data lines, this isn't a real event — skip
    if (dataLines.length === 0) continue
    events.push({ event: eventName, data: dataLines.join("\n") })
  }
  return events
}

// ─── Extract a content token from a Z.AI/OpenAI SSE data line ──────────────────
//
// Z.AI streams chunks that look like:
//   data: {"choices":[{"delta":{"content":"Hello"}}]}
//   data: {"choices":[{"delta":{"content":" world"}}]}
//   data: [DONE]
//
// This helper extracts the `content` string from one such `data:` payload.
// Returns "" for non-content deltas (e.g. role-only deltas, [DONE] sentinel).
export function extractDeltaContent(dataStr: string): string {
  if (!dataStr || dataStr === "[DONE]") return ""
  try {
    const obj = JSON.parse(dataStr)
    // Standard OpenAI shape
    const delta = obj?.choices?.[0]?.delta
    if (delta && typeof delta.content === "string") return delta.content
    // Some backends use `message.content` instead of `delta.content`
    const message = obj?.choices?.[0]?.message
    if (message && typeof message.content === "string") return message.content
    // Fallback: top-level content (rare)
    if (typeof obj?.content === "string") return obj.content
    return ""
  } catch {
    return ""
  }
}

// ─── createSSEStream — wrap a producer in an SSE Response ────────────────────
//
// Usage:
//   return createSSEStream(async (send) => {
//     send("meta", { questionType: "inventory", sources: [...] })
//     for await (const token of streamTokens()) {
//       send("token", { chunk: token })
//     }
//     send("done", { responseMs: 1234 })
//   })
//
// The producer callback receives a `send(event, data)` function. Any error
// thrown by the producer is caught and emitted as an `error` event before
// the stream closes.
export function createSSEStream(
  onData: (send: (event: string, data: unknown) => void) => Promise<void>
): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const send = (event: string, data: unknown) => {
        if (closed) return
        try {
          controller.enqueue(encodeSSE(event, data))
        } catch {
          // controller already closed — ignore
        }
      }
      try {
        await onData(send)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        try {
          send("error", { error: "stream_failed", message: message.slice(0, 200) })
        } catch {
          /* ignore */
        }
      } finally {
        closed = true
        try {
          controller.close()
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      // Client disconnected — ReadableStream auto-handles; nothing else to do.
    },
  })

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Disable proxy buffering (Caddy, nginx, Vercel) — we want each event
      // to flush to the client immediately.
      "X-Accel-Buffering": "no",
    },
  })
}
