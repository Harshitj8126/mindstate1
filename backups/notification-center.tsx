"use client"

// ─── Notification Center — Phase 3 ──────────────────────────────────────────
//
// Mobile-first notification center for the dashboard header:
//   - Bell icon with unread count badge
//   - Tap → dropdown (mobile: full-screen sheet; desktop: dropdown panel)
//   - List of notifications: icon, title, body, timestamp, read/unread status
//   - "Mark all as read" button
//   - Notification permission prompt on first load

import { useState, useEffect, useCallback } from "react"
import { Bell, Check, X, ShoppingBag, CreditCard, AlertTriangle, Info } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api-client"

interface NotificationItem {
  id: string
  type: string
  title: string
  body: string
  imageUrl: string | null
  url: string | null
  isRead: boolean
  createdAt: string
}

export function NotificationCenter() {
  const [open, setOpen] = useState(false)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [showPrompt, setShowPrompt] = useState(false)

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.get<{ notifications: NotificationItem[]; unreadCount: number }>(
        "/api/v1/notifications?limit=20"
      )
      setNotifications(res.notifications || [])
      setUnreadCount(res.unreadCount || 0)
    } catch (err) {
      // Silent fail — the notification center is non-critical
    }
  }, [])

  useEffect(() => {
    loadNotifications()
    // Check if we should show the permission prompt
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default" && !localStorage.getItem("ms_push_prompted")) {
        setShowPrompt(true)
      }
    }
  }, [loadNotifications])

  const handleEnablePush = async () => {
    setShowPrompt(false)
    localStorage.setItem("ms_push_prompted", "true")

    try {
      // 1. Request notification permission
      if (!("Notification" in window)) return
      const permission = await Notification.requestPermission()
      if (permission !== "granted") return

      // 2. Get VAPID public key from the server
      const vapidRes = await api.get<{ publicKey: string; enabled: boolean }>(
        "/api/v1/push/vapid-public-key"
      )
      if (!vapidRes.publicKey) {
        console.log("[notifications] Push not enabled on server (dev mode)")
        return
      }

      // 3. Subscribe via PushManager
      if (!("serviceWorker" in navigator)) return
      const reg = await navigator.serviceWorker.ready
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: vapidRes.publicKey,
      })

      // 4. Send subscription to the server
      const subJson = subscription.toJSON()
      await api.post("/api/v1/push/subscribe", {
        endpoint: subJson.endpoint,
        keys: subJson.keys,
      })

      console.log("[notifications] Push subscription saved!")
    } catch (err) {
      console.error("[notifications] Push subscription failed:", err)
    }
  }

  const handleMarkAllRead = async () => {
    try {
      await api.post("/api/v1/notifications?action=markAllRead")
      setUnreadCount(0)
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })))
    } catch (err) {
      console.error("[notifications] Mark all read failed:", err)
    }
  }

  const getNotificationIcon = (type: string) => {
    if (type.startsWith("order")) return <ShoppingBag className="w-4 h-4 text-brand" />
    if (type.startsWith("payment")) return <CreditCard className="w-4 h-4 text-green-600" />
    if (type === "low_stock") return <AlertTriangle className="w-4 h-4 text-amber-600" />
    return <Info className="w-4 h-4 text-muted-foreground" />
  }

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    if (diff < 60000) return "just now"
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" })
  }

  return (
    <>
      {/* ─── Bell icon with unread badge ────────────────────────────────── */}
      <Button
        variant="ghost"
        size="sm"
        className="relative min-w-[44px] min-h-[44px] p-2"
        aria-label="Notifications"
        onClick={() => {
          setOpen(!open)
          if (!open) loadNotifications()
        }}
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </Button>

      {/* ─── Notification permission prompt ─────────────────────────────── */}
      {showPrompt && (
        <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-96 z-50 bg-card border rounded-xl shadow-lg p-4 space-y-3">
          <div className="flex items-start gap-3">
            <Bell className="w-5 h-5 text-brand shrink-0 mt-0.5" />
            <div className="flex-1">
              <div className="font-medium text-sm">Enable notifications?</div>
              <div className="text-xs text-muted-foreground mt-1">
                Get instant alerts when customers place orders or payments are received.
              </div>
            </div>
            <button onClick={() => setShowPrompt(false)} className="text-muted-foreground hover:text-foreground">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="bg-brand hover:bg-brand/90 flex-1 min-h-[44px]" onClick={handleEnablePush}>
              Enable
            </Button>
            <Button size="sm" variant="outline" className="min-h-[44px]" onClick={() => { setShowPrompt(false); localStorage.setItem("ms_push_prompted", "true") }}>
              Later
            </Button>
          </div>
        </div>
      )}

      {/* ─── Notification dropdown (mobile: full-screen sheet; desktop: panel) ── */}
      {open && (
        <div className="fixed inset-0 z-40" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/20 md:bg-transparent" />
          <div
            className={cn(
              "absolute bg-card border shadow-xl overflow-hidden",
              "right-0 top-16 bottom-0 w-full md:w-96 md:top-16 md:bottom-auto md:max-h-[600px] md:rounded-xl",
              "flex flex-col"
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-3 border-b">
              <h3 className="font-medium text-sm">Notifications</h3>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <Button size="sm" variant="ghost" className="text-xs min-h-[36px]" onClick={handleMarkAllRead}>
                    <Check className="w-3 h-3 mr-1" /> Mark all read
                  </Button>
                )}
                <button onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Notification list */}
            <div className="flex-1 overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  <Bell className="w-8 h-8 mx-auto mb-2 opacity-30" />
                  No notifications yet. You'll see order alerts and payment updates here.
                </div>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={cn(
                      "flex gap-3 p-3 border-b hover:bg-accent/50 transition-colors cursor-pointer",
                      !n.isRead && "bg-brand/5"
                    )}
                    onClick={() => {
                      if (n.url) window.location.href = n.url
                    }}
                  >
                    <div className="shrink-0 mt-0.5">{getNotificationIcon(n.type)}</div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm truncate">{n.title}</span>
                        {!n.isRead && <span className="w-2 h-2 rounded-full bg-brand shrink-0" />}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{n.body}</p>
                      <span className="text-[10px] text-muted-foreground/60 mt-1">{formatTime(n.createdAt)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
