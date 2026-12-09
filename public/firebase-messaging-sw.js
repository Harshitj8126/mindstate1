// ─── Firebase Messaging Service Worker ──────────────────────────────────────
//
// Handles background push notifications when the dashboard isn't open.
// Firebase Messaging automatically registers this file at /firebase-messaging-sw.js.
//
// For foreground messages, the client-side onMessage handler in firebase-client.ts
// takes over. This SW only fires when the app is in the background or closed.

// Firebase Messaging SW import — only works in the browser
importScripts("https://www.gstatic.com/firebasejs/10.14.0/firebase-app-compat.js")
importScripts("https://www.gstatic.com/firebasejs/10.14.0/firebase-messaging-compat.js")

// Initialize Firebase from env-like config (these are public values, safe to embed)
// In production, replace with your actual Firebase config values
firebase.initializeApp({
  apiKey: "AIzaSyDemo",
  authDomain: "mindstack-ai.firebaseapp.com",
  projectId: "mindstack-ai",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:demo",
})

// Background message handler — shows a notification when a push arrives
// and the app is NOT in the foreground.
const messaging = firebase.messaging()

messaging.onBackgroundMessage((payload) => {
  const { title, body, image, icon, tag, data } = payload.notification || {}
  const notificationOptions = {
    body: body || "",
    icon: icon || "/icon-192.png",
    image: image || undefined, // large image (Android only)
    tag: tag || "mindstack-notification",
    data: data || { url: "/dashboard" },
    badge: "/icon-192.png",
    requireInteraction: false,
    silent: false,
  }

  self.registration.showNotification(title || "MindStack AI", notificationOptions)
})

// Handle notification click — open the dashboard
self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const targetUrl = event.notification.data?.url || "/dashboard"
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      // If a tab is already open, focus it
      for (const client of clientList) {
        if (client.url.includes(targetUrl) && "focus" in client) {
          return client.focus()
        }
      }
      // Otherwise open a new tab
      if (clients.openWindow) {
        return clients.openWindow(targetUrl)
      }
    }),
  )
})
