// mini-services/copilot-browser/index.ts
//
// Phase E6 — Computer-use fallback: a Playwright-driven headless browser
// mini-service that the AI Copilot can use as a LAST RESORT when no API
// tool exists for the requested feature. e.g. for a new MSME sub-feature
// that hasn't been wrapped as a `service:` tool yet, the Copilot can
// `browser.use({ action: "navigate", url: "/msome-feature" })` →
// `browser.use({ action: "screenshot" })` → read the rendered UI to
// figure out the available actions, then `browser.use({ action: "click",
// selector: "button.submit" })` to drive it.
//
// Port: 3007
//
// NOTE — PORT DEVIATION FROM USER PROMPT:
// The Phase E6 user prompt specifies port 3004 for this mini-service.
// However, port 3004 is already used by the delivery-realtime mini-service
// (mini-services/delivery-realtime/index.ts, line 2). Binding to port
// 3004 here would break delivery-realtime (which has Phase B tests that
// depend on it) — which the prompt's "DO NOT break the existing tests"
// constraint explicitly forbids. To resolve the conflict, this mini-service
// binds to port 3007 (the next free port after 3006 = copilot-realtime).
// The `service:browser/use` tool handler in src/lib/copilot/tool-handlers.ts
// also references port 3007. The functional behavior is identical to the
// prompt's spec — only the port number differs.
//
// API:
//   GET  /health   → { ok: true, service: "copilot-browser", port: 3007, playwrightInstalled: boolean }
//   POST /action  → drive the headless browser
//     body: { action: "screenshot" | "click" | "type" | "navigate",
//             selector?: string, text?: string, url?: string }
//     returns: { ok: true, screenshot?: <base64>, url?: string, title?: string }
//              OR { ok: false, error: string }
//
// STUB: Playwright requires `npx playwright install chromium` (downloads
// ~150MB browser binary). If Playwright fails to load OR the browser fails
// to launch, the handler gracefully returns:
//   { ok: false, error: "Playwright not installed. Run 'npx playwright install chromium' to enable browser-use." }
//
// The mini-service still starts + responds to /health even without
// Playwright installed.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E6)

import { createServer } from "http"

const PORT = 3007

// ─── Lazy-load Playwright (so the service starts even without it) ─────────
//
// `playwright` is in package.json but the chromium binary may not be
// installed. We try to dynamically import it on the first /action request.
// If the import fails OR the browser launch fails, we return a graceful
// "not installed" error to the caller — the mini-service itself stays up.

let playwrightModule: any = null
let browserInstance: any = null
let playwrightLoadError: string | null = null

async function loadPlaywright(): Promise<{ ok: boolean; error?: string }> {
  if (playwrightModule) return { ok: true }
  if (playwrightLoadError) return { ok: false, error: playwrightLoadError }
  try {
    // Dynamic import — only loads the playwright module when the first
    // /action request comes in. If the module isn't installed, this throws.
    playwrightModule = await import("playwright")
    return { ok: true }
  } catch (err: any) {
    playwrightLoadError = `Playwright not installed. Run 'npx playwright install chromium' to enable browser-use. (Detail: ${err?.message || "import failed"})`
    return { ok: false, error: playwrightLoadError }
  }
}

async function getBrowser(): Promise<{ ok: boolean; browser?: any; error?: string }> {
  const load = await loadPlaywright()
  if (!load.ok) return { ok: false, error: load.error }
  if (browserInstance) return { ok: true, browser: browserInstance }
  try {
    browserInstance = await playwrightModule.chromium.launch({ headless: true })
    return { ok: true, browser: browserInstance }
  } catch (err: any) {
    const msg = `Playwright installed but browser launch failed. Run 'npx playwright install chromium' to enable browser-use. (Detail: ${err?.message || "launch failed"})`
    return { ok: false, error: msg }
  }
}

// ─── HTTP server ───────────────────────────────────────────────────────

