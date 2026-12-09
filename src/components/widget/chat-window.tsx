"use client"

// ──────────────────────────────────────────────────────────────────────────────
// MindStack chat widget — streaming + rich content edition.
//
// Modes:
//   - "public"  — fetches widget config from /api/v1/widget/config by chatbotId
//   - "demo"    — marketing page demo bot (channel="demo" on the backend)
//   - "preview" — dashboard "Live Preview" tab (auth-context on backend)
//
// Streaming: POSTs to /api/v1/query/stream and consumes an SSE ReadableStream.
// Rich content: renders RichBlock[] via the RichBlocks component from
//   src/components/widget/rich-blocks.tsx.
// Markdown: rendered via react-markdown (already a project dep).
//
// Reference: docs/RESEARCH-CHATBOT-ARCHITECTURE.md §3.9 (Widget audit + upgrades)
// ──────────────────────────────────────────────────────────────────────────────

import { useState, useRef, useEffect, useCallback, useMemo } from "react"
import ReactMarkdown from "react-markdown"
import {
  Send, X, MessageCircle, Bot, User, Loader2,
  Paperclip, Mic, Square, ArrowDown, FileText,
  Check, CheckCheck, AlertCircle, Quote, Volume2,
} from "lucide-react"
import type { RichBlock, CTA } from "@/lib/rich-response"
import { RichBlocks, AttachmentPreview } from "./rich-blocks"
import { CitationText } from "./citation-text"

// ─── Types ───────────────────────────────────────────────────────────────────
export interface ChatMessage {
  id: string
  role: "user" | "assistant"
  content: string
  rich?: RichBlock[]
  suggestions?: string[]
  cta?: CTA
  sources?: { documentName: string; similarity: number }[]
  attachments?: {
    id: string
    name: string
    type: "image" | "file"
    url?: string
    size?: number
  }[]
  cached?: boolean
  modelUsed?: string
  responseMs?: number
  confidence?: number
  escalated?: boolean
  fallback?: boolean
  knowledgeSource?: string
  streaming?: boolean              // true while waiting for / consuming the stream
  error?: boolean
  audioBase64?: string             // Phase 5: TTS audio reply (base64-encoded MP3)
  audioMimeType?: string
  timestamp: number
}

interface ChatWindowProps {
  mode: "public" | "demo" | "preview"
  chatbotId?: string
  config?: {
    name: string
    brandColor: string
    welcomeMsg: string
    fallbackMsg: string
    avatarUrl?: string | null
  }
  floating?: boolean
  inline?: boolean
  onClose?: () => void
  className?: string
}

interface PendingAttachment {
  id: string
  name: string
  type: "image" | "file"
  url?: string
  size?: number
}

// ─── Constants ────────────────────────────────────────────────────────────────
const ACCEPTED_FILE_TYPES = "image/jpeg,image/png,image/webp,image/gif,.pdf,.txt,.docx,.doc"
const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB

// ─── Helper: scroll-position tracker ─────────────────────────────────────────
function isScrolledToBottom(el: HTMLElement, threshold = 80): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight < threshold
}

