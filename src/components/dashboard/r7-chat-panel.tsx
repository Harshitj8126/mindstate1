"use client"

// src/components/dashboard/r7-chat-panel.tsx
//
// R7 Personal Assistant — Phase 6: Dashboard Chat Surface.
//
// A chat surface where the owner can interact with R7 from the dashboard
// (same as WhatsApp, but via web). The owner types a message + R7 responds.
//
// Phase 6 Do Not #2: "Do NOT make the dashboard chat surface the primary
// interface. WhatsApp is primary. The dashboard chat is a convenience for
// when the owner is at their computer."
// Phase 6 Do Not #5: "Do NOT use expensive LLMs for the dashboard chat surface.
// The dashboard chat uses Gemini Flash (same as the briefing)."

import { useState, useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Send, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"

interface ChatMessage {
  role: "user" | "assistant"
  content: string
  timestamp: Date
}

export function R7ChatPanel() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [sending, setSending] = useState(false)
  const [history, setHistory] = useState<any[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)

  // Load conversation history on mount
  useEffect(() => {
    async function fetchHistory() {
      try {
        // The dashboard uses a dedicated conversation ID: r7-dashboard-{tenantId}
        // We fetch the conversation's messages from the existing message API
        // (or from the conversation state). For simplicity, we just load recent
        // messages from the conversation.
        // In a real implementation, this would call GET /api/v1/r7/messages
        // (not yet implemented — Phase 6 keeps it simple).
        setHistory([])
      } catch {}
    }
    fetchHistory()
  }, [])

  // Auto-scroll to bottom on new message
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages])

  async function sendMessage() {
    if (!input.trim() || sending) return

    const userMessage: ChatMessage = {
      role: "user",
      content: input,
      timestamp: new Date(),
    }
    setMessages((prev) => [...prev, userMessage])
    setInput("")
    setSending(true)

    try {
      const res = await fetch("/api/v1/r7/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: userMessage.content }),
      })

      if (res.ok) {
        const json = await res.json()
        // The actual response text is sent via WhatsApp + persisted as a
        // Message row. For the dashboard, we show a generic confirmation.
        // In a future iteration, the API can return the response text
        // directly for the dashboard channel.
        const assistantMessage: ChatMessage = {
          role: "assistant",
          content: json.message || json.response || `Done. (Intent: ${json.intent || "unknown"})`,
          timestamp: new Date(),
        }
        setMessages((prev) => [...prev, assistantMessage])
      } else if (res.status === 403) {
        const json = await res.json()
        setMessages((prev) => [...prev, {
          role: "assistant",
          content: json.error || "R7 is not active. Subscribe to R7 to get your AI Chief of Staff.",
          timestamp: new Date(),
        }])
      } else {
        setMessages((prev) => [...prev, {
          role: "assistant",
          content: "I couldn't process that. Please try again.",
          timestamp: new Date(),
        }])
      }
    } catch (err) {
      setMessages((prev) => [...prev, {
        role: "assistant",
        content: "I couldn't connect. Please try again.",
        timestamp: new Date(),
      }])
    }
    setSending(false)
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <div className="border rounded-lg">
      <div ref={scrollRef} className="max-h-64 overflow-y-auto p-3 space-y-2 min-h-[120px]">
        {messages.length === 0 ? (
          <div className="text-sm text-muted-foreground text-center py-4 flex items-center justify-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-600" />
            Ask R7 anything — "brief me", "how much revenue today?", "reorder rice", "approve the promo"
          </div>
        ) : (
          messages.map((m, i) => (
            <div
              key={i}
              className={cn(
                "flex gap-2",
                m.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              {m.role === "assistant" && (
                <div className="w-6 h-6 rounded-full bg-violet-100 dark:bg-violet-950 flex items-center justify-center flex-shrink-0">
                  <Sparkles className="w-3 h-3 text-violet-600" />
                </div>
              )}
              <div
                className={cn(
                  "rounded-lg px-3 py-1.5 text-sm max-w-[80%]",
                  m.role === "user"
                    ? "bg-violet-600 text-white"
                    : "bg-muted",
                )}
              >
                {m.content}
              </div>
            </div>
          ))
        )}
      </div>
      <div className="border-t p-2 flex gap-2">
        <Input
          placeholder="Type a message to R7..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sending}
        />
        <Button onClick={sendMessage} disabled={sending || !input.trim()} size="icon">
          <Send className="w-4 h-4" />
        </Button>
      </div>
    </div>
  )
}
