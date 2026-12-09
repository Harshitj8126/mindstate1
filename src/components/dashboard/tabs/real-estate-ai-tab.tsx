"use client"

/**
 * Real Estate CRM — AI Assistant sub-tab (#13 of 13).
 *
 * Four independent AI cards:
 *   1. Property Match     POST /api/v1/crm/ai/match
 *      Pick a lead → top-5 property matches with score bars + reasoning.
 *   2. AI Valuation       POST /api/v1/crm/ai/valuation
 *      Pick a property → suggested price + confidence + factors + reasoning.
 *   3. Next Best Action   POST /api/v1/crm/ai/next-best-action
 *      Pick a lead → action + score + reasoning + contextData.
 *   4. Follow-up Draft    POST /api/v1/crm/ai/followup-draft
 *      Pick a lead + channel → draft text in copyable textarea + suggested
 *      send time.
 *
 * Lead + property pickers are populated from GET /api/v1/crm/leads and
 * GET /api/v1/crm/properties on tab mount. Each card shows its own loading
 * spinner since embeddings / LLM calls can take 5-30s.
 */

import { useEffect, useState } from "react"
import {
  Sparkles, Home, IndianRupee, Target, MessageSquare, Copy, Check, RefreshCw,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Progress } from "@/components/ui/progress"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { cn } from "@/lib/utils"
import { formatINR, formatINRCompact, formatDateTime, EmptyState } from "./real-estate-shared"

interface LeadOpt { id: string; name: string | null }
interface PropOpt { id: string; title: string }

export function RealEstateAiTab() {
  const [leads, setLeads] = useState<LeadOpt[]>([])
  const [properties, setProperties] = useState<PropOpt[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      api.get<{ leads: any[] }>("/api/v1/crm/leads").then((r) => r.leads || []).catch(() => []),
      api.get<{ properties: any[] }>("/api/v1/crm/properties").then((r) => r.properties || []).catch(() => []),
    ]).then(([ls, ps]) => {
      setLeads(ls.map((l) => ({ id: l.id, name: l.name })))
      setProperties(ps.map((p) => ({ id: p.id, title: p.title })))
      setLoading(false)
    })
  }, [])

  if (loading) {
    return (
      <div className="space-y-3">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40 w-full" />)}
      </div>
    )
  }

  if (leads.length === 0 && properties.length === 0) {
    return <EmptyState icon={Sparkles} title="No data yet" desc="AI tools need leads and properties. Capture some leads and add properties first." />
  }

  return (
    <div className="space-y-4">
      <Alert>
        <Sparkles className="w-4 h-4" />
        <AlertDescription>
          AI calls use semantic embeddings + LLM. Each card below can take 5-30 seconds. Be patient.
        </AlertDescription>
      </Alert>

      <div className="grid lg:grid-cols-2 gap-4">
        <PropertyMatchCard leads={leads} properties={properties} />
        <AiValuationCard properties={properties} />
        <NextBestActionCard leads={leads} />
        <FollowupDraftCard leads={leads} />
      </div>
    </div>
  )
}

// ─── Card shell ──────────────────────────────────────────────────────────────

function AiCardShell({
  title, icon: Icon, children, loading,
}: {
  title: string
  icon: any
  children: React.ReactNode
  loading: boolean
}) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><Icon className="w-4 h-4" />{title}</CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-4 w-1/2" />
            <div className="text-xs text-muted-foreground">Running AI model…</div>
          </div>
        ) : children}
      </CardContent>
    </Card>
  )
}

// ─── 1. Property Match ──────────────────────────────────────────────────────

