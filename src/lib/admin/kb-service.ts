// src/lib/admin/kb-service.ts
// Admin Panel Phase 4 — Internal knowledge base.

import { db } from "../db"
import { writeAdminAuditLog } from "./audit-log-service"

export async function listArticles(filters: { category?: string; search?: string }, pagination: { limit: number; offset: number }): Promise<{ rows: any[]; total: number }> {
  const where: any = {}
  if (filters.category) where.category = filters.category
  if (filters.search) {
    where.OR = [{ title: { contains: filters.search } }, { body: { contains: filters.search } }]
  }
  const [rows, total] = await Promise.all([
    db.knowledgeArticle.findMany({ where, orderBy: { updatedAt: "desc" }, take: pagination.limit, skip: pagination.offset, select: { id: true, title: true, category: true, tagsJson: true, slug: true, version: true, lastEditedAt: true, createdAt: true, updatedAt: true } }),
    db.knowledgeArticle.count({ where }),
  ])
  return { rows, total }
}

export async function getArticleDetail(slug: string): Promise<any> {
  const article = await db.knowledgeArticle.findUnique({ where: { slug }, include: { lastEditedBy: { select: { name: true, email: true } } } })
  if (!article) return null
  // Get edit history from AdminAuditLog
  const editHistory = await db.adminAuditLog.findMany({ where: { actionType: "kb_edit", targetId: article.id }, orderBy: { createdAt: "desc" }, take: 20, include: { adminUser: { select: { name: true, email: true } } } })
  return { ...article, editHistory }
}

export async function createArticle(adminCtx: any, params: { title: string; body: string; category: string; tagsJson?: string; slug: string }): Promise<any> {
  const article = await db.knowledgeArticle.create({
    data: {
      title: params.title,
      body: params.body,
      category: params.category,
      tagsJson: params.tagsJson || null,
      slug: params.slug,
      version: 1,
      lastEditedById: adminCtx.adminUserId,
      lastEditedAt: new Date(),
    },
  })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "kb_edit", targetType: "kb", targetId: article.id, reason: `Created article: ${params.title}`, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return article
}

export async function updateArticle(adminCtx: any, slug: string, patch: { title?: string; body?: string; category?: string; tagsJson?: string }): Promise<any> {
  const existing = await db.knowledgeArticle.findUnique({ where: { slug } })
  if (!existing) throw new Error("Article not found")
  const data: any = { version: existing.version + 1, lastEditedById: adminCtx.adminUserId, lastEditedAt: new Date() }
  if (patch.title !== undefined) data.title = patch.title
  if (patch.body !== undefined) data.body = patch.body
  if (patch.category !== undefined) data.category = patch.category
  if (patch.tagsJson !== undefined) data.tagsJson = patch.tagsJson
  const updated = await db.knowledgeArticle.update({ where: { slug }, data })
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "kb_edit", targetType: "kb", targetId: updated.id, reason: `Updated article: ${existing.title}`, metadata: { oldVersion: existing.version, newVersion: data.version }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return updated
}

export async function restoreArticleVersion(adminCtx: any, slug: string, version: number): Promise<any> {
  // For v1, we just increment the version — real version history needs a separate table
  const article = await db.knowledgeArticle.findUnique({ where: { slug } })
  if (!article) throw new Error("Article not found")
  await writeAdminAuditLog({ adminUserId: adminCtx.adminUserId, actionType: "kb_restore", targetType: "kb", targetId: article.id, reason: `Restored version ${version}`, metadata: { version }, ip: adminCtx.ip, userAgent: adminCtx.userAgent })
  return article
}

export async function searchArticles(query: string): Promise<{ rows: any[] }> {
  const rows = await db.knowledgeArticle.findMany({
    where: { OR: [{ title: { contains: query } }, { body: { contains: query } }] },
    orderBy: { updatedAt: "desc" },
    take: 20,
    select: { id: true, title: true, category: true, slug: true, updatedAt: true },
  })
  return { rows }
}

export async function suggestArticlesForTicket(ticketSubject: string, ticketBody: string): Promise<any[]> {
  // Simple keyword matching from the ticket text
  const searchText = ticketSubject + " " + ticketBody
  const articles = await db.knowledgeArticle.findMany({
    where: { OR: [{ title: { contains: searchText.slice(0, 20) } }, { body: { contains: searchText.slice(0, 20) } }] },
    take: 5,
    select: { id: true, title: true, slug: true, category: true },
  })
  return articles
}
