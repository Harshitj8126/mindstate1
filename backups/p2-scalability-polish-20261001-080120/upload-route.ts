import { NextRequest } from "next/server"
import * as fs from "fs/promises"
import * as path from "path"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse } from "@/lib/api-helpers"
import { invalidateTenantCache } from "@/lib/retrieval"
import { extractText, extractWarrantyCard } from "@/lib/document-extraction"
import { chunkText as smartChunkText, termFrequency } from "@/lib/text-processing"
import { embed, embedBatch, isZeroEmbedding } from "@/lib/embeddings"
import { vectorStore } from "@/lib/vector-store"

export const runtime = "nodejs"
export const maxDuration = 120 // 2 minutes — large PDFs can take 30-60s

// ─── POST /api/v1/documents/upload ────────────────────────────────────────────
//
// Enterprise document upload — accepts a multipart FormData with:
//   - file: the uploaded file (Blob)
//   - chatbotId: which chatbot this document belongs to
//   - folderId: optional folder (knowledge folder)
//
// Query params:
//   - ?structured=warranty — for the electronics warranty-card flow (uses VLM OCR)
//
// Flow:
//   1. Auth check (must be authenticated)
//   2. Read the FormData, extract the file + metadata
//   3. Save the raw file to upload/docs/<cuid>.<ext>
//   4. Extract text (PDF/docx/xlsx/csv/image/txt)
//   5. If ?structured=warranty, also run warranty card extraction (VLM)
//   6. Chunk the text into DocumentChunk rows (with embeddings)
//   7. Create KnowledgeDocument row (status: "active")
//   8. Invalidate the tenant's retrieval cache
//   9. Return { document: { id, filename, chunkCount, pageCount, ... } }
//
// This route was MISSING — the frontend POSTed to /api/v1/documents/upload but
// the route file didn't exist, so Next.js resolved the URL to the dynamic
// [id]/route.ts (which only has DELETE) → 405 Method Not Allowed. This is the
// fix for the persistent document upload 405 error.

const ACCEPTED_TYPES = new Set([
  "pdf", "docx", "xlsx", "csv", "txt",
  "png", "jpg", "jpeg", "gif", "webp",
])

const MAX_FILE_SIZE = 50 * 1024 * 1024 // 50 MB

function getFileExtension(filename: string): string {
  const parts = filename.toLowerCase().split(".")
  return parts.length > 1 ? parts[parts.length - 1] : ""
}

function getMimeType(ext: string): string {
  const map: Record<string, string> = {
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    csv: "text/csv",
    txt: "text/plain",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
  }
  return map[ext] || "application/octet-stream"
}

