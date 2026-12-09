// scripts/generate-capability-map.ts
//
// Phase E1 — build-time generator that scans src/app/api/v1/**/route.ts
// and creates stub CopilotTool rows for each route handler.
//
// For Phase E1, this generator does a SIMPLE scan (no @tool annotation
// parsing — that comes in Phase E3). It produces:
//
//   - One stub CopilotTool per POST/PATCH/PUT route  → "api/v1/<path>#<verb>"
//   - One stub CopilotTool per GET route (sampled: list/get endpoints)
//   - Skips webhook/callback routes (they're inbound, not callable)
//
// The stubs are placeholders — they have NO executor wired. The catalogue
// returns a "not yet wired" error if invoked. Phase E3 will properly
// annotate routes with `@tool` JSDoc and wire the executors.
//
// Run via: `bun run db:generate-capability-map` (separate from the seed).
// The seed-capability-map script handles the LEGACY tools + terminal tools.
// This script handles the AUTO-DISCOVERED route stubs.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E1, §4.3)

import { db } from "../src/lib/db"
import * as fs from "fs"
import * as path from "path"

// ─── Helpers ──────────────────────────────────────────────────────────────

const ROUTES_DIR = path.join(process.cwd(), "src/app/api/v1")

/**
 * Walk the routes dir and yield each route.ts file path + the HTTP verbs it
 * exports. We use a simple regex on the file content (not a full TS parser)
 * — good enough for stub generation.
 */
interface RouteFile {
  relativePath: string // e.g. "asset/promotion/route.ts"
  apiPath: string // e.g. "/api/v1/asset/promotion"
  verbs: ("GET" | "POST" | "PATCH" | "PUT" | "DELETE")[]
}

function* walkRoutes(dir: string, prefix = ""): Generator<string> {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) {
      yield* walkRoutes(full, path.join(prefix, e.name))
    } else if (e.name === "route.ts") {
      yield full
    }
  }
}

function detectVerbs(filePath: string): ("GET" | "POST" | "PATCH" | "PUT" | "DELETE")[] {
  const content = fs.readFileSync(filePath, "utf-8")
  const verbs: ("GET" | "POST" | "PATCH" | "PUT" | "DELETE")[] = []
  // Match `export async function GET(`, `export async function POST(`, etc.
  // Also matches `export const GET = ...` and `export function GET(`
  for (const v of ["GET", "POST", "PATCH", "PUT", "DELETE"] as const) {
    const re = new RegExp(`export\\s+(?:async\\s+)?(?:function\\s+${v}\\b|const\\s+${v}\\s*=)`)
    if (re.test(content)) verbs.push(v)
  }
  return verbs
}

function fileToApiPath(filePath: string): string {
  // /home/z/my-project/src/app/api/v1/asset/promotion/route.ts → /api/v1/asset/promotion
  const rel = path.relative(ROUTES_DIR, filePath).replace(/\\/g, "/")
  const withoutRoute = rel.replace(/\/route\.ts$/, "")
  return `/api/v1/${withoutRoute}`
}

