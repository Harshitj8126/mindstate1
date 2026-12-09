import type { Metadata, Viewport } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import "./globals.css"
import { Toaster } from "@/components/ui/toaster"
import { Toaster as SonnerToaster } from "@/components/ui/sonner"
import { FirebaseAuthSync } from "@/components/auth/firebase-auth-sync"
import { ClientErrorBoundary } from "@/components/shared/client-error-boundary"
import { QueryProvider } from "@/components/providers/query-provider"

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
})

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
})

export const metadata: Metadata = {
  title: "MindStack AI — Powering India's Small Businesses with Personalized AI",
  description:
    "Give your business its own AI — in 15 minutes. White-label AI chatbot that speaks Hindi + English + 12 Indian languages, works on WhatsApp, and syncs live inventory from Tally & Petpooja. Built for India's MSMEs.",
  keywords: [
    "AI chatbot for business India",
    "WhatsApp AI chatbot",
    "Tally inventory sync",
    "white-label AI assistant",
    "MSME AI India",
    "Petpooja integration",
    "Hindi chatbot",
    "multilingual chatbot India",
    "restaurant chatbot India",
    "medical store chatbot",
  ],
  authors: [{ name: "MindStack AI / TRIPLE A" }],
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "MindStack AI",
  },
  openGraph: {
    title: "MindStack AI — Give Your Business Its Own AI",
    description:
      "Powered by your documents. Speaks Hindi + English + 12 Indian languages. Works on WhatsApp. 15-minute setup, under ₹2,000/month.",
    siteName: "MindStack AI",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "MindStack AI — Give Your Business Its Own AI",
    description:
      "White-label AI chatbot + live inventory sync for India's MSMEs. 15-minute setup.",
  },
}

export const viewport: Viewport = {
  themeColor: "#145A32",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/icon-192.png" type="image/png" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <meta name="theme-color" content="#145A32" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="MindStack AI" />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {/* ClientErrorBoundary: catches any client-side exception and shows
            a friendly "Try again" button instead of the blank "Application
            error" screen. This is the safety net for when the server is
            momentarily down or a component throws during hydration. */}
        <ClientErrorBoundary>
          <QueryProvider>
            <FirebaseAuthSync />
            {children}
            <Toaster />
            <SonnerToaster position="top-right" richColors />
          </QueryProvider>
        </ClientErrorBoundary>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').catch(function(e) {
                    console.log('SW registration failed:', e);
                  });
                });
              }
            `,
          }}
        />
      </body>
    </html>
  )
}
