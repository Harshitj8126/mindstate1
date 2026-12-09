// storefront-ai-chat.tsx — Phase D Gap Fix: ASSET Consumer AI Chat Widget
//
// A floating chat widget that appears on the public storefront page (/asset/[slug]).
// Consumers can interact with the ASSET Consumer AI to discover, compare, inquire,
// and get recommendations across ALL businesses on ASSET — scoped to the current
// business when opened from a specific storefront.
//
// Auth: Uses a Firebase ID token from the ASSET mobile app. If the consumer is
// not authenticated (browsing on web), the AI chat works in a "guest mode" that
// can answer FAQs about the business but cannot create inquiries or track orders.
//
// Used by: src/app/asset/[slug]/storefront-page-client.tsx (inserted as a floating
// button + chat panel at the bottom-right of the page).

"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import { Sparkles, Send, X, MessageSquare, Loader2, ChevronUp } from "lucide-react"
import { cn } from "@/lib/utils"

// ─── Types ──────────────────────────────────────────────────────────────────

interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  timestamp: number
}

// ─── Main component ─────────────────────────────────────────────────────────

export function StorefrontAiChat({
  storefrontName,
  storefrontSlug,
  businessId,
}: {
  storefrontName: string
  storefrontSlug: string
  businessId?: string  // when set, the AI is scoped to this business
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [sessionId, setSessionId] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [authToken, setAuthToken] = useState<string | null>(null)

  // ─── Load suggestions on mount ───────────────────────────────────────────
  const loadSuggestions = useCallback(async () => {
    try {
      // Try consumer AI suggestions (requires auth — may 401 in guest mode)
      const headers: Record<string, string> = {}
      if (authToken) headers["Authorization"] = `Bearer ${authToken}`
      const res = await fetch("/api/v1/asset/consumer/ai/suggestions", { headers })
      if (res.ok) {
        const data = await res.json()
        setSuggestions(data.suggestions || [])
      } else {
        // Guest mode fallback — use business-specific suggestions
        setSuggestions([
          `Tell me about ${storefrontName}`,
          "What are your timings?",
          "Do you offer delivery?",
          "What products do you have?",
        ])
      }
    } catch {
      setSuggestions([
        `Tell me about ${storefrontName}`,
        "What are your timings?",
        "Do you offer delivery?",
        "What products do you have?",
      ])
    }
  }, [authToken, storefrontName])

  useEffect(() => { loadSuggestions() }, [loadSuggestions])

  // ─── Auto-scroll to bottom ──────────────────────────────────────────────
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, loading])

  // ─── Send message ─────────────────────────────────────────────────────────
  const send = async (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || loading) return

    // Add user message
    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: trimmed, timestamp: Date.now() }
    setMessages((prev) => [...prev, userMsg])
    setInput("")
    setLoading(true)

    try {
      // Try the authenticated consumer AI endpoint first
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (authToken) headers["Authorization"] = `Bearer ${authToken}`

      // Include businessId in the message context for per-business AI (Feature 7)
      const messageWithContext = businessId
        ? `${trimmed} [Context: This question is about ${storefrontName} (businessId: ${businessId})]`
        : trimmed

      const res = await fetch("/api/v1/asset/consumer/ai/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: messageWithContext,
          sessionId: sessionId || undefined,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        if (data.sessionId) setSessionId(data.sessionId)
        const assistantMsg: ChatMessage = {
          id: data.messageId || `a-${Date.now()}`,
          role: "assistant",
          content: data.response,
          timestamp: Date.now(),
        }
        setMessages((prev) => [...prev, assistantMsg])
      } else if (res.status === 401) {
        // Guest mode — provide a helpful fallback
        const fallback = getGuestFallback(trimmed, storefrontName)
        const assistantMsg: ChatMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: fallback,
          timestamp: Date.now(),
        }
        setMessages((prev) => [...prev, assistantMsg])
      } else {
        throw new Error(`HTTP ${res.status}`)
      }
    } catch (err: any) {
      const errorMsg: ChatMessage = {
        id: `e-${Date.now()}`,
        role: "assistant",
        content: `I'm having trouble connecting right now. Please try again or contact ${storefrontName} directly. 🙏`,
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, errorMsg])
    } finally {
      setLoading(false)
    }
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      send(input)
    }
  }

  return (
    <>
      {/* ─── Floating button (bottom-right) ──────────────────────────────── */}
      {!isOpen && (
        <button
          onClick={() => setIsOpen(true)}
          className="fixed bottom-6 right-6 z-40 h-14 w-14 rounded-full bg-brand text-brand-foreground shadow-lg flex items-center justify-center hover:bg-brand/90 transition active:scale-95"
          aria-label="Open AI Assistant"
        >
          <Sparkles className="w-6 h-6" />
          <span className="absolute -top-1 -right-1 w-5 h-5 bg-green-500 rounded-full border-2 border-background flex items-center justify-center text-[10px] font-bold text-white">
            AI
          </span>
        </button>
      )}

      {/* ─── Chat panel (slides up from bottom) ───────────────────────────── */}
      {isOpen && (
        <div className="fixed bottom-0 right-0 sm:bottom-6 sm:right-6 z-40 w-full sm:w-96 h-[70vh] sm:h-[500px] bg-background border sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between p-3 border-b bg-brand text-brand-foreground">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5" />
              <div>
                <div className="font-semibold text-sm">ASSET AI</div>
                <div className="text-xs opacity-80">Ask me about {storefrontName} or any business</div>
              </div>
            </div>
            <button onClick={() => setIsOpen(false)} className="p-1.5 hover:bg-white/10 rounded-lg transition">
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 space-y-3">
            {messages.length === 0 && !loading && (
              <div className="text-center py-6">
                <div className="w-12 h-12 rounded-full bg-brand/10 flex items-center justify-center mx-auto mb-3">
                  <Sparkles className="w-6 h-6 text-brand" />
                </div>
                <p className="text-sm text-muted-foreground mb-4">
                  Hi! I'm ASSET AI. I can help you discover products, compare prices, find businesses near you, and more.
                </p>
                <div className="grid grid-cols-1 gap-2">
                  {suggestions.slice(0, 4).map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="text-left px-3 py-2 text-sm border rounded-lg hover:bg-accent transition text-foreground"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  "flex flex-col",
                  m.role === "user" ? "items-end" : "items-start"
                )}
              >
                <div
                  className={cn(
                    "max-w-[85%] px-3 py-2 rounded-lg text-sm",
                    m.role === "user"
                      ? "bg-brand text-brand-foreground"
                      : "bg-muted"
                  )}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-3 h-3 animate-spin" /> Thinking…
              </div>
            )}
          </div>

          {/* Input bar */}
          <div className="border-t p-3 flex gap-2 items-end">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask me anything…"
              className="flex-1 resize-none border rounded-lg px-3 py-2 text-sm max-h-24 text-sm bg-background"
              rows={1}
              disabled={loading}
            />
            <button
              onClick={() => send(input)}
              disabled={loading || !input.trim()}
              className="p-2 rounded-lg bg-brand text-brand-foreground hover:bg-brand/90 transition disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </>
  )
}