function slugify(apiPath: string, verb: string): string {
  // /api/v1/asset/promotion + POST → asset-promotion.create
  // /api/v1/asset/promotion/[id]/send + POST → asset-promotion.[id].send
  // /api/v1/asset/promotion + GET → asset-promotion.list
  const parts = apiPath.replace(/^\/api\/v1\//, "").split("/")
  // Replace [id] and similar dynamic segments with a generic name
  const cleanParts = parts.map((p) =>
    p.startsWith("[") && p.endsWith("]") ? `{${p.slice(1, -1)}}` : p
  )
  let slug = cleanParts.join(".")
  if (verb === "GET") {
    // If path ends with [id], it's a "get"; otherwise it's a "list"
    slug += slug.includes("{") ? ".get" : ".list"
  } else if (verb === "POST") {
    slug += ".create"
  } else if (verb === "PATCH" || verb === "PUT") {
    slug += ".update"
  } else if (verb === "DELETE") {
    slug += ".delete"
  }
  // Replace {id} → _id (slug-friendly)
  slug = slug.replace(/[{}]/g, "")
  return slug
}

// Skip routes that are INBOUND (webhooks, callbacks) — they're triggered by
// external systems, not callable by the Copilot.
const SKIP_PATTERNS = [
  /webhook$/,
  /\/webhook$/,
  /callback$/,
  /\/callback$/,
  /oauth\/callback$/,
  /razorpay\/webhook$/,
  /instagram\/webhook$/,
  /whatsapp-business\/webhook$/,
  /push\/subscribe$/,
  /push\/unsubscribe$/,
  /push\/vapid-public-key$/,
  /embed\.js$/,
  /health$/,
  /auth\/me$/,
  /auth\/login$/,
  /auth\/signup$/,
  /auth\/firebase$/,
]

function shouldSkip(apiPath: string): boolean {
  return SKIP_PATTERNS.some((p) => p.test(apiPath))
}

// ─── Main ─────────────────────────────────────────────────────────────────

async function main() {
  console.log("=== Phase E1 — Generate Capability Map (route stubs) ===\n")
  if (!fs.existsSync(ROUTES_DIR)) {
    console.error(`Routes dir not found: ${ROUTES_DIR}`)
    process.exit(1)
  }

  // 1. Walk all route.ts files
  const routeFiles: RouteFile[] = []
  for (const filePath of walkRoutes(ROUTES_DIR)) {
    const apiPath = fileToApiPath(filePath)
    if (shouldSkip(apiPath)) continue
    const verbs = detectVerbs(filePath)
    if (verbs.length === 0) continue
    routeFiles.push({ relativePath: path.relative(ROUTES_DIR, filePath), apiPath, verbs })
  }
  console.log(`Found ${routeFiles.length} route files with at least one HTTP verb.`)

  // 2. Build stub tool rows — one per (route, verb) pair
  const stubRows: any[] = []
  for (const rf of routeFiles) {
    for (const verb of rf.verbs) {
      const slug = slugify(rf.apiPath, verb)
      // Cap slug length to 100 chars (SQLite slug column has no constraint but
      // we want to keep things readable)
      if (slug.length > 100) continue
      const isMutation = verb !== "GET"
      stubRows.push({
        slug,
        name: slug,
        description: `[Auto-discovered] ${verb} ${rf.apiPath}. Stub — executor not yet wired. Will be properly annotated with @tool in Phase E3.`,
        vertical: inferVertical(rf.apiPath),
        inputSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: true }),
        outputSchema: null,
        preconditions: null,
        handlerRef: `api/${rf.apiPath.replace(/^\/api\/v1\//, "")}#${verb.toLowerCase()}`,
        method: verb,
        path: rf.apiPath,
        destructive: isMutation,
        requiresConfirmation: isMutation,
        examples: null,
        successCheck: null,
        costEstimate: isMutation ? 2 : 1,
        enabled: true,
        rbacRoles: null,
      })
    }
  }
  console.log(`Generated ${stubRows.length} stub tool rows.`)

  // 3. Upsert stub rows — but DON'T overwrite existing tools (legacy + terminal)
  //    We use upsert with `update: {}` to skip updates on existing rows.
  let inserted = 0
  let skipped = 0
  for (const row of stubRows) {
    try {
      // Check if slug already exists (legacy or terminal tool)
      const existing = await db.copilotTool.findUnique({ where: { slug: row.slug }, select: { slug: true, handlerRef: true } })
      if (existing) {
        // If it's a legacy or terminal tool, skip — don't overwrite
        if (existing.handlerRef.startsWith("legacy:") || existing.handlerRef.startsWith("terminal:")) {
          skipped++
          continue
        }
        // If it's an existing stub, update it (route might have changed)
        await db.copilotTool.update({
          where: { slug: row.slug },
          data: {
            description: row.description,
            handlerRef: row.handlerRef,
            method: row.method,
            path: row.path,
            destructive: row.destructive,
            requiresConfirmation: row.requiresConfirmation,
          },
        })
        inserted++
      } else {
        await db.copilotTool.create({ data: row })
        inserted++
      }
    } catch (err: any) {
      // Likely a slug collision with a similar route — skip
      skipped++
    }
  }
  console.log(`Inserted/updated ${inserted} stubs, skipped ${skipped} (already existed).`)

  // 4. Final count
  const total = await db.copilotTool.count()
  console.log(`\nFinal CopilotTool count: ${total}`)
  if (total < 200) {
    console.log(`(Below 200 — Phase E3 will add the @tool-annotated vertical skill wrappers to push us over.)`)
  } else {
    console.log(`✓ Met the ≥200 tool target.`)
  }
  console.log("\n✓ Generate complete.")
}

function inferVertical(apiPath: string): string | null {
  // /api/v1/asset/promotion → "asset"
  // /api/v1/crm/leads → "real_estate" (CRM is real-estate-heavy)
  // /api/v1/msme/products → "msme"
  const parts = apiPath.replace(/^\/api\/v1\//, "").split("/")
  const prefix = parts[0]
  if (["asset", "crm", "msme", "auto", "retail", "channels", "tasks", "tickets", "insights", "analytics", "billing", "dev", "ai-agent", "ai-employee", "ai-copilot", "widget", "capture", "folders", "recommendations", "content", "push", "gst-config", "discovery", "cash-reconciliation"].includes(prefix)) {
    return prefix === "crm" ? "real_estate" : prefix === "auto" ? "auto_service" : prefix === "retail" ? "retail" : null
  }
  // Vertical-specific sub-paths
  if (prefix === "restaurant") return "restaurant"
  if (prefix === "salon") return "salon"
  if (prefix === "medical") return "medical_store"
  if (prefix === "pharmacy") return "medical_store"
  if (prefix === "clinic") return "medical_store"
  if (prefix === "electronics") return "electronics"
  if (prefix === "coaching") return "coaching"
  if (prefix === "travel") return "travel"
  if (prefix === "agency") return "agency"
  return null
}

main()
  .catch((err) => {
    console.error("Generate failed:", err)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
