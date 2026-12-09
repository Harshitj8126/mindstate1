import { NextResponse, type NextRequest } from "next/server"

// middleware.ts — routing-layer guard.
//
// CRITICAL: All /api/* routes MUST bypass this middleware entirely. API
// routes return strict JSON and must NEVER be redirected to an HTML page
// (login, error boundary, etc.). The matcher below excludes /api from
// middleware execution so auth checks, redirects, and rewrites here can
// never interfere with API responses.

export function middleware(_req: NextRequest) {
  // No-op for now. Reserved for future non-API route guards.
  return NextResponse.next()
}

// Matcher — runs middleware on everything EXCEPT:
//   • /api/*            — API routes return JSON, never touched by middleware
//   • /_next/*          — Next.js internal assets
//   • /favicon.ico, /*.png, /*.svg, /*.jpg — static files
export const config = {
  matcher: [
    "/((?!api|_next|favicon.ico|.*\\.(?:png|svg|jpg|jpeg|gif|webp|ico|js|css|map|txt|woff|woff2)$).*)",
  ],
}
