"use client"

import { useState, useRef, useEffect, useCallback } from "react"
import { Send, X, MessageCircle, Bot, User, Loader2 } from "lucide-react"

export interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  cached?: boolean
  modelUsed?: string
  responseMs?: number
  confidence?: number
  escalated?: boolean
  fallback?: boolean
  knowledgeSource?: "business-docs" | "general" | "inventory"
}

interface ChatWindowProps {
  // Public mode: fetches widget config from API by chatbotId, no auth
  // Demo mode: uses demo backend
  // Preview mode: uses provided config + authenticated /api/v1/query
  mode: "public" | "demo" | "preview"
  chatbotId?: string
  // For preview mode
  config?: {
    name: string
    brandColor: string
    welcomeMsg: string
    fallbackMsg: string
    avatarUrl?: string | null
  }
  // Whether to render the floating launcher button (embedded widget mode)
  floating?: boolean
  // Whether to render inside an existing container (no launcher)
  inline?: boolean
  onClose?: () => void
  className?: string
}

export function ChatWindow({
  mode,
  chatbotId,
  config,
  floating = false,
  inline = false,
  onClose,
  className = "",
}: ChatWindowProps) {
  const [open, setOpen] = useState(inline || !floating)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)
  const [widgetConfig, setWidgetConfig] = useState(config || null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [exchangeCount, setExchangeCount] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const name = widgetConfig?.name || "AI Assistant"
  const brandColor = widgetConfig?.brandColor || "#145A32"
  const welcomeMsg = widgetConfig?.welcomeMsg || "Namaste! How can I help you today?"

  // Fetch widget config for public mode
  useEffect(() => {
    if (mode === "public" && chatbotId && !widgetConfig) {
      fetch(`/api/v1/widget/config?chatbot_id=${chatbotId}`)
        .then((r) => r.json())
        .then((data) => {
          if (data.chatbot) {
            setWidgetConfig({
              name: data.chatbot.name,
              brandColor: data.chatbot.brandColor,
              welcomeMsg: data.chatbot.welcomeMsg,
              fallbackMsg: data.chatbot.fallbackMsg,
              avatarUrl: data.chatbot.avatarUrl,
            })
          }
        })
        .catch(() => {})
    }
  }, [mode, chatbotId, widgetConfig])

  // Initialize welcome message
  useEffect(() => {
    if (messages.length === 0 && widgetConfig) {
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: welcomeMsg,
        },
      ])
    }
  }, [widgetConfig, welcomeMsg, messages.length])

  // Auto-scroll
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [messages, loading])

  // Focus input when opened
  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus()
    }
  }, [open])

  const sendMessage = useCallback(async () => {
    const text = input.trim()
    if (!text || loading) return

    const userMsg: ChatMessage = { id: crypto.randomUUID(), role: "user", content: text }
    setMessages((prev) => [...prev, userMsg])
    setInput("")
    setLoading(true)

    try {
      const body: any = {
        message: text,
        channel: mode === "demo" ? "demo" : "widget",
      }
      if (chatbotId && mode !== "demo") body.chatbotId = chatbotId
      if (sessionId) body.sessionId = sessionId

      const res = await fetch("/api/v1/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      })
      const data = await res.json()

      if (data.sessionId) setSessionId(data.sessionId)

      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        content: data.response,
        cached: data.cached,
        modelUsed: data.modelUsed,
        responseMs: data.responseMs,
        confidence: data.confidence,
        escalated: data.escalated,
        fallback: data.fallback,
        knowledgeSource: data.knowledgeSource,
      }
      setMessages((prev) => [...prev, assistantMsg])
      setExchangeCount((c) => c + 1)

      // After 3 exchanges in demo mode, show CTA
      if (mode === "demo" && exchangeCount >= 2) {
        setTimeout(() => {
          setMessages((prev) => [
            ...prev,
            {
              id: "cta",
              role: "assistant",
              content: "💡 Want this AI for your own business? Build your own in 15 minutes — Start your free trial!",
            },
          ])
        }, 800)
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: widgetConfig?.fallbackMsg || "I'm having trouble responding right now. Please try again.",
        },
      ])
    } finally {
      setLoading(false)
    }
  }, [input, loading, mode, chatbotId, sessionId, exchangeCount, widgetConfig])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  // Floating launcher button
  if (floating && !open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-full px-5 py-3.5 shadow-lg hover:shadow-xl transition-all hover:scale-105 text-white font-medium"
        style={{ backgroundColor: brandColor }}
        aria-label={`Chat with ${name}`}
      >
        <MessageCircle className="w-5 h-5" />
        <span className="hidden sm:inline">Chat with {name}</span>
      </button>
    )
  }

  return (
    <div
      className={`${inline ? "h-full" : "fixed bottom-5 right-5 z-50 w-[calc(100vw-2.5rem)] sm:w-[400px]"} flex flex-col rounded-2xl shadow-2xl overflow-hidden bg-white ${className}`}
      style={{ maxHeight: inline ? "100%" : "600px", height: inline ? "100%" : "min(600px, 80vh)" }}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 text-white" style={{ backgroundColor: brandColor }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-white/20 shrink-0">
            {widgetConfig?.avatarUrl ? (
              <img src={widgetConfig.avatarUrl} alt="" className="w-full h-full rounded-full object-cover" />
            ) : (
              <Bot className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate">{name}</div>
            <div className="text-[11px] text-white/80 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-green-300 animate-pulse-dot" />
              Online · replies instantly
            </div>
          </div>
        </div>
        {floating && (
          <button
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg hover:bg-white/20 transition-colors shrink-0"
            aria-label="Close chat"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        {onClose && !floating && (
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/20 transition-colors shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3 bg-gray-50 scroll-thin">
        {messages.map((m) => (
          <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`flex gap-2 max-w-[85%] ${m.role === "user" ? "flex-row-reverse" : ""}`}>
              <div
                className="flex items-center justify-center w-7 h-7 rounded-full shrink-0 text-white text-xs"
                style={{ backgroundColor: m.role === "user" ? "#6b7280" : brandColor }}
              >
                {m.role === "user" ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
              </div>
              <div>
                <div
                  className={`rounded-2xl px-3.5 py-2 text-sm whitespace-pre-wrap break-words ${
                    m.role === "user"
                      ? "bg-gray-800 text-white rounded-tr-sm"
                      : m.fallback
                      ? "bg-amber-50 text-amber-900 border border-amber-200 rounded-tl-sm"
                      : m.escalated
                      ? "bg-orange-50 text-orange-900 border border-orange-200 rounded-tl-sm"
                      : "bg-white text-gray-900 border border-gray-200 rounded-tl-sm"
                  }`}
                >
                  {m.content}
                </div>
                {m.role === "assistant" && !m.id.startsWith("welcome") && !m.id.startsWith("cta") && (
                  <div className="text-[10px] text-gray-400 mt-0.5 ml-1 flex items-center gap-1 flex-wrap">
                    {m.knowledgeSource === "business-docs" && (
                      <span className="px-1.5 py-0.5 rounded bg-green-50 text-green-700 border border-green-200">📄 From your docs</span>
                    )}
                    {m.knowledgeSource === "general" && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">💡 General knowledge</span>
                    )}
                    {m.knowledgeSource === "inventory" && (
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">📦 Live inventory</span>
                    )}
                    {m.cached ? "⚡ cached" : m.responseMs ? `${m.responseMs}ms` : ""} {m.modelUsed && m.modelUsed !== "rule" ? `· ${m.modelUsed}` : ""}
                  </div>
                )}
              </div>
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="flex gap-2">
              <div className="flex items-center justify-center w-7 h-7 rounded-full text-white text-xs" style={{ backgroundColor: brandColor }}>
                <Bot className="w-3.5 h-3.5" />
              </div>
              <div className="bg-white border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-3">
                <div className="flex gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot" />
                  <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot" style={{ animationDelay: "0.2s" }} />
                  <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot" style={{ animationDelay: "0.4s" }} />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Input */}
      <div className="p-3 bg-white border-t border-gray-200">
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type your message…"
            disabled={loading}
            className="flex-1 px-3.5 py-2.5 rounded-full border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:opacity-50"
            style={{ "--tw-ring-color": brandColor } as any}
          />
          <button
            onClick={sendMessage}
            disabled={loading || !input.trim()}
            className="flex items-center justify-center w-10 h-10 rounded-full text-white disabled:opacity-50 transition-transform hover:scale-105 shrink-0"
            style={{ backgroundColor: brandColor }}
            aria-label="Send message"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>
        {exchangeCount >= 5 && (
          <div className="mt-2 text-center">
            <button
              onClick={() => {
                setMessages((prev) => [
                  ...prev,
                  {
                    id: crypto.randomUUID(),
                    role: "user",
                    content: "I want to speak to a human",
                  },
                ])
                setInput("human")
                setTimeout(() => sendMessage(), 100)
              }}
              className="text-[11px] text-gray-500 hover:text-gray-700 underline"
            >
              Talk to a human
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
