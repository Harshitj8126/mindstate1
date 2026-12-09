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

  const presetColors = ["#145A32", "#B8860B", "#8B4513", "#2F4F4F", "#800020", "#1A1A18", "#4A5D23", "#6B4423"]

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
                      <SelectItem value="auto">Auto-detect (recommended)</SelectItem>
                      <SelectItem value="en">English only</SelectItem>
                      <SelectItem value="hi">Hindi only</SelectItem>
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
              </CardContent>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
