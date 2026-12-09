// scripts/generate-feature-docs.ts
//
// Phase E5 — Feature docs RAG: walks the CopilotTool capability map and emits
// a markdown doc per wired tool, then embeds each doc + indexes it into the
// VectorIndex Prisma table via vector-store.
//
// Run via: `bun run db:generate-feature-docs`
//
// The docs are stored under a special sentinel tenantId="_copilot" +
// chatbotId="_copilot" so they're global (not tenant-scoped). The planner's
// context-builder.ts retrieves them via RAG at S1.
//
// See: backups/AI-COPILOT-ENTERPRISE-20261007/MASTER-PROMPT.md (Phase E5)

import { db } from "../src/lib/db"
import { embed, embeddingsAvailable } from "../src/lib/embeddings"
import { vectorStore } from "../src/lib/vector-store"

const COPILOT_DOCS_TENANT_ID = "_copilot"
const COPILOT_DOCS_CHATBOT_ID = "_copilot"
const COPILOT_DOCS_DOCUMENT_ID = "copilot-tool-docs"

// ─── Doc generator ────────────────────────────────────────────────────────

function parseJsonArray(raw: string | null | undefined): any[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJson(raw: string | null | undefined): any {
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

/**
 * Build a markdown doc for a single CopilotTool row.
 */
function buildToolDoc(row: any): string {
  const slug = row.slug
  const description = row.description || ""
  const inputSchema = parseJson(row.inputSchema) || { type: "object", properties: {} }
  const examples = parseJsonArray(row.examples)
  const preconditions = parseJsonArray(row.preconditions)
  const successCheck = parseJson(row.successCheck)
  const vertical = row.vertical || "Cross-vertical"

  const lines: string[] = []
  lines.push(`# ${slug}`)
  lines.push("")
  lines.push(description)
  lines.push("")

  // Inputs
  lines.push("## Inputs")
  const properties = inputSchema?.properties || {}
  const required = inputSchema?.required || []
  const propKeys = Object.keys(properties)
  if (propKeys.length === 0) {
    lines.push("No inputs required.")
  } else {
    for (const key of propKeys) {
      const spec = properties[key]
      const req = required.includes(key) ? " (required)" : " (optional)"
      const type = spec.type || "any"
      const desc = spec.description || ""
      const enumStr = spec.enum ? ` (one of: ${spec.enum.join(", ")})` : ""
      lines.push(`- \`${key}\` (${type}${req}): ${desc}${enumStr}`)
    }
  }
  lines.push("")

  // Examples
  if (examples.length > 0) {
    lines.push("## Examples")
    for (const ex of examples.slice(0, 3)) {
      lines.push("### Example")
      if (ex.input) lines.push(`Input: \`\`\`json\n${JSON.stringify(ex.input, null, 2)}\n\`\`\``)
      if (ex.output) lines.push(`Output: \`\`\`json\n${JSON.stringify(ex.output, null, 2)}\n\`\`\``)
      lines.push("")
    }
  }

  // Preconditions
  if (preconditions.length > 0) {
    lines.push("## Preconditions")
    for (const p of preconditions) lines.push(`- ${typeof p === "string" ? p : JSON.stringify(p)}`)
    lines.push("")
  } else {
    lines.push("## Preconditions")
    lines.push("None")
    lines.push("")
  }

  // Success criteria
  if (successCheck) {
    lines.push("## Success criteria")
    lines.push(`\`\`\`json\n${JSON.stringify(successCheck, null, 2)}\n\`\`\``)
    lines.push("")
  } else {
    lines.push("## Success criteria")
    lines.push("None (any success result is accepted)")
    lines.push("")
  }

  // Vertical
  lines.push("## Vertical")
  lines.push(vertical)
  lines.push("")

  return lines.join("\n")
}

// ─── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log("=== Phase E5 — Generate Feature Docs ===\n")

  if (!embeddingsAvailable()) {
    console.warn("[generate-feature-docs] Embeddings service not available. Will still emit + store the docs, but they won't be searchable until embeddings are generated.")
  }

  // 1. Load all wired tools (skip api/ stubs)
  const tools = await db.copilotTool.findMany({
    where: {
      enabled: true,
      handlerRef: { not: { startsWith: "api/" } },
    },
    select: {
      slug: true, name: true, description: true, vertical: true,
      inputSchema: true, examples: true, preconditions: true,
      successCheck: true, handlerRef: true,
    },
  })
  console.log(`Found ${tools.length} wired tools to document.`)

  // 2. Clean up old docs (so removed tools don't linger)
  try {
    const deleted = await db.vectorIndex.deleteMany({
      where: { tenantId: COPILOT_DOCS_TENANT_ID, chatbotId: COPILOT_DOCS_CHATBOT_ID },
    })
    if (deleted.count > 0) {
      console.log(`Removed ${deleted.count} old copilot-doc vector entries.`)
    }
  } catch (err: any) {
    console.warn("[generate-feature-docs] Could not delete old docs (non-fatal):", err?.message)
  }

  // 3. Build + embed + index each doc
  let indexed = 0
  let embedFailed = 0
  for (let i = 0; i < tools.length; i++) {
    const tool = tools[i]
    const docText = buildToolDoc(tool)
    const chunkId = `copilot-doc-${tool.slug}`

    try {
      const embedding = await embed(docText)
      if (!embedding || embedding.length === 0) {
        embedFailed++
        continue
      }
      await vectorStore.add(chunkId, embedding, {
        documentId: COPILOT_DOCS_DOCUMENT_ID,
        documentName: `Copilot Tool: ${tool.slug}`,
        chunkIndex: i,
        text: docText,
        tenantId: COPILOT_DOCS_TENANT_ID,
        chatbotId: COPILOT_DOCS_CHATBOT_ID,
        folderName: "Copilot Tool Docs",
        folderDescription: "Auto-generated documentation for the Copilot tool catalogue",
      })
      indexed++
      if (indexed % 10 === 0 || i === tools.length - 1) {
        console.log(`  → indexed ${indexed}/${tools.length} docs...`)
      }
    } catch (err: any) {
      console.warn(`[generate-feature-docs] Failed to index ${tool.slug}:`, err?.message)
      embedFailed++
    }
  }

  console.log(`\n✓ Indexed ${indexed}/${tools.length} feature docs (${embedFailed} embed failures).`)
  console.log("  The planner's context-builder will retrieve these via RAG at S1.")
}

main()
  .catch((err) => {
    console.error("Generate failed:", err)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
