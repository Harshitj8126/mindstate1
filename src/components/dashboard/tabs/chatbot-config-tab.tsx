"use client"

import { useEffect, useState } from "react"
import { Bot, Save, Eye, Palette, Type, Clock, Sparkles } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, type MeResponse } from "@/lib/api-client"
import { TONE_OPTIONS } from "@/lib/plans"
import { toast } from "sonner"
import { ChatWindow } from "@/components/widget/chat-window"
import { AgentManager } from "./agent-manager"

interface ChatbotDetail {
  id: string
  name: string
  avatarUrl: string | null
  brandColor: string
  tone: string
  welcomeMsg: string
  fallbackMsg: string
  escalationMsg: string
  language: string
  businessHoursStart: string
  businessHoursEnd: string
  isActive: boolean
}

export function ChatbotConfigTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [selectedAgentId, setSelectedAgentId] = useState<string | undefined>(me.chatbot?.id)
  const [agentDetail, setAgentDetail] = useState<ChatbotDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const [form, setForm] = useState({
    name: "",
    brandColor: "#145A32",
    tone: "friendly",
    welcomeMsg: "",
    fallbackMsg: "",
    escalationMsg: "",
    language: "auto",
    businessHoursStart: "09:00",
    businessHoursEnd: "21:00",
    isActive: true,
  })

  const loadAgent = async (id: string) => {
    setLoading(true)
    try {
      const res = await api.get<{ chatbot: ChatbotDetail }>(`/api/v1/chatbots/${id}`)
      const bot = res.chatbot
      setAgentDetail(bot)
      setForm({
        name: bot.name,
        brandColor: bot.brandColor,
        tone: bot.tone,
        welcomeMsg: bot.welcomeMsg,
        fallbackMsg: bot.fallbackMsg,
        escalationMsg: bot.escalationMsg,
        language: bot.language,
        businessHoursStart: bot.businessHoursStart,
        businessHoursEnd: bot.businessHoursEnd,
        isActive: bot.isActive,
      })
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selectedAgentId) loadAgent(selectedAgentId)
  }, [selectedAgentId])

  const handleSave = async () => {
    if (!agentDetail) return
    setSaving(true)
    try {
      await api.patch(`/api/v1/chatbots/${agentDetail.id}`, form)
      toast.success("Agent configuration saved! Changes are live.")
      onRefresh()
      loadAgent(agentDetail.id)
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const presetColors = ["#145A32", "#C19A6B", "#8B4513", "#2F4F4F", "#800020", "#1A1A18", "#4A5D23", "#6B4423"]

  return (
    <div className="space-y-6">
      <AgentManager me={me} onRefresh={onRefresh} onSelectAgent={setSelectedAgentId} />

      {loading ? (
        <div className="text-sm text-muted-foreground animate-pulse">Loading agent configuration…</div>
      ) : !agentDetail ? (
        <div className="text-sm text-muted-foreground">Select an agent above to configure.</div>
      ) : (
        <div className="grid lg:grid-cols-2 gap-6">
          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Bot className="w-4 h-4" /> Identity</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="name">Agent name</Label>
                  <Input id="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={40} />
                  <div className="text-[11px] text-muted-foreground">Customers see this name. 2-40 characters.</div>
                </div>
                <div className="space-y-1.5">
                  <Label>Tone</Label>
                  <Select value={form.tone} onValueChange={(v) => setForm({ ...form, tone: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {TONE_OPTIONS.map((t) => <SelectItem key={t.id} value={t.id}>{t.label} — {t.desc}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Language</Label>
                  <Select value={form.language} onValueChange={(v) => setForm({ ...form, language: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Auto-detect (recommended) — responds in customer's language</SelectItem>
                      <SelectItem value="en">English</SelectItem>
                      <SelectItem value="hi">हिन्दी (Hindi)</SelectItem>
                      <SelectItem value="bn">বাংলা (Bengali)</SelectItem>
                      <SelectItem value="te">తెలుగు (Telugu)</SelectItem>
                      <SelectItem value="mr">मराठी (Marathi)</SelectItem>
                      <SelectItem value="ta">தமிழ் (Tamil)</SelectItem>
                      <SelectItem value="gu">ગુજરાતી (Gujarati)</SelectItem>
                      <SelectItem value="ur">اُردُو (Urdu)</SelectItem>
                      <SelectItem value="kn">ಕನ್ನಡ (Kannada)</SelectItem>
                      <SelectItem value="or">ଓଡ଼ିଆ (Odia)</SelectItem>
                      <SelectItem value="pa">ਪੰਜਾਬੀ (Punjabi)</SelectItem>
                      <SelectItem value="ml">മലയാളം (Malayalam)</SelectItem>
                      <SelectItem value="as">অসমীয়া (Assamese)</SelectItem>
                      <SelectItem value="bho">भोजपुरी (Bhojpuri)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Palette className="w-4 h-4" /> Branding</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Brand color</Label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {presetColors.map((c) => (
                      <button
                        key={c}
                        onClick={() => setForm({ ...form, brandColor: c })}
                        className={`w-8 h-8 rounded-full border-2 transition-transform hover:scale-110 ${form.brandColor === c ? "border-foreground ring-2 ring-offset-2 ring-foreground" : "border-transparent"}`}
                        style={{ backgroundColor: c }}
                        aria-label={c}
                      />
                    ))}
                    <input type="color" value={form.brandColor} onChange={(e) => setForm({ ...form, brandColor: e.target.value })} className="w-8 h-8 rounded cursor-pointer" />
                  </div>
                  <div className="text-[11px] text-muted-foreground">Applied to chat widget header and buttons.</div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Type className="w-4 h-4" /> Messages</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="welcomeMsg">Welcome message</Label>
                  <Textarea id="welcomeMsg" value={form.welcomeMsg} onChange={(e) => setForm({ ...form, welcomeMsg: e.target.value })} rows={2} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fallbackMsg">Fallback message</Label>
                  <Textarea id="fallbackMsg" value={form.fallbackMsg} onChange={(e) => setForm({ ...form, fallbackMsg: e.target.value })} rows={2} />
                  <div className="text-[11px] text-muted-foreground">Shown when the AI doesn't have an answer.</div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="escalationMsg">Escalation message</Label>
                  <Textarea id="escalationMsg" value={form.escalationMsg} onChange={(e) => setForm({ ...form, escalationMsg: e.target.value })} rows={2} />
                  <div className="text-[11px] text-muted-foreground">Shown when customer types "human", "agent", "help me".</div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base flex items-center gap-2"><Clock className="w-4 h-4" /> Business Hours</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="start">Opens</Label>
                  <Input id="start" type="time" value={form.businessHoursStart} onChange={(e) => setForm({ ...form, businessHoursStart: e.target.value })} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="end">Closes</Label>
                  <Input id="end" type="time" value={form.businessHoursEnd} onChange={(e) => setForm({ ...form, businessHoursEnd: e.target.value })} />
                </div>
              </CardContent>
            </Card>

            <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
              {saving ? "Saving…" : <><Save className="w-4 h-4 mr-2" /> Save changes</>}
            </Button>
          </div>

          {/* Live preview */}
          <div className="lg:sticky lg:top-20 self-start">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2"><Eye className="w-4 h-4" /> Live Preview</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-[500px]">
                  <ChatWindow
                    mode="preview"
                    chatbotId={agentDetail.id}
                    inline
                    config={{
                      name: form.name || "AI Assistant",
                      brandColor: form.brandColor,
                      welcomeMsg: form.welcomeMsg || "Namaste! How can I help you today?",
                      fallbackMsg: form.fallbackMsg,
                      avatarUrl: agentDetail.avatarUrl,
                    }}
                  />
                </div>
                <div className="mt-3 text-[11px] text-muted-foreground text-center">
                  <Sparkles className="w-3 h-3 inline mr-1" /> This is a real preview — send a test message to see your AI respond with the current configuration.
                </div>
                <ChatbotHealthCheck />
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Chatbot Health Check ──────────────────────────────────────────────────────
// Inline diagnostic card that calls GET /api/v1/query/health and shows the
// status of each chatbot subsystem (database, chatbot, embedding model,
// reranker model, documents, Z.AI SDK, training data). Helps the user debug
// "the chatbot is not responding" issues by surfacing exactly which
// subsystem is healthy and which is degraded.
function ChatbotHealthCheck() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<any>(null)

  const runCheck = async () => {
    setLoading(true)
    setOpen(true)
    try {
      const res = await fetch("/api/v1/query/health", { credentials: "include" })
      const data = await res.json()
      setResult(data)
    } catch (err: any) {
      setResult({ healthy: false, error: err.message })
    } finally {
      setLoading(false)
    }
  }

  return (
    <>
      <Button variant="outline" size="sm" className="mt-3 w-full" onClick={runCheck} disabled={loading}>
        {loading ? "Checking…" : <>🩺 Run chatbot health check</>}
      </Button>
      {open && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
          <div className="bg-background border rounded-xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-base">Chatbot Health Check</h3>
              <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>✕</Button>
            </div>
            {loading && <div className="text-sm text-muted-foreground">Running checks…</div>}
            {!loading && result?.error && (
              <div className="text-sm text-red-700">Failed to run health check: {result.error}</div>
            )}
            {!loading && result?.checks && (
              <>
                <div className={`mb-4 p-3 rounded-lg ${result.healthy ? "bg-green-50 text-green-800 border border-green-200" : "bg-amber-50 text-amber-800 border border-amber-200"}`}>
                  <div className="font-medium">
                    {result.healthy ? "✓ All critical subsystems healthy" : "⚠ Some subsystems are degraded"}
                  </div>
                  <div className="text-xs mt-1">
                    {result.failed} failed, {result.warned} warned, {result.checks.length - result.failed - result.warned} OK
                  </div>
                </div>
                <div className="space-y-2">
                  {result.checks.map((c: any, i: number) => (
                    <div key={i} className={`p-3 rounded-lg border ${c.status === "ok" ? "bg-green-50 border-green-200" : c.status === "warn" ? "bg-amber-50 border-amber-200" : "bg-red-50 border-red-200"}`}>
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <span>{c.status === "ok" ? "✓" : c.status === "warn" ? "⚠" : "✗"}</span>
                        <span className="font-mono text-xs">{c.name}</span>
                        <span className="ml-auto text-xs text-muted-foreground">{c.status.toUpperCase()}{c.durationMs != null ? ` · ${c.durationMs}ms` : ""}</span>
                      </div>
                      <div className="text-xs text-muted-foreground mt-1">{c.detail}</div>
                    </div>
                  ))}
                </div>
                {result.note && (
                  <div className="mt-4 text-xs text-muted-foreground italic">{result.note}</div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