export async function POST(req: NextRequest) {
  try {
    // ─── Auth check ──────────────────────────────────────────────────────
    const ctx = await getAuthContext(req)
    if (!ctx) return errorResponse("Not authenticated", 401)

    // ─── Parse FormData ──────────────────────────────────────────────────
    const formData = await req.formData()
    const file = formData.get("file") as File | null
    const chatbotId = formData.get("chatbotId") as string | null
    const folderId = (formData.get("folderId") as string | null) || undefined

    if (!file) return errorResponse("No file provided", 422)
    if (!chatbotId) return errorResponse("chatbotId is required", 422)

    // ─── Validate file size ─────────────────────────────────────────────
    if (file.size > MAX_FILE_SIZE) {
      return errorResponse("File too large. Maximum 50 MB.", 413)
    }

    // ─── Validate file type ──────────────────────────────────────────────
    const originalName = file.name || "upload"
    const ext = getFileExtension(originalName)
    if (!ACCEPTED_TYPES.has(ext)) {
      return errorResponse(
        `Unsupported file type: .${ext}. Accepted: pdf, docx, xlsx, csv, txt, png, jpg, jpeg, gif, webp`,
        422,
      )
    }

    // ─── Verify chatbot belongs to this tenant ─────────────────────────
    const chatbot = await db.chatbot.findFirst({
      where: { id: chatbotId, tenantId: ctx.tenant.id },
      select: { id: true },
    })
    if (!chatbot) return errorResponse("Chatbot not found", 404)

    // ─── Verify folder if provided ───────────────────────────────────────
    if (folderId) {
      const folder = await db.knowledgeFolder.findFirst({
        where: { id: folderId, tenantId: ctx.tenant.id },
        select: { id: true },
      })
      if (!folder) return errorResponse("Folder not found", 404)
    }

    // ─── Read the file buffer ────────────────────────────────────────────
    const arrayBuffer = await file.arrayBuffer()
    const buffer = Buffer.from(arrayBuffer)

    // ─── Save raw file to disk ───────────────────────────────────────────
    const docId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const savedFilename = `${docId}.${ext}`
    const uploadDir = path.join(process.cwd(), "upload", "docs")
    const filePath = path.join(uploadDir, savedFilename)

    try {
      await fs.mkdir(uploadDir, { recursive: true })
      await fs.writeFile(filePath, buffer)
    } catch (err) {
      console.error("[documents/upload] Failed to save file:", err)
      return errorResponse("Failed to save uploaded file", 500)
    }

    // ─── Extract text ────────────────────────────────────────────────────
    let extractedText = ""
    let pageCount = 1
    let extractionMethod = "txt"
    try {
      const result = await extractText(buffer, originalName)
      extractedText = result.text || ""
      pageCount = result.pageCount || 1
      extractionMethod = result.method || "txt"
    } catch (err: any) {
      console.error("[documents/upload] Text extraction failed:", err?.message || err)
      // Still create the document with an error status so the user can see it
      const doc = await db.knowledgeDocument.create({
        data: {
          tenantId: ctx.tenant.id,
          chatbotId,
          folderId: folderId || null,
          filename: savedFilename,
          originalName,
          fileType: ext,
          content: "",
          status: "error",
          chunkCount: 0,
          pageCount,
          errorMessage: err?.message || "Text extraction failed",
        },
      })
      return json({ document: { id: doc.id, filename: savedFilename, chunkCount: 0, pageCount, status: "error", error: doc.errorMessage } })
    }

    // ─── Structured extraction (warranty card) ──────────────────────────
    const url = new URL(req.url)
    const structured = url.searchParams.get("structured")
    let structuredData: any = undefined
    if (structured === "warranty" && ["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) {
      try {
        structuredData = await extractWarrantyCard(buffer, originalName)
      } catch (err) {
        console.error("[documents/upload] Warranty extraction failed (non-critical):", err)
        // Continue — the document is still useful even without structured data
      }
    }

    // ─── Chunk the text using the smart sentence-aware chunker ─────────
    // Uses the BM25-aware chunker from text-processing.ts (sentence-boundary
    // detection, ~380 words per chunk with 60-word overlap). This is better
    // than the naive char-based chunker that was used before.
    const chunks = smartChunkText(extractedText)

    // ─── Create document + chunks in a transaction ───────────────────────
    const document = await db.$transaction(async (tx) => {
      const doc = await tx.knowledgeDocument.create({
        data: {
          tenantId: ctx.tenant.id,
          chatbotId,
          folderId: folderId || null,
          filename: savedFilename,
          originalName,
          fileType: ext,
          content: extractedText,
          status: "active",
          chunkCount: chunks.length,
          pageCount,
          errorMessage: null,
        },
      })

      // Create chunks — with BM25 term frequency map computed at upload time
      // CRITICAL: the terms field must be populated for BM25 retrieval to work.
      // Previously this was JSON.stringify({}) (empty) → BM25 had nothing to
      // score → retrieval returned 0 results → the chatbot never saw the
      // document content → answered from general knowledge instead.
      if (chunks.length > 0) {
        await tx.documentChunk.createMany({
          data: chunks.map((text, i) => {
            const tf = termFrequency(text) // BM25 term frequency map
            return {
              documentId: doc.id,
              tenantId: ctx.tenant.id,
              chatbotId,
              chunkIndex: i,
              text,
              terms: JSON.stringify(tf), // BM25 terms — NOW POPULATED!
              wordCount: text.split(/\s+/).filter(Boolean).length,
              embedding: null, // embeddings computed lazily by reindex
            }
          }),
        })
      }

      return doc
    })

    // ─── Invalidate retrieval cache ─────────────────────────────────────
    invalidateTenantCache(ctx.tenant.id)

    console.log(`[documents/upload] ${originalName} → ${document.id}, ${chunks.length} chunks, ${pageCount} pages`)

    // ─── Fire-and-forget: generate embeddings for the chunks ────────────
    // This runs AFTER the 200 response is sent. The chunks are already
    // searchable via BM25 (terms field is populated). If embeddings succeed,
    // they're ALSO searchable via dense retrieval (semantic matching).
    // If embeddings fail (ML service down), the chunks still work via BM25.
    // We don't block the upload response on this — it's best-effort.
    const createdDocId = document.id
    const chunkTexts = chunks
    const tenantId = ctx.tenant.id
    const chatbotIdResolved = chatbotId
    const docName = originalName
    const folderIdResolved = folderId || null

    // Use setTimeout(0) to run after the response is sent
    setTimeout(async () => {
      try {
        console.log(`[documents/upload] Generating embeddings for ${chunkTexts.length} chunks of "${docName}"...`)

        // Fetch the chunk IDs we just created
        const dbChunks = await db.documentChunk.findMany({
          where: { documentId: createdDocId },
          select: { id: true, text: true, chunkIndex: true },
          orderBy: { chunkIndex: "asc" },
        })

        if (dbChunks.length === 0) return

        // Batch-embed all chunks
        const embeddings = await embedBatch(dbChunks.map((c) => c.text))

        let embedded = 0
        for (let i = 0; i < dbChunks.length; i++) {
          const emb = embeddings[i]
          if (emb && !isZeroEmbedding(emb)) {
            // Update the chunk's embedding in the DB
            await db.documentChunk.update({
              where: { id: dbChunks[i].id },
              data: { embedding: JSON.stringify(Array.from(emb)) },
            })

            // Add to the in-memory vector store + persist to VectorIndex table.
            // The in-memory update is synchronous; the DB write is best-effort
            // (fire-and-forget — non-fatal if it fails, the chatbot still
            // works via BM25 + in-memory cache).
            void vectorStore.add(dbChunks[i].id, emb, {
              documentId: createdDocId,
              documentName: docName,
              chunkIndex: dbChunks[i].chunkIndex,
              text: dbChunks[i].text,
              tenantId,
              chatbotId: chatbotIdResolved,
              folderName: null,
              folderDescription: null,
            })
            embedded++
          }
        }

        console.log(`[documents/upload] Embedded ${embedded}/${dbChunks.length} chunks for "${docName}"`)
      } catch (embErr) {
        console.warn(`[documents/upload] Embedding generation failed (non-critical — BM25 still works):`, embErr)
      }
    }, 100) // 100ms delay — enough for the response to be sent first

    return json({
      document: {
        id: document.id,
        filename: savedFilename,
        originalName,
        fileType: ext,
        chunkCount: chunks.length,
        pageCount,
        status: "active",
        structuredData,
      },
    })
  } catch (err: any) {
    console.error("[documents/upload] Uncaught error:", err)
    return errorResponse(err?.message || "Upload failed", 500)
  }
}

// Old chunkText removed — now using smartChunkText from text-processing.ts
// (sentence-boundary-aware, BM25-compatible term frequency computation)
