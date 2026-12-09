"use client"

import { useEffect, useState } from "react"
import { Sparkles, ArrowLeft, Check, Loader2, Upload, MessageSquare, Code, Phone, Bot, ArrowRight, Copy } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { useAppStore } from "@/lib/store"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

export function OnboardingView() {
  const { goMarketing, goDashboard, user } = useAppStore()
  const [me, setMe] = useState<MeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeStep, setActiveStep] = useState(1)
  const [botName, setBotName] = useState("")
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    api.get<MeResponse>("/api/v1/auth/me").then((data) => {
      setMe(data)
      if (data.chatbot) setBotName(data.chatbot.name)
      setLoading(false)
      // Determine first incomplete step
      if (!data.onboarding?.step1Named) setActiveStep(1)
      else if (!data.onboarding?.step2Uploaded) setActiveStep(2)
      else if (!data.onboarding?.step3Whatsapp) setActiveStep(3)
      else if (!data.onboarding?.step4Widget) setActiveStep(4)
      else if (!data.onboarding?.step5Test) setActiveStep(5)
      else setActiveStep(5)
    }).catch(() => setLoading(false))
  }, [])

  const refresh = async () => {
    const data = await api.get<MeResponse>("/api/v1/auth/me")
    setMe(data)
  }

  const handleNameSubmit = async () => {
    if (!me?.chatbot || !botName.trim()) return
    try {
      await api.patch(`/api/v1/chatbots/${me.chatbot.id}`, { name: botName })
      toast.success("Chatbot name saved!")
      await refresh()
      setActiveStep(2)
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !me?.chatbot) return
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("chatbotId", me.chatbot.id)
      await api.upload("/api/v1/documents/upload", formData)
      toast.success(`"${file.name}" uploaded and indexed!`)
      await refresh()
      setActiveStep(3)
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUploading(false)
    }
  }

  const handleSkipToWhatsApp = async () => {
    if (!me?.tenant.id) return
    // Just mark the step done (the user can configure later in dashboard)
    await refresh()
    setActiveStep(4)
  }

  const handleWidgetCopied = async () => {
    await refresh()
    toast.success("Widget code copied! Paste it into your website.")
    setActiveStep(5)
  }

  const handleTestDone = async () => {
    await refresh()
    toast.success("Onboarding complete! Your AI is ready.")
    goDashboard("overview")
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-brand" />
      </div>
    )
  }

  if (!me) {
    goMarketing()
    return null
  }

  const steps = [
    { id: 1, title: "Name your chatbot", desc: "Give your AI a name your customers will see", icon: Bot, done: me.onboarding?.step1Named },
    { id: 2, title: "Upload a document", desc: "Add your menu, catalogue, or FAQ so the AI can answer", icon: Upload, done: me.onboarding?.step2Uploaded },
    { id: 3, title: "Set your WhatsApp number", desc: "Connect WhatsApp Business (or do this later)", icon: Phone, done: me.onboarding?.step3Whatsapp },
    { id: 4, title: "Copy website widget code", desc: "Add the chat widget to your website", icon: Code, done: me.onboarding?.step4Widget },
    { id: 5, title: "Send a test message", desc: "Try chatting with your AI to see it in action", icon: MessageSquare, done: me.onboarding?.step5Test },
  ]

  const completedCount = steps.filter((s) => s.done).length
  const widgetCode = `<script src="${typeof window !== "undefined" ? window.location.origin : ""}/widget/embed.js?chatbot_id=${me.chatbot?.id || "YOUR_BOT_ID"}"></script>`

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <header className="border-b">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between">
          <button onClick={() => goMarketing()} className="flex items-center gap-2">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-brand text-brand-foreground">
              <Sparkles className="w-5 h-5" />
            </div>
            <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
          </button>
          <div className="text-sm text-muted-foreground">
            Welcome, <span className="font-medium text-foreground">{user?.email}</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-10">
        <div className="mb-8">
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight mb-2">Let's set up your AI</h1>
          <p className="text-muted-foreground">5 quick steps. About 15 minutes total. You can skip any step and come back later.</p>
          <div className="mt-4 h-2 rounded-full bg-secondary overflow-hidden">
            <div className="h-full bg-brand transition-all" style={{ width: `${(completedCount / 5) * 100}%` }} />
          </div>
          <div className="text-xs text-muted-foreground mt-1.5">{completedCount}/5 complete</div>
        </div>

        <div className="space-y-3">
          {steps.map((step) => {
            const Icon = step.icon
            const isActive = activeStep === step.id
            const isDone = step.done
            return (
              <Card key={step.id} className={cn("transition-all", isActive ? "border-brand border-2" : isDone ? "opacity-70" : "")}>
                <CardContent className="p-4">
                  <div className="flex items-start gap-4">
                    <div className={cn(
                      "flex items-center justify-center w-10 h-10 rounded-xl shrink-0",
                      isDone ? "bg-brand text-brand-foreground" : isActive ? "bg-brand/10 text-brand" : "bg-secondary text-muted-foreground"
                    )}>
                      {isDone ? <Check className="w-5 h-5" /> : <Icon className="w-5 h-5" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">Step {step.id}</span>
                        {isDone && <span className="text-xs text-brand font-medium">✓ Done</span>}
                        {isActive && !isDone && <span className="text-xs text-brand font-medium">In progress</span>}
                      </div>
                      <div className="font-medium">{step.title}</div>
                      <div className="text-sm text-muted-foreground">{step.desc}</div>

                      {isActive && !isDone && (
                        <div className="mt-4">
                          {step.id === 1 && me.chatbot && (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <Input value={botName} onChange={(e) => setBotName(e.target.value)} placeholder="e.g. Sharma AI" className="sm:max-w-xs" />
                              <Button onClick={handleNameSubmit} className="bg-brand hover:bg-brand/90 text-brand-foreground shrink-0">Save & continue</Button>
                            </div>
                          )}
                          {step.id === 2 && (
                            <div>
                              <Label htmlFor="docUpload" className="cursor-pointer">
                                <div className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border hover:border-brand/40 hover:bg-brand/5 rounded-lg p-6 transition-colors">
                                  {uploading ? <Loader2 className="w-6 h-6 animate-spin text-brand" /> : <Upload className="w-6 h-6 text-muted-foreground" />}
                                  <div className="text-sm font-medium">{uploading ? "Uploading & indexing…" : "Click to upload"}</div>
                                  <div className="text-xs text-muted-foreground">PDF, DOCX, XLSX, CSV, TXT · max 25 MB</div>
                                </div>
                              </Label>
                              <input id="docUpload" type="file" className="hidden" accept=".pdf,.docx,.xlsx,.csv,.txt" onChange={handleUpload} disabled={uploading} />
                            </div>
                          )}
                          {step.id === 3 && (
                            <div className="space-y-3">
                              <p className="text-sm text-muted-foreground">WhatsApp Business API requires a Meta Business Manager account. You can connect it later from your dashboard.</p>
                              <div className="flex flex-col sm:flex-row gap-2">
                                <Button onClick={handleSkipToWhatsApp} variant="outline">Skip for now</Button>
                                <Button onClick={() => goDashboard("embed-share")} className="bg-brand hover:bg-brand/90 text-brand-foreground">Set up later in dashboard</Button>
                              </div>
                            </div>
                          )}
                          {step.id === 4 && me.chatbot && (
                            <div className="space-y-3">
                              <p className="text-sm text-muted-foreground">Paste this single line of code into your website's HTML (before the closing <code>&lt;/body&gt;</code> tag):</p>
                              <div className="flex items-center gap-2 bg-secondary rounded-lg p-3 font-mono text-xs overflow-x-auto">
                                <code className="flex-1 whitespace-nowrap">{widgetCode}</code>
                                <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard.writeText(widgetCode); handleWidgetCopied() }}>
                                  <Copy className="w-3.5 h-3.5 mr-1" /> Copy
                                </Button>
                              </div>
                              <Button onClick={handleWidgetCopied} variant="outline" size="sm">I've added it — continue</Button>
                            </div>
                          )}
                          {step.id === 5 && (
                            <div className="space-y-3">
                              <p className="text-sm text-muted-foreground">Open the chat preview below and send any message to test your AI. Try: "What do you offer?" or ask about your business.</p>
                              <div className="h-[400px] border rounded-lg overflow-hidden">
                                <ChatPreviewInline chatbotId={me.chatbot?.id} />
                              </div>
                              <Button onClick={handleTestDone} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                                <Check className="w-4 h-4 mr-1" /> Finish onboarding
                              </Button>
                            </div>
                          )}
                        </div>
                      )}

                      {isDone && (
                        <button onClick={() => setActiveStep(step.id)} className="text-xs text-brand hover:underline mt-1">Review this step</button>
                      )}

                      {!isActive && !isDone && (
                        <button onClick={() => setActiveStep(step.id)} className="text-xs text-muted-foreground hover:text-foreground mt-1">Start this step →</button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>

        <div className="mt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <Button variant="ghost" onClick={() => goDashboard("overview")}>Skip all — go to dashboard</Button>
          {completedCount >= 3 && (
            <Button onClick={() => goDashboard("overview")} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              Go to dashboard <ArrowRight className="w-4 h-4 ml-2" />
            </Button>
          )}
        </div>
      </main>
    </div>
  )
}

// Inline chat preview for step 5
function ChatPreviewInline({ chatbotId }: { chatbotId?: string }) {
  const [messages, setMessages] = useState<{ role: "user" | "assistant"; content: string }[]>([
    { role: "assistant", content: "Namaste! I'm your AI assistant. Ask me anything to test how I respond." },
  ])
  const [input, setInput] = useState("")
  const [loading, setLoading] = useState(false)

  const send = async () => {
    const text = input.trim()
    if (!text || loading) return
    setMessages((m) => [...m, { role: "user", content: text }])
    setInput("")
    setLoading(true)
    try {
      const res = await fetch("/api/v1/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ message: text, chatbotId, channel: "widget" }),
      })
      const data = await res.json()
      setMessages((m) => [...m, { role: "assistant", content: data.response }])
    } catch {
      setMessages((m) => [...m, { role: "assistant", content: "I couldn't respond. Please try again." }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto p-3 space-y-2 bg-secondary/30 scroll-thin">
        {messages.map((m, i) => (
          <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "bg-foreground text-background" : "bg-background border"}`}>
              {m.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="flex justify-start">
            <div className="bg-background border rounded-2xl px-3 py-2 text-sm">
              <span className="inline-flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-pulse-dot" />
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-pulse-dot" style={{ animationDelay: "0.2s" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-muted-foreground animate-pulse-dot" style={{ animationDelay: "0.4s" }} />
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="p-2 border-t flex gap-2">
        <Input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} placeholder="Type a test message…" disabled={loading} />
        <Button size="sm" onClick={send} disabled={loading || !input.trim()} className="bg-brand hover:bg-brand/90 text-brand-foreground">Send</Button>
      </div>
    </div>
  )
}