// ─── Guest mode fallback ─────────────────────────────────────────────────────
// When the consumer is not authenticated (browsing on web without Firebase),
// provide helpful responses about the current business.

function getGuestFallback(message: string, businessName: string): string {
  const lower = message.toLowerCase()
  if (/\b(hi|hello|namaste|hey)\b/i.test(lower)) {
    return `Namaste! Welcome to ${businessName}. How can I help you today? You can ask about our products, timings, delivery, or anything else.`
  }
  if (/\b(time|timing|hour|open|close|when)\b/i.test(lower)) {
    return `${businessName}'s hours are listed on their storefront page. Scroll up to see the hours info card. For specific timing questions, please contact them directly.`
  }
  if (/\b(deliver|delivery)\b/i.test(lower)) {
    return `For delivery options at ${businessName}, please check the info card above or contact them directly. Many businesses on ASSET offer delivery within their city.`
  }
  if (/\b(product|item|sell|stock|price|available)\b/i.test(lower)) {
    return `You can browse ${businessName}'s products by scrolling through the listings above. Each product card shows the price and description. Tap any product to see more details or make an inquiry.`
  }
  if (/\b(contact|phone|call|number)\b/i.test(lower)) {
    return `You can find ${businessName}'s contact information in the info card at the top of the page. Tap the "Chat with us" or phone button to reach them directly.`
  }
  if (/\b(find|search|near me|recommend)\b/i.test(lower)) {
    return `I can help you find businesses near you! For the best experience, download the ASSET mobile app where I can search across all businesses, compare prices, and give personalized recommendations.`
  }
  return `Great question! For detailed help with "${message}", I'd recommend downloading the ASSET mobile app where I can provide full AI assistance — product search, price comparison, order tracking, and more. Meanwhile, you can browse ${businessName}'s products on this page.`
}
