import { NextRequest, NextResponse } from "next/server"
import { getAuthContext, errorResponse } from "@/lib/api-helpers"
import { getRecentNotifications, markAllNotificationsRead, getUnreadNotificationCount } from "@/lib/push-service"

// ─── GET /api/v1/notifications ──────────────────────────────────────────────
// Returns recent notifications for the tenant's notification center.
// Query params: ?limit=20&unreadOnly=true

export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const params = req.nextUrl.searchParams
  const limit = Number(params.get("limit") || 20)
  const unreadOnly = params.get("unreadOnly") === "true"

  const [notifications, unreadCount] = await Promise.all([
    getRecentNotifications(ctx.tenant.id, limit, unreadOnly),
    getUnreadNotificationCount(ctx.tenant.id),
  ])

  return NextResponse.json({ notifications, unreadCount, total: notifications.length })
}

// ─── POST /api/v1/notifications?action=markAllRead ──────────────────────────
// Mark all notifications as read.

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const action = req.nextUrl.searchParams.get("action")
  if (action === "markAllRead") {
    const count = await markAllNotificationsRead(ctx.tenant.id)
    return NextResponse.json({ success: true, markedRead: count })
  }

  return errorResponse("Unknown action. Use ?action=markAllRead", 400)
}