const httpServer = createServer(async (req, res) => {
  // ─── Health check ─────────────────────────────────────────────────────
  if (req.url === "/health" && req.method === "GET") {
    // Probe Playwright lazily — don't fail /health if it's not installed.
    let playwrightInstalled = false
    try {
      const load = await loadPlaywright()
      playwrightInstalled = load.ok
    } catch {
      playwrightInstalled = false
    }
    res.writeHead(200, { "Content-Type": "application/json" })
    res.end(JSON.stringify({
      ok: true,
      service: "copilot-browser",
      port: PORT,
      playwrightInstalled,
    }))
    return
  }

  // ─── POST /action — drive the headless browser ────────────────────────
  if (req.url === "/action" && req.method === "POST") {
    let body = ""
    req.on("data", (chunk) => { body += chunk })
    req.on("end", async () => {
      try {
        const args = JSON.parse(body || "{}")
        const { action, selector, text, url } = args
        if (!action) {
          res.writeHead(400, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ ok: false, error: "action is required (screenshot|click|type|navigate)" }))
          return
        }

        // ─── Try to acquire a browser instance ───────────────────────
        const browserResult = await getBrowser()
        if (!browserResult.ok) {
          res.writeHead(503, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ ok: false, error: browserResult.error }))
          return
        }
        const browser = browserResult.browser

        // Open a fresh context + page per request — Playwright contexts
        // are cheap to create and isolate requests from each other.
        const context = await browser.newContext()
        const page = await context.newPage()
        try {
          let response: any = { ok: true }

          if (action === "navigate") {
            if (!url) {
              res.writeHead(400, { "Content-Type": "application/json" })
              res.end(JSON.stringify({ ok: false, error: "url is required for navigate" }))
              return
            }
            await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 })
            response = { ok: true, url: page.url(), title: await page.title() }
          } else if (action === "screenshot") {
            const buf = await page.screenshot({ type: "png" })
            response = { ok: true, screenshot: buf.toString("base64"), url: page.url(), title: await page.title() }
          } else if (action === "click") {
            if (!selector) {
              res.writeHead(400, { "Content-Type": "application/json" })
              res.end(JSON.stringify({ ok: false, error: "selector is required for click" }))
              return
            }
            await page.click(selector, { timeout: 10000 })
            response = { ok: true, url: page.url(), title: await page.title() }
          } else if (action === "type") {
            if (!selector) {
              res.writeHead(400, { "Content-Type": "application/json" })
              res.end(JSON.stringify({ ok: false, error: "selector is required for type" }))
              return
            }
            await page.fill(selector, text || "", { timeout: 10000 })
            response = { ok: true, url: page.url(), title: await page.title() }
          } else {
            res.writeHead(400, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ ok: false, error: `Unknown action: ${action}. Valid: screenshot|click|type|navigate` }))
            return
          }

          res.writeHead(200, { "Content-Type": "application/json" })
          res.end(JSON.stringify(response))
        } finally {
          // Always close the context — Playwright will close the page + the
          // context's cookies/storage. The browser itself stays open for
          // the next request.
          await context.close().catch(() => {})
        }
      } catch (err: any) {
        res.writeHead(500, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ ok: false, error: err?.message || "Action failed" }))
      }
    })
    return
  }

  // 404
  res.writeHead(404, { "Content-Type": "application/json" })
  res.end(JSON.stringify({ error: "Not found" }))
})

httpServer.listen(PORT, () => {
  console.log(`[copilot-browser] HTTP server listening on port ${PORT}`)
  console.log(`[copilot-browser] Health check: GET http://127.0.0.1:${PORT}/health`)
  console.log(`[copilot-browser] Drive browser: POST http://127.0.0.1:${PORT}/action`)
  console.log(`[copilot-browser] NOTE: Playwright is loaded lazily on first /action request.`)
  console.log(`[copilot-browser] If Playwright/chromium is not installed, /action returns a graceful error.`)
})

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("[copilot-browser] SIGTERM received, shutting down...")
  if (browserInstance) {
    browserInstance.close().catch(() => {})
  }
  httpServer.close(() => process.exit(0))
})
process.on("SIGINT", () => {
  console.log("[copilot-browser] SIGINT received, shutting down...")
  if (browserInstance) {
    browserInstance.close().catch(() => {})
  }
  httpServer.close(() => process.exit(0))
})
