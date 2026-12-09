import type { NextConfig } from "next"

// ─── Next.js Config (Dev Mode + Memory Safety) ──────────────────────────────
//
// The 4GB sandbox cannot run `next build` (Turbopack build OOMs at 3.8GB).
// So we run `next dev` with enterprise-grade resilience:
//   - V8 heap limited to 1GB (NODE_OPTIONS in start scripts)
//   - start-stop-daemon (PPID=1, survives shell exit)
//   - prod-watchdog.sh (auto-restart on crash)
//   - api-client.ts (3x retry with exponential backoff)
//
// `output: "standalone"` is kept for when a build eventually succeeds (e.g.
// on a larger CI machine), but it's not required for dev mode.

const nextConfig: NextConfig = {
  // Don't fail on TypeScript errors — faster dev iteration.
  typescript: {
    ignoreBuildErrors: true,
  },
  // Disable double-render (saves memory + CPU).
  reactStrictMode: false,
  // No source maps in production (smaller bundle if we ever build).
  productionBrowserSourceMaps: false,
  // Tree-shake the 1,400+ lucide-react icons.
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  // Standalone output — for future production builds.
  output: "standalone",
  // Allow cross-origin requests from the Z.AI preview panel (prevents the
  // "Cross origin request detected" warning in dev mode).
  allowedDevOrigins: ["*.space-z.ai"],
  // ─── Phase 4 — Coaching ERP Moat + Scale: custom-domain rewrites ───────────
  // Routes `live.{customDomain}` → Jitsi server (reverse proxy) and
  // `parents.{customDomain}` → the parent portal app. Both only fire when
  // the corresponding env vars are set (so dev mode without CUSTOM_DOMAIN
  // is a no-op).
  async rewrites() {
    const customDomain = process.env.CUSTOM_DOMAIN || "localhost"
    const jitsiServer = process.env.JITSI_SERVER_URL || "https://meet.jit.si"
    const rules: { source: string; has?: { type: string; value: string }[]; destination: string }[] = []
    // Only add the live.* + parents.* rewrites when CUSTOM_DOMAIN is set —
    // in dev mode the host header is `localhost` so these would never
    // match, but we skip them entirely to keep the rewrite array clean.
    if (process.env.CUSTOM_DOMAIN) {
      rules.push({
        source: "/:path*",
        has: [{ type: "host", value: `live.${customDomain}` }],
        destination: `${jitsiServer}/:path*`,
      })
      rules.push({
        source: "/:path*",
        has: [{ type: "host", value: `parents.${customDomain}` }],
        destination: "/parent-portal/:path*",
      })
    }
    return rules
  },
}

export default nextConfig
