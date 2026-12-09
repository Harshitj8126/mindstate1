// ════════════════════════════════════════════════════════════════════════════
// PHASE 2 — PRIVATE NOTE SERVICE
//
// Internal notes on a conversation. NEVER delivered to the customer — the
// PrivateNote model is separate from Message, so there's no code path that
// could accidentally send a note to the customer. The reply route persists
// Messages; this service persists PrivateNotes. They share a conversationId
// but live in different tables.
//
// Phase 2 contract:
//   - addPrivateNote: creates a PrivateNote row. The author's display name
//     is denormalized into the row so the note survives even if the author
//     is later soft-deleted (their User row stays, but the name is right
//     there on the note row for display).
//   - listPrivateNotes: lists all notes for a conversation. Server-side
//     scope enforcement — a scoped-out teammate CANNOT list notes on a
//     conversation they can't see.
//   - deletePrivateNote: deletes a note. Only the author OR the tenant
//     owner can delete.
// ════════════════════════════════════════════════════════════════════════════

import { db } from "./db"
import type { AuthContext } from "./api-helpers"
import { assertCanAccessConversation, isOwner } from "./inbox-service"

export interface PrivateNoteRow {
  id: string
  conversationId: string
  authorId: string | null
  authorName: string
  content: string
  createdAt: string
  updatedAt: string
}

// ─── Add a private note ────────────────────────────────────────────────────
export async function addPrivateNote(
  ctx: AuthContext,
  conversationId: string,
  content: string
): Promise<PrivateNoteRow> {
  // Scope check — server-side enforcement.
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  const trimmed = content.trim()
  if (!trimmed) throw new Error("Note content is required")

  const author = await db.user.findUnique({
    where: { id: ctx.user.id },
    select: { name: true, email: true },
  })
  const authorName = author?.name || author?.email || "Teammate"

  const note = await db.privateNote.create({
    data: {
      tenantId: ctx.tenant.id,
      conversationId,
      authorId: ctx.user.id,
      authorName,
      content: trimmed,
    },
  })

  return {
    id: note.id,
    conversationId: note.conversationId,
    authorId: note.authorId,
    authorName: note.authorName,
    content: note.content,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  }
}

// ─── List private notes for a conversation ────────────────────────────────
export async function listPrivateNotes(
  ctx: AuthContext,
  conversationId: string
): Promise<PrivateNoteRow[]> {
  // Scope check — server-side enforcement.
  const canAccess = await assertCanAccessConversation(ctx, conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  const notes = await db.privateNote.findMany({
    where: { conversationId, tenantId: ctx.tenant.id },
    orderBy: { createdAt: "asc" },
    select: {
      id: true, conversationId: true, authorId: true, authorName: true,
      content: true, createdAt: true, updatedAt: true,
    },
  })

  return notes.map((n) => ({
    id: n.id,
    conversationId: n.conversationId,
    authorId: n.authorId,
    authorName: n.authorName,
    content: n.content,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
  }))
}

// ─── Delete a private note ────────────────────────────────────────────────
// Only the author OR the tenant owner can delete. The note must belong to
// the tenant (tenantId isolation).
export async function deletePrivateNote(
  ctx: AuthContext,
  noteId: string
): Promise<{ ok: true }> {
  const note = await db.privateNote.findFirst({
    where: { id: noteId, tenantId: ctx.tenant.id },
    select: { id: true, authorId: true, conversationId: true },
  })
  if (!note) throw new Error("Note not found")

  // Authorization: author OR owner.
  const isAuthor = note.authorId === ctx.user.id
  if (!isAuthor && !isOwner(ctx)) {
    throw new Error("Not authorized to delete this note")
  }

  // Scope check — make sure the note's conversation is in the user's scope.
  // Even the author needs to still have access to the conversation at
  // deletion time (e.g. their scope may have been tightened after they
  // wrote the note).
  const canAccess = await assertCanAccessConversation(ctx, note.conversationId)
  if (!canAccess) throw new Error("Not authorized to access this conversation")

  await db.privateNote.delete({ where: { id: noteId } })
  return { ok: true }
}