function PropertyMatchCard({ leads, properties }: { leads: LeadOpt[]; properties: PropOpt[] }) {
  const [leadId, setLeadId] = useState("")
  const [result, setResult] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => { if (leads.length > 0 && !leadId) setLeadId(leads[0].id) }, [leads])

  const run = async () => {
    if (!leadId) {
      toast.error("Pick a lead first")
      return
    }
    setLoading(true)
    setDone(false)
    try {
      const res = await api.post<any>("/api/v1/crm/ai/match", { leadId, topN: 5 })
      setResult(res)
      toast.success(`Found ${(res.matches || []).length} matches`)
    } catch (err: any) {
      toast.error(err.message || "Match failed")
    } finally {
      setLoading(false)
      setDone(true)
    }
  }

  return (
    <AiCardShell title="Property Match" icon={Home} loading={loading && !result}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Select value={leadId} onValueChange={setLeadId}>
            <SelectTrigger className="flex-1 h-8 text-xs"><SelectValue placeholder="Pick a lead" /></SelectTrigger>
            <SelectContent>
              {leads.map((l) => <SelectItem key={l.id} value={l.id}>{l.name || l.id.slice(-8)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={run} disabled={loading}>
            <Sparkles className="w-3.5 h-3.5 mr-1" />{loading ? "Matching…" : "Match"}
          </Button>
        </div>

        {!done && !result ? (
          <div className="text-xs text-muted-foreground">Click "Match" to find top-5 property recommendations for this lead.</div>
        ) : result?.matches?.length ? (
          <div className="space-y-2">
            {result.matches.map((m: any, i: number) => {
              const prop = properties.find((p) => p.id === m.propertyId)
              return (
                <div key={m.propertyId || i} className="p-2 rounded-lg bg-secondary/40">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="text-xs font-medium truncate">{prop?.title || m.propertyId.slice(-8)}</div>
                    <Badge className="bg-brand/15 text-brand text-[10px]">{m.score}/100</Badge>
                  </div>
                  <Progress value={m.score} className="h-1.5 mb-1.5" />
                  {m.reasoning && typeof m.reasoning === "object" && (
                    <div className="grid grid-cols-3 gap-x-2 gap-y-0.5 text-[10px] text-muted-foreground">
                      {Object.entries(m.reasoning).slice(0, 9).map(([k, v]: [string, any]) => (
                        <div key={k} className="flex justify-between">
                          <span className="capitalize">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</span>
                          <span className="font-mono">{typeof v === "number" ? (v < 1 ? v.toFixed(3) : v) : String(v)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">No matches found. Try another lead or add more properties.</div>
        )}
      </div>
    </AiCardShell>
  )
}

// ─── 2. AI Valuation ────────────────────────────────────────────────────────

function AiValuationCard({ properties }: { properties: PropOpt[] }) {
  const [propertyId, setPropertyId] = useState("")
  const [result, setResult] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => { if (properties.length > 0 && !propertyId) setPropertyId(properties[0].id) }, [properties])

  const run = async () => {
    if (!propertyId) {
      toast.error("Pick a property first")
      return
    }
    setLoading(true)
    setDone(false)
    try {
      const res = await api.post<any>("/api/v1/crm/ai/valuation", { propertyId })
      setResult(res)
      toast.success("Valuation generated")
    } catch (err: any) {
      toast.error(err.message || "Valuation failed")
    } finally {
      setLoading(false)
      setDone(true)
    }
  }

  return (
    <AiCardShell title="AI Valuation" icon={IndianRupee} loading={loading && !result}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Select value={propertyId} onValueChange={setPropertyId}>
            <SelectTrigger className="flex-1 h-8 text-xs"><SelectValue placeholder="Pick a property" /></SelectTrigger>
            <SelectContent>
              {properties.map((p) => <SelectItem key={p.id} value={p.id}>{p.title}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={run} disabled={loading}>
            <Sparkles className="w-3.5 h-3.5 mr-1" />{loading ? "Valuing…" : "Value"}
          </Button>
        </div>

        {!done && !result ? (
          <div className="text-xs text-muted-foreground">Click "Value" to get an AI-suggested price for this property.</div>
        ) : result ? (
          <div className="space-y-2">
            <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
              <div className="text-xs text-muted-foreground">Suggested Price</div>
              <div className="text-2xl font-bold text-brand">{formatINR(result.suggestedPrice)}</div>
              <div className="flex items-center gap-2 mt-1">
                <Badge className="bg-brand/15 text-brand text-[10px]">confidence {(result.confidence ?? 0).toFixed(2)}</Badge>
              </div>
            </div>
            {result.factors && typeof result.factors === "object" && (
              <div className="text-xs">
                <div className="font-medium mb-1">Factors:</div>
                <ul className="list-disc ml-4 text-muted-foreground space-y-0.5">
                  {Object.entries(result.factors).slice(0, 8).map(([k, v]: [string, any]) => (
                    <li key={k}><span className="capitalize">{k.replace(/([A-Z])/g, " $1").toLowerCase()}</span>: {typeof v === "number" ? formatINRCompact(v) : String(v)}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.reasoning && (
              <div className="text-xs p-2 rounded bg-secondary/40">
                <div className="font-medium mb-0.5">Reasoning:</div>
                {result.reasoning}
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">Valuation unavailable. Try another property.</div>
        )}
      </div>
    </AiCardShell>
  )
}

// ─── 3. Next Best Action ─────────────────────────────────────────────────────

function NextBestActionCard({ leads }: { leads: LeadOpt[] }) {
  const [leadId, setLeadId] = useState("")
  const [result, setResult] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => { if (leads.length > 0 && !leadId) setLeadId(leads[0].id) }, [leads])

  const run = async () => {
    if (!leadId) {
      toast.error("Pick a lead first")
      return
    }
    setLoading(true)
    setDone(false)
    try {
      const res = await api.post<any>("/api/v1/crm/ai/next-best-action", { leadId })
      setResult(res)
      toast.success("Action recommended")
    } catch (err: any) {
      toast.error(err.message || "Failed to compute next-best-action")
    } finally {
      setLoading(false)
      setDone(true)
    }
  }

  return (
    <AiCardShell title="Next Best Action" icon={Target} loading={loading && !result}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Select value={leadId} onValueChange={setLeadId}>
            <SelectTrigger className="flex-1 h-8 text-xs"><SelectValue placeholder="Pick a lead" /></SelectTrigger>
            <SelectContent>
              {leads.map((l) => <SelectItem key={l.id} value={l.id}>{l.name || l.id.slice(-8)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={run} disabled={loading}>
            <Target className="w-3.5 h-3.5 mr-1" />{loading ? "Thinking…" : "Recommend"}
          </Button>
        </div>

        {!done && !result ? (
          <div className="text-xs text-muted-foreground">Click "Recommend" to get the next-best action for this lead.</div>
        ) : result ? (
          <div className="space-y-2">
            <div className="p-3 rounded-lg bg-brand/5 border border-brand/20">
              <div className="flex items-center justify-between mb-1">
                <div className="text-xs text-muted-foreground">Recommended Action</div>
                <Badge className="bg-brand/15 text-brand text-[10px]">score {(result.score ?? 0).toFixed(2)}</Badge>
              </div>
              <div className="text-sm font-medium capitalize">{(result.action || "—").replace(/_/g, " ")}</div>
            </div>
            {result.reasoning && (
              <div className="text-xs p-2 rounded bg-secondary/40">
                <div className="font-medium mb-0.5">Reasoning:</div>
                {result.reasoning}
              </div>
            )}
            {result.contextData && typeof result.contextData === "object" && (
              <div className="text-xs">
                <div className="font-medium mb-1">Context:</div>
                <pre className="text-[10px] font-mono bg-secondary/40 p-2 rounded overflow-x-auto max-h-32">
                  {JSON.stringify(result.contextData, null, 2)}
                </pre>
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">No action computed.</div>
        )}
      </div>
    </AiCardShell>
  )
}

// ─── 4. Follow-up Draft ──────────────────────────────────────────────────────

function FollowupDraftCard({ leads }: { leads: LeadOpt[] }) {
  const [leadId, setLeadId] = useState("")
  const [channel, setChannel] = useState<"whatsapp" | "email" | "sms">("whatsapp")
  const [result, setResult] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [copied, setCopied] = useState(false)

  useEffect(() => { if (leads.length > 0 && !leadId) setLeadId(leads[0].id) }, [leads])

  const run = async () => {
    if (!leadId) {
      toast.error("Pick a lead first")
      return
    }
    setLoading(true)
    setDone(false)
    setResult(null)
    try {
      const res = await api.post<any>("/api/v1/crm/ai/followup-draft", { leadId, channel })
      setResult(res)
      toast.success("Draft generated")
    } catch (err: any) {
      toast.error(err.message || "Failed to draft")
    } finally {
      setLoading(false)
      setDone(true)
    }
  }

  const copy = async () => {
    if (!result?.draft) return
    try {
      await navigator.clipboard.writeText(result.draft)
      setCopied(true)
      toast.success("Copied to clipboard")
      setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error("Copy failed — select manually")
    }
  }

  return (
    <AiCardShell title="Follow-up Draft" icon={MessageSquare} loading={loading && !result}>
      <div className="space-y-3">
        <div className="flex gap-2">
          <Select value={leadId} onValueChange={setLeadId}>
            <SelectTrigger className="flex-1 h-8 text-xs"><SelectValue placeholder="Pick a lead" /></SelectTrigger>
            <SelectContent>
              {leads.map((l) => <SelectItem key={l.id} value={l.id}>{l.name || l.id.slice(-8)}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={channel} onValueChange={(v: any) => setChannel(v)}>
            <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="whatsapp">WhatsApp</SelectItem>
              <SelectItem value="email">Email</SelectItem>
              <SelectItem value="sms">SMS</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={run} disabled={loading}>
            <Sparkles className="w-3.5 h-3.5 mr-1" />{loading ? "Drafting…" : "Draft"}
          </Button>
        </div>

        {!done && !result ? (
          <div className="text-xs text-muted-foreground">Click "Draft" to generate a {channel} follow-up message for this lead.</div>
        ) : result ? (
          <div className="space-y-2">
            {result.subject && (
              <div className="text-xs"><span className="font-medium">Subject:</span> {result.subject}</div>
            )}
            <div className="relative">
              <Textarea
                value={result.draft || ""}
                readOnly
                rows={6}
                className="text-xs font-mono pr-10"
              />
              <Button
                size="sm"
                variant="outline"
                className="absolute top-1 right-1 h-7 w-7 p-0"
                onClick={copy}
                title="Copy"
              >
                {copied ? <Check className="w-3 h-3 text-brand" /> : <Copy className="w-3 h-3" />}
              </Button>
            </div>
            <div className="flex items-center justify-between text-xs">
              <div className="text-muted-foreground">
                Tone: <span className="capitalize">{result.tone || "—"}</span>
              </div>
              <div className="text-muted-foreground">
                Suggested send: {result.suggestedSendTime ? formatDateTime(result.suggestedSendTime) : "—"}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-xs text-muted-foreground">Draft unavailable.</div>
        )}
      </div>
    </AiCardShell>
  )
}