// ─── Main component ───────────────────────────────────────────────────────────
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
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([])
  const [isRecording, setIsRecording] = useState(false)
  const [recordingSeconds, setRecordingSeconds] = useState(0)
  const [isAtBottom, setIsAtBottom] = useState(true)
  const [hasNewMessages, setHasNewMessages] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordingChunksRef = useRef<Blob[]>([])
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)

  const name = widgetConfig?.name || "AI Assistant"
  const brandColor = widgetConfig?.brandColor || "#145A32"
  const welcomeMsg = widgetConfig?.welcomeMsg || "Namaste! How can I help you today?"

  // ─── Fetch widget config for public mode ────────────────────────────────────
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

  // ─── Initialize welcome message ─────────────────────────────────────────────
  useEffect(() => {
    if (messages.length === 0 && widgetConfig) {
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          content: welcomeMsg,
          timestamp: Date.now(),
        },
      ])
    }
  }, [widgetConfig, welcomeMsg, messages.length])

  // ─── Auto-scroll handling ───────────────────────────────────────────────────
  // Only force-scroll if the user is already near the bottom (they haven't
  // scrolled up to read earlier messages). If they have scrolled up, show a
  // "New messages ↓" pill instead.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (isAtBottom) {
      el.scrollTop = el.scrollHeight
      setHasNewMessages(false)
    } else {
      // New content arrived while user was scrolled up — show the pill
      setHasNewMessages(true)
    }
  }, [messages, isAtBottom])

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const atBottom = isScrolledToBottom(el)
    setIsAtBottom(atBottom)
    if (atBottom) setHasNewMessages(false)
  }, [])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    setIsAtBottom(true)
    setHasNewMessages(false)
  }, [])

  // ─── Focus input when opened ─────────────────────────────────────────────────
  useEffect(() => {
    if (open && inputRef.current && !isRecording) {
      inputRef.current.focus()
    }
  }, [open, isRecording])

  // ─── Auto-resize textarea ────────────────────────────────────────────────────
  const resizeTextarea = useCallback(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = Math.min(el.scrollHeight, 120) + "px"
  }, [])

  useEffect(() => {
    resizeTextarea()
  }, [input, resizeTextarea])

  // ─── Cleanup on unmount ──────────────────────────────────────────────────────
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) abortControllerRef.current.abort()
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop()
      }
    }
  }, [])

  // ─── Action handler (defined later — see handleRichAction after sendMessage) ──
  // handleRichAction is declared after sendMessage (it depends on sendMessage)

  // ─── File attachment ─────────────────────────────────────────────────────────
  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    const newAttachments: PendingAttachment[] = []
    for (const file of Array.from(files)) {
      if (file.size > MAX_FILE_SIZE) {
        // Skip silently — could add a toast here later
        continue
      }
      const type: "image" | "file" = file.type.startsWith("image/") ? "image" : "file"
      const url = type === "image" ? URL.createObjectURL(file) : undefined
      newAttachments.push({
        id: crypto.randomUUID(),
        name: file.name,
        type,
        url,
        size: file.size,
      })
    }
    if (newAttachments.length > 0) {
      setPendingAttachments((prev) => [...prev, ...newAttachments])
    }
    // Reset the file input so the same file can be selected again later
    if (fileInputRef.current) fileInputRef.current.value = ""
  }, [])

  const removeAttachment = useCallback((id: string) => {
    setPendingAttachments((prev) => {
      const found = prev.find((a) => a.id === id)
      if (found?.url?.startsWith("blob:")) URL.revokeObjectURL(found.url)
      return prev.filter((a) => a.id !== id)
    })
  }, [])

  // ─── Voice recording ─────────────────────────────────────────────────────────
  const toggleRecording = useCallback(async () => {
    if (isRecording) {
      // Stop
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop()
      }
      return
    }
    // Start
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/mp4"
      const recorder = new MediaRecorder(stream, { mimeType })
      recordingChunksRef.current = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordingChunksRef.current.push(e.data)
      }
      recorder.onstop = async () => {
        const blob = new Blob(recordingChunksRef.current, { type: mimeType })
        // Stop the timer + tracks
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current)
          recordingTimerRef.current = null
        }
        setRecordingSeconds(0)
        stream.getTracks().forEach((t) => t.stop())
        setIsRecording(false)

        // ─── Phase 5: Send audio to /api/v1/query/voice for ASR + RAG + TTS ──
        if (blob.size < 1024) return // too small, probably accidental

        // Show a "transcribing..." message
        const userMsg: ChatMessage = {
          id: crypto.randomUUID(),
          role: "user",
          content: "🎤 Voice message...",
          timestamp: Date.now(),
        }
        const assistantId = crypto.randomUUID()
        const assistantMsg: ChatMessage = {
          id: assistantId,
          role: "assistant",
          content: "",
          streaming: true,
          timestamp: Date.now(),
        }
        setMessages((prev) => [...prev, userMsg, assistantMsg])
        setLoading(true)

        try {
          const formData = new FormData()
          formData.append("audio", blob, `voice.${mimeType.includes("webm") ? "webm" : "m4a"}`)
          formData.append("mimeType", mimeType)
          formData.append("includeTTS", "true")
          if (chatbotId && mode !== "demo") formData.append("chatbotId", chatbotId)
          if (sessionId) formData.append("sessionId", sessionId)
          if (mode === "demo") formData.append("chatbotId", "demo")

          const response = await fetch("/api/v1/query/voice", {
            method: "POST",
            body: formData,
            credentials: "include",
          })

          if (!response.ok) {
            throw new Error(`Voice query failed: ${response.status}`)
          }

          const data = await response.json()

          // Update the user message with the transcribed text
          setMessages((prev) => prev.map((m) =>
            m.id === userMsg.id ? { ...m, content: data.transcribedText || "(empty transcription)" } : m
          ))

          // Update the assistant message with the response
          setMessages((prev) => prev.map((m) =>
            m.id === assistantId ? {
              ...m,
              content: data.response || "I couldn't process that.",
              streaming: false,
              sources: data.sources,
              confidence: data.confidence,
              audioBase64: data.audioBase64,
              audioMimeType: data.audioMimeType,
            } : m
          ))

          setExchangeCount((c) => c + 1)
          setSessionId(data.sessionId || sessionId)
        } catch (err: any) {
          console.error("[chat-widget] voice query failed:", err)
          setMessages((prev) => prev.map((m) =>
            m.id === assistantId ? {
              ...m,
              content: "I couldn't process your voice message. Please try typing instead.",
              streaming: false,
            } : m
          ))
        } finally {
          setLoading(false)
        }
      }
      recorder.start()
      mediaRecorderRef.current = recorder
      setIsRecording(true)
      setRecordingSeconds(0)
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1)
      }, 1000)
    } catch (err) {
      console.error("[chat-widget] mic access failed:", err)
      setIsRecording(false)
    }
  }, [isRecording, recordingSeconds])

  // ─── Send message (the streaming core) ──────────────────────────────────────
  const sendMessage = useCallback(
    async (text: string, attachments?: PendingAttachment[]) => {
      const trimmed = text.trim()
      const atts = attachments ?? pendingAttachments
      if ((!trimmed && atts.length === 0) || loading) return

      const userMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: "user",
        content: trimmed,
        attachments: atts.length > 0 ? atts : undefined,
        timestamp: Date.now(),
      }
      const assistantId = crypto.randomUUID()
      const assistantMsg: ChatMessage = {
        id: assistantId,
        role: "assistant",
        content: "",
        streaming: true,
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, userMsg, assistantMsg])
      setInput("")
      setPendingAttachments([])
      setLoading(true)
      setIsAtBottom(true)
      setHasNewMessages(false)

      const ac = new AbortController()
      abortControllerRef.current = ac

      try {
        const body: Record<string, unknown> = {
          message: trimmed,
          channel: mode === "demo" ? "demo" : "widget",
        }
        if (chatbotId && mode !== "demo") body.chatbotId = chatbotId
        if (mode === "demo") body.chatbotId = "demo"
        if (sessionId) body.sessionId = sessionId
        if (atts.length > 0) {
          body.attachments = atts.map((a) => ({ name: a.name, type: a.type, size: a.size }))
        }

        // ─── Feature 3: If an image is attached, use the multimodal route ────
        const hasImage = atts.some((a) => a.type === "image")
        if (hasImage) {
          // Find the first image attachment
          const imageAtt = atts.find((a) => a.type === "image")
          if (imageAtt) {
            // Convert the blob URL to a File, then use the multimodal route
            try {
              const imageUrl = imageAtt.url
              if (!imageUrl) throw new Error("Image URL missing")
              // Fetch the blob from the object URL + convert to File
              const blob = await fetch(imageUrl).then((r) => r.blob())
              const file = new File([blob], imageAtt.name || "image.jpg", { type: blob.type || "image/jpeg" })
              const formData = new FormData()
              formData.append("image", file)
              formData.append("message", trimmed || "What's in this image?")
              if (body.chatbotId) formData.append("chatbotId", String(body.chatbotId))
              if (body.sessionId) formData.append("conversationId", String(body.sessionId))

              const multiRes = await fetch("/api/v1/query/multimodal", {
                method: "POST",
                body: formData,
                credentials: "include",
                signal: ac.signal,
              })

              if (!multiRes.ok) throw new Error(`HTTP ${multiRes.status}`)
              const multiData = await multiRes.json()

              // Update the assistant message with the multimodal response
              updateAssistant({
                content: multiData.response || "I've analyzed the image.",
                streaming: false,
                rich: multiData.rich || undefined,
              })
              setLoading(false)
              abortControllerRef.current = null
              return
            } catch (multiErr: any) {
              updateAssistant({
                content: "I couldn't analyze the image. Please try again or send a text message instead. 🙏",
                streaming: false,
              })
              setLoading(false)
              abortControllerRef.current = null
              return
            }
          }
        }

        const response = await fetch("/api/v1/query/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          credentials: "include",
          signal: ac.signal,
        })

        if (!response.ok || !response.body) {
          throw new Error(`HTTP ${response.status}`)
        }

        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""

        const updateAssistant = (patch: Partial<ChatMessage>) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, ...patch } : m))
          )
        }
        const appendContent = (chunk: string) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: m.content + chunk } : m
            )
          )
        }
        const setRichList = (blocks: RichBlock[]) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, rich: blocks } : m
            )
          )
        }

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })

          // Parse all complete `event: ...\ndata: ...\n\n` blocks from the buffer
          let idx: number
          while ((idx = buffer.indexOf("\n\n")) !== -1) {
            const raw = buffer.slice(0, idx)
            buffer = buffer.slice(idx + 2)

            const lines = raw.split("\n")
            let event = "message"
            const dataLines: string[] = []
            for (const line of lines) {
              if (line.startsWith("event:")) event = line.slice(6).trim()
              else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim())
            }
            if (dataLines.length === 0) continue

            try {
              const data = JSON.parse(dataLines.join("\n"))
              switch (event) {
                case "meta":
                  if (data.sessionId) setSessionId(data.sessionId)
                  if (data.sources) updateAssistant({ sources: data.sources })
                  if (data.questionType || data.confidence || data.modelUsed) {
                    updateAssistant({
                      modelUsed: data.modelUsed,
                      knowledgeSource: data.questionType,
                      confidence: data.confidence,
                    })
                  }
                  break
                case "token":
                  if (data.chunk) appendContent(data.chunk)
                  break
                case "rich":
                  // The backend emits ONE `rich` event with the full envelope:
                  //   { rich: RichBlock[], suggestions: string[], cta: CTA }
                  if (Array.isArray(data.rich)) setRichList(data.rich)
                  if (Array.isArray(data.suggestions)) {
                    updateAssistant({ suggestions: data.suggestions })
                  }
                  if (data.cta) updateAssistant({ cta: data.cta })
                  break
                case "done":
                  updateAssistant({
                    streaming: false,
                    cached: data.cached,
                    modelUsed: data.modelUsed,
                    responseMs: data.responseMs,
                    confidence: data.confidence,
                    fallback: data.fallback,
                    escalated: data.escalated,
                    knowledgeSource: data.knowledgeSource,
                  })
                  setExchangeCount((c) => c + 1)
                  // Demo CTA after 3 exchanges
                  if (mode === "demo" && exchangeCount >= 2) {
                    setTimeout(() => {
                      setMessages((prev) => [
                        ...prev,
                        {
                          id: crypto.randomUUID(),
                          role: "assistant",
                          content:
                            "💡 Want this AI for your own business? Build your own in 15 minutes — Start your free trial!",
                          timestamp: Date.now(),
                        },
                      ])
                    }, 800)
                  }
                  break
                case "error":
                  updateAssistant({
                    streaming: false,
                    error: true,
                    content:
                      data.message ||
                      widgetConfig?.fallbackMsg ||
                      "I'm having trouble responding right now.",
                    fallback: true,
                  })
                  break
              }
            } catch {
              // Malformed JSON in this SSE block — skip it, keep reading
            }
          }
        }

        // If the stream ended without a done event, finalize gracefully
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId && m.streaming
              ? { ...m, streaming: false }
              : m
          )
        )
      } catch (err) {
        if ((err as Error).name === "AbortError") return
        // Detect HTTP 500 / connection drop (the dev server can OOM-kill the
        // next-server process during long-running RAG queries). Show a more
        // informative message than the silent fallback so the user understands
        // what happened.
        const errMsg = err instanceof Error ? err.message : String(err)
        const isServerError = /HTTP 5\d\d|HTTP 0|Failed to fetch|NetworkError|ERR_CONNECTION/.test(errMsg)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  streaming: false,
                  error: true,
                  fallback: true,
                  content:
                    widgetConfig?.fallbackMsg ||
                    (isServerError
                      ? "I'm having trouble responding right now — the server may be busy. Please try again in a moment. 🙏"
                      : "I couldn't respond just now. Please try sending your message again. 🙏"),
                }
              : m
          )
        )
      } finally {
        setLoading(false)
        abortControllerRef.current = null
      }
    },
    [loading, mode, chatbotId, sessionId, widgetConfig, exchangeCount, pendingAttachments]
  )

  // ─── Action handler (called by rich-blocks when a button is tapped) ──────────
  // Defined after sendMessage so it can reference it.
  const handleRichAction = useCallback(
    (action: string) => {
      // The rich-response schema stores actions as plain strings. We treat
      // them as user messages (URLs are already opened by the RichBlocks).
      sendMessage(action)
    },
    [sendMessage]
  )

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      sendMessage(input)
    }
  }

  // ─── Suggestion chip click ───────────────────────────────────────────────────
  const onSuggestionClick = useCallback(
    (text: string) => {
      if (loading) return
      sendMessage(text)
    },
    [loading, sendMessage]
  )

  // ─── Floating launcher button ────────────────────────────────────────────────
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

  const canSend = input.trim().length > 0 || pendingAttachments.length > 0

  return (
    <div
      className={`${
        inline ? "h-full" : "fixed bottom-5 right-5 z-50 w-[calc(100vw-2.5rem)] sm:w-[400px]"
      } flex flex-col rounded-2xl shadow-2xl overflow-hidden bg-white ${className}`}
      style={{
        maxHeight: inline ? "100%" : "600px",
        height: inline ? "100%" : "min(600px, 80dvh)",
      }}
    >
      {/* ─── Header ─────────────────────────────────────────────────────────────── */}
      <div
        className="flex items-center justify-between px-4 py-3 text-white shrink-0"
        style={{ backgroundColor: brandColor }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center justify-center w-9 h-9 rounded-full bg-white/20 shrink-0">
            {widgetConfig?.avatarUrl ? (
               
              <img
                src={widgetConfig.avatarUrl}
                alt=""
                className="w-full h-full rounded-full object-cover"
              />
            ) : (
              <Bot className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate">{name}</div>
            <div className="text-[11px] text-white/80 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-green-300 animate-pulse-dot" />
              {loading ? "Typing…" : "Online · replies instantly"}
            </div>
          </div>
        </div>
        {(floating || onClose) && (
          <button
            onClick={() => {
              if (floating) setOpen(false)
              onClose?.()
            }}
            className="p-1.5 rounded-lg hover:bg-white/20 transition-colors shrink-0 min-w-[36px] min-h-[36px] flex items-center justify-center"
            aria-label="Close chat"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* ─── Messages ──────────────────────────────────────────────────────────── */}
      <div className="relative flex-1 min-h-0 bg-gray-50">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="absolute inset-0 overflow-y-auto overflow-x-hidden p-4 space-y-3 scroll-thin"
        >
          {messages.map((m) => (
            <MessageBubble
              key={m.id}
              message={m}
              brandColor={brandColor}
              onSuggestionClick={onSuggestionClick}
              onRichAction={handleRichAction}
              loading={loading}
            />
          ))}
        </div>

        {/* New messages pill */}
        {hasNewMessages && !isAtBottom && (
          <button
            onClick={scrollToBottom}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 rounded-full bg-gray-900 text-white text-[11px] px-3 py-1.5 shadow-lg hover:bg-gray-700 transition-colors animate-fade-in-up z-10"
            aria-label="Scroll to new messages"
          >
            <ArrowDown className="w-3 h-3" />
            New messages
          </button>
        )}
      </div>

      {/* ─── Input area ─────────────────────────────────────────────────────────── */}
      <div className="bg-white border-t border-gray-200 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {/* Pending attachments preview */}
        {pendingAttachments.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto pb-2 scroll-thin">
            {pendingAttachments.map((att) => (
              <AttachmentPreview
                key={att.id}
                attachment={att}
                onRemove={removeAttachment}
              />
            ))}
          </div>
        )}

        {/* Recording indicator */}
        {isRecording && (
          <div className="flex items-center justify-between gap-2 mb-2 rounded-lg bg-red-50 border border-red-200 px-3 py-1.5 text-xs text-red-700">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse-dot" />
              Recording… {recordingSeconds}s
            </span>
            <button
              onClick={toggleRecording}
              className="flex items-center gap-1 rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 min-h-[28px]"
            >
              <Square className="w-3 h-3" /> Stop
            </button>
          </div>
        )}

        {/* Input row */}
        <div className="flex items-end gap-1.5">
          {/* Paperclip */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={loading || isRecording}
            className="flex items-center justify-center w-10 h-10 rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40 transition-colors shrink-0"
            aria-label="Attach file"
          >
            <Paperclip className="w-5 h-5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_FILE_TYPES}
            multiple
            onChange={handleFileSelect}
            className="hidden"
            aria-hidden="true"
          />

          {/* Textarea */}
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Type your message…"
            disabled={loading || isRecording}
            rows={1}
            className="flex-1 resize-none px-3.5 py-2.5 rounded-2xl border border-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:opacity-50 bg-gray-50 focus:bg-white max-h-[120px] min-h-[44px]"
            style={{ "--tw-ring-color": brandColor } as React.CSSProperties}
            aria-label="Message input"
          />

          {/* Mic */}
          <button
            type="button"
            onClick={toggleRecording}
            disabled={loading}
            className={`flex items-center justify-center w-10 h-10 rounded-full transition-colors shrink-0 disabled:opacity-40 ${
              isRecording
                ? "bg-red-500 text-white hover:bg-red-600"
                : "text-gray-500 hover:bg-gray-100 hover:text-gray-700"
            }`}
            aria-label={isRecording ? "Stop recording" : "Start voice recording"}
          >
            {isRecording ? <Square className="w-4 h-4" /> : <Mic className="w-5 h-5" />}
          </button>

          {/* Send */}
          <button
            type="button"
            onClick={() => sendMessage(input)}
            disabled={loading || !canSend}
            className="flex items-center justify-center w-10 h-10 rounded-full text-white disabled:opacity-50 transition-transform hover:scale-105 shrink-0"
            style={{ backgroundColor: brandColor }}
            aria-label="Send message"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </button>
        </div>

        {/* Human escalation + meta */}
        {exchangeCount >= 5 && (
          <div className="mt-2 text-center">
            <button
              onClick={() => {
                sendMessage("I want to speak to a human")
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

// ─── Single message bubble ─────────────────────────────────────────────────────
function MessageBubble({
  message: m,
  brandColor,
  onSuggestionClick,
  onRichAction,
  loading,
}: {
  message: ChatMessage
  brandColor: string
  onSuggestionClick: (text: string) => void
  onRichAction: (a: string) => void
  loading: boolean
}) {
  const isUser = m.role === "user"
  const isStreaming = m.streaming === true
  const showTypingDots = isStreaming && m.content.length === 0

  const bubbleClasses = useMemo(() => {
    if (isUser) return "bg-gray-800 text-white rounded-tr-sm"
    if (m.error || m.fallback) return "bg-amber-50 text-amber-900 border border-amber-200 rounded-tl-sm"
    if (m.escalated) return "bg-orange-50 text-orange-900 border border-orange-200 rounded-tl-sm"
    return "bg-white text-gray-900 border border-gray-200 rounded-tl-sm"
  }, [isUser, m.error, m.fallback, m.escalated])

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"} animate-fade-in-up`}>
      <div className={`flex gap-2 max-w-[88%] sm:max-w-[80%] ${isUser ? "flex-row-reverse" : ""}`}>
        {/* Avatar */}
        <div
          className="flex items-center justify-center w-7 h-7 rounded-full shrink-0 text-white text-xs"
          style={{ backgroundColor: isUser ? "#6b7280" : brandColor }}
          aria-hidden="true"
        >
          {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
        </div>

        {/* Bubble + extras */}
        <div className={`min-w-0 ${isUser ? "items-end" : "items-start"} flex flex-col`}>
          {/* Attachments (above text) */}
          {m.attachments && m.attachments.length > 0 && (
            <div className={`flex flex-wrap gap-1.5 mb-1.5 ${isUser ? "justify-end" : ""}`}>
              {m.attachments.map((att) => (
                <div
                  key={att.id}
                  className={`overflow-hidden rounded-lg border border-gray-200 bg-white ${
                    att.type === "image" ? "" : "flex items-center gap-2 px-2.5 py-1.5"
                  }`}
                >
                  {att.type === "image" && att.url ? (
                     
                    <img src={att.url} alt={att.name} className="h-32 w-32 object-cover" />
                  ) : (
                    <>
                      <FileText className="w-4 h-4 text-gray-500 shrink-0" />
                      <span className="text-xs text-gray-700 truncate max-w-[140px]">{att.name}</span>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Bubble */}
          <div
            className={`rounded-2xl px-3.5 py-2 text-sm break-words ${bubbleClasses}`}
            style={{ maxWidth: "100%" }}
          >
            {showTypingDots ? (
              <div className="flex gap-1 py-1" aria-label="Assistant is typing">
                <span className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot" />
                <span
                  className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot"
                  style={{ animationDelay: "0.2s" }}
                />
                <span
                  className="w-1.5 h-1.5 rounded-full bg-gray-400 animate-pulse-dot"
                  style={{ animationDelay: "0.4s" }}
                />
              </div>
            ) : m.content ? (
              isUser ? (
                <div className="whitespace-pre-wrap">{m.content}</div>
              ) : m.sources && m.sources.length > 0 ? (
                // P2.3: When the response came from the RAG pipeline with
                // source chunks, render it with inline [N] citation badges
                // (small superscript popovers showing the source document
                // name). Skip ReactMarkdown for these messages — the citation
                // pattern [1] is plain text in markdown anyway, and the
                // badges need to be inline with the text, not appended.
                <CitationText
                  text={m.content}
                  sources={m.sources}
                  brandColor={brandColor}
                  className="whitespace-pre-wrap"
                />
              ) : (
                <div className="prose prose-sm max-w-none prose-p:my-0 prose-li:my-0 prose-pre:bg-gray-100 prose-pre:p-2 prose-pre:rounded">
                  <ReactMarkdown
                    components={{
                      a: ({ node, ...props }) => (
                        <a
                          {...props}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline"
                        />
                      ),
                      img: ({ node, ...props }) => (
                         
                        <img {...props} className="rounded-md max-h-60" alt={props.alt || ""} />
                      ),
                    }}
                  >
                    {m.content}
                  </ReactMarkdown>
                </div>
              )
            ) : null}

            {/* Streaming caret */}
            {isStreaming && m.content.length > 0 && !isUser && (
              <span
                className="inline-block w-1 h-3.5 ml-0.5 align-text-bottom animate-pulse-dot"
                style={{ backgroundColor: brandColor }}
                aria-hidden="true"
              />
            )}
          </div>

          {/* Rich blocks (below text) */}
          {!isUser && m.rich && m.rich.length > 0 && (
            <div className="w-full max-w-[320px]">
              <RichBlocks blocks={m.rich} brandColor={brandColor} onAction={onRichAction} />
            </div>
          )}

          {/* Sources */}
          {!isUser && m.sources && m.sources.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {m.sources.slice(0, 3).map((s, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500"
                  title={`${(s.similarity * 100).toFixed(0)}% match`}
                >
                  <Quote className="w-2.5 h-2.5" />
                  <span className="truncate max-w-[100px]">{s.documentName}</span>
                </span>
              ))}
            </div>
          )}

          {/* Phase 5: TTS audio playback button */}
          {!isUser && m.audioBase64 && !isStreaming && (
            <AudioPlaybackButton audioBase64={m.audioBase64} mimeType={m.audioMimeType || "audio/mpeg"} />
          )}

          {/* Suggestions */}
          {!isUser && m.suggestions && m.suggestions.length > 0 && !isStreaming && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {m.suggestions.map((sug, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSuggestionClick(sug)}
                  disabled={loading}
                  className="rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-gray-50 active:scale-95 disabled:opacity-50"
                  style={{
                    borderColor: `${brandColor}40`,
                    color: brandColor,
                  }}
                >
                  {sug}
                </button>
              ))}
            </div>
          )}

          {/* CTA (call-to-action button — primary, brand-colored) */}
          {!isUser && m.cta && !isStreaming && (
            <button
              type="button"
              onClick={() => onRichAction(m.cta!.action)}
              className="mt-2 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-xs font-medium text-white shadow-sm hover:opacity-90 active:scale-95 min-h-[36px]"
              style={{ backgroundColor: brandColor }}
            >
              {m.cta.label}
            </button>
          )}

          {/* Meta row */}
          <div
            className={`mt-0.5 flex items-center gap-1.5 text-[10px] text-gray-400 ${
              isUser ? "justify-end" : ""
            }`}
          >
            {m.cached && <span title="Response cached">⚡</span>}
            {m.fallback && <AlertCircle className="w-2.5 h-2.5 text-amber-500" />}
            {m.modelUsed && m.modelUsed !== "z-ai-flash" && (
              <span className="opacity-70">{m.modelUsed}</span>
            )}
            {isUser ? (
              <Check className="w-3 h-3" />
            ) : (
              m.responseMs !== undefined && (
                <span className="opacity-70">{(m.responseMs / 1000).toFixed(1)}s</span>
              )
            )}
            {isUser && <CheckCheck className="w-3 h-3 text-blue-500" />}
          </div>
        </div>
      </div>
    </div>
  )
}

// Helper export for callers wanting to embed a placeholder while config loads
export function ChatWindowSkeleton() {
  return (
    <div className="flex flex-col h-full rounded-2xl bg-white shadow-2xl overflow-hidden">
      <div className="px-4 py-3 bg-gray-100 animate-pulse h-14" />
      <div className="flex-1 p-4 space-y-3">
        <div className="h-8 w-1/2 rounded-2xl bg-gray-100 animate-pulse" />
        <div className="h-8 w-2/3 rounded-2xl bg-gray-100 animate-pulse ml-auto" />
      </div>
      <div className="p-3 border-t border-gray-200 h-12 bg-gray-100 animate-pulse" />
    </div>
  )
}

// Re-export for callers wanting attachment helpers
export { AttachmentPreview } from "./rich-blocks"

// ─── Phase 5: TTS audio playback button ──────────────────────────────────────
function AudioPlaybackButton({ audioBase64, mimeType }: { audioBase64: string; mimeType: string }) {
  const [playing, setPlaying] = useState(false)
  const audioRef = useRef<HTMLAudioElement | null>(null)

  const handlePlay = useCallback(() => {
    if (!audioRef.current) {
      const blob = new Blob([Uint8Array.from(atob(audioBase64), c => c.charCodeAt(0))], { type: mimeType })
      const url = URL.createObjectURL(blob)
      audioRef.current = new Audio(url)
      audioRef.current.onended = () => setPlaying(false)
      audioRef.current.onerror = () => setPlaying(false)
    }
    if (playing) {
      audioRef.current.pause()
      setPlaying(false)
    } else {
      audioRef.current.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
    }
  }, [audioBase64, mimeType, playing])

  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={handlePlay}
        className="inline-flex items-center gap-1.5 rounded-full border border-gray-300 px-2.5 py-1 text-[11px] font-medium text-gray-600 hover:bg-gray-50 active:scale-95 transition-all"
      >
        {playing ? <Square className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
        {playing ? "Stop" : "Play voice"}
      </button>
    </div>
  )
}
