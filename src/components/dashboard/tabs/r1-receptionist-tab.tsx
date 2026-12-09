"use client"
import { useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Badge } from "@/components/ui/badge"
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"

export function R1ReceptionistTab({ tenantId }: { tenantId: string }) {
  const [subTab, setSubTab] = useState("conversations")
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight">R1 Receptionist</h2>
        <p className="text-muted-foreground">
          Your AI front desk — answers queries, books appointments, accepts orders, escalates to you when needed.
        </p>
      </div>
      <Tabs value={subTab} onValueChange={setSubTab}>
        <TabsList className="grid w-full grid-cols-5">
          <TabsTrigger value="conversations">Today</TabsTrigger>
          <TabsTrigger value="escalations">Escalations</TabsTrigger>
          <TabsTrigger value="proposals">Pending</TabsTrigger>
          <TabsTrigger value="metrics">Metrics</TabsTrigger>
          <TabsTrigger value="config">Configure</TabsTrigger>
        </TabsList>
        <TabsContent value="conversations"><ConversationsSubTab tenantId={tenantId} /></TabsContent>
        <TabsContent value="escalations"><EscalationsSubTab tenantId={tenantId} /></TabsContent>
        <TabsContent value="proposals"><ProposalsSubTab tenantId={tenantId} /></TabsContent>
        <TabsContent value="metrics"><MetricsSubTab tenantId={tenantId} /></TabsContent>
        <TabsContent value="config"><ConfigSubTab tenantId={tenantId} /></TabsContent>
      </Tabs>
    </div>
  )
}

function ConversationsSubTab({ tenantId }: { tenantId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["r1-conversations", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/conversations`); return r.json() },
  })
  if (isLoading) return <div>Loading...</div>
  return (
    <Card>
      <CardHeader><CardTitle>Today&apos;s Conversations</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2 max-h-96 overflow-y-auto">
          {data?.conversations?.map((c: any) => (
            <div key={c.id} className="border rounded p-3">
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-medium">{c.customerPhone}</div>
                  <div className="text-sm text-muted-foreground">{c.lastMessage}</div>
                </div>
                <div className="flex gap-2">
                  <Badge variant={c.escalated ? "destructive" : "default"}>{c.escalated ? "Escalated" : "Resolved"}</Badge>
                  {c.lastIntent && <Badge variant="outline">{c.lastIntent}</Badge>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function EscalationsSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ["r1-escalations", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/escalations?status=open`); return r.json() },
  })
  const [responseText, setResponseText] = useState<Record<string, string>>({})
  const respondMutation = useMutation({
    mutationFn: async ({ id, response }: { id: string; response: string }) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/escalations/${id}/respond`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ response }),
      })
      return r.json()
    },
    onSuccess: () => { toast.success("Response sent to customer"); queryClient.invalidateQueries({ queryKey: ["r1-escalations", tenantId] }) },
  })
  if (isLoading) return <div>Loading...</div>
  return (
    <Card>
      <CardHeader><CardTitle>Open Escalations ({data?.escalations?.length || 0})</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-4 max-h-96 overflow-y-auto">
          {data?.escalations?.map((e: any) => (
            <div key={e.id} className="border rounded p-3">
              <div className="text-sm text-muted-foreground">{e.customerPhone}</div>
              <div className="font-medium mt-2">Customer&apos;s question:</div>
              <div className="bg-muted p-2 rounded mt-1">{e.customerMessage}</div>
              <textarea className="w-full mt-2 p-2 border rounded" placeholder="Type your response..." rows={3}
                value={responseText[e.id] || ""} onChange={(ev) => setResponseText({ ...responseText, [e.id]: ev.target.value })} />
              <Button className="mt-2" disabled={!responseText[e.id]}
                onClick={() => respondMutation.mutate({ id: e.id, response: responseText[e.id] })}>
                Send to customer
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function ProposalsSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ["r1-proposals", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals`); return r.json() },
  })
  const approveMutation = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/approve`, { method: "POST" }); return r.json() },
    onSuccess: () => { toast.success("Proposal approved"); queryClient.invalidateQueries({ queryKey: ["r1-proposals", tenantId] }) },
  })
  const rejectMutation = useMutation({
    mutationFn: async (id: string) => { const r = await fetch(`/api/v1/admin/r1-receptionist/pending-proposals/${id}/reject`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Rejected via dashboard" }) }); return r.json() },
    onSuccess: () => { toast.success("Proposal rejected"); queryClient.invalidateQueries({ queryKey: ["r1-proposals", tenantId] }) },
  })
  if (isLoading) return <div>Loading...</div>
  return (
    <Card>
      <CardHeader><CardTitle>Pending Proposals ({data?.proposals?.length || 0})</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-4 max-h-96 overflow-y-auto">
          {data?.proposals?.map((p: any) => (
            <div key={p.id} className="border rounded p-3">
              <div className="font-medium">{p.title}</div>
              <div className="text-sm text-muted-foreground mt-1">{p.description}</div>
              <div className="flex gap-2 mt-2">
                <Button size="sm" onClick={() => approveMutation.mutate(p.id)}>Approve</Button>
                <Button size="sm" variant="outline" onClick={() => rejectMutation.mutate(p.id)}>Reject</Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

function MetricsSubTab({ tenantId }: { tenantId: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["r1-metrics", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/metrics?days=7`); return r.json() },
  })
  if (isLoading) return <div>Loading...</div>
  const m = data?.metrics
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <MetricCard title="Auto-Resolution Rate" value={m ? `${m.autoResolutionRate.toFixed(1)}%` : "—"} subtitle="of all conversations" />
      <MetricCard title="Escalation Rate" value={m ? `${m.escalationRate.toFixed(1)}%` : "—"} subtitle="escalated to owner" />
      <MetricCard title="Avg Response Time" value={m ? `${(m.avgResponseTimeMs / 1000).toFixed(2)}s` : "—"} subtitle="first response" />
      <MetricCard title="Booking Conversion" value={m ? `${m.bookingConversionRate.toFixed(1)}%` : "—"} subtitle="booking intent → booked" />
      <MetricCard title="Order Conversion" value={m ? `${m.orderConversionRate.toFixed(1)}%` : "—"} subtitle="order intent → placed" />
      <MetricCard title="CSAT" value={m?.csatScore ? `${m.csatScore.toFixed(1)}/5` : "N/A"} subtitle="customer satisfaction" />
      <MetricCard title="Reminders Sent" value={m ? `${m.totalRemindersSent}` : "—"} subtitle="last 7 days" />
      <MetricCard title="Proposals" value={m ? `${m.totalProposals}` : "—"} subtitle={`${m?.proposalsApproved || 0} approved, ${m?.proposalsRejected || 0} rejected, ${m?.proposalsAutoExecuted || 0} auto`} />
      <MetricCard title="Total Conversations" value={m ? `${m.totalConversations}` : "—"} subtitle="last 7 days" />
    </div>
  )
}

function MetricCard({ title, value, subtitle }: { title: string; value: string; subtitle: string }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-sm font-medium">{title}</CardTitle></CardHeader>
      <CardContent>
        <div className="text-2xl font-bold">{value}</div>
        <div className="text-xs text-muted-foreground">{subtitle}</div>
      </CardContent>
    </Card>
  )
}

function ConfigSubTab({ tenantId }: { tenantId: string }) {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: ["r1-config", tenantId],
    queryFn: async () => { const r = await fetch(`/api/v1/admin/r1-receptionist/config`); return r.json() },
  })
  const updateMutation = useMutation({
    mutationFn: async (patch: any) => {
      const r = await fetch(`/api/v1/admin/r1-receptionist/config`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      })
      return r.json()
    },
    onSuccess: () => { toast.success("Configuration saved"); queryClient.invalidateQueries({ queryKey: ["r1-config", tenantId] }) },
  })
  if (isLoading) return <div>Loading...</div>
  const config = data?.config
  return (
    <Card>
      <CardHeader><CardTitle>R1 Receptionist Configuration</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div>
          <label className="text-sm font-medium">Persona Override</label>
          <textarea className="w-full mt-1 p-2 border rounded" rows={4} defaultValue={config?.personaOverride || ""}
            placeholder="e.g. You are a friendly, efficient receptionist for {businessName}..."
            onBlur={(e) => updateMutation.mutate({ personaOverride: e.target.value })} />
        </div>
        <div>
          <label className="text-sm font-medium">Command Template Override</label>
          <textarea className="w-full mt-1 p-2 border rounded" rows={4} defaultValue={config?.commandTemplateOverride || ""}
            placeholder="e.g. Check for upcoming bookings in the next 48 hours..."
            onBlur={(e) => updateMutation.mutate({ commandTemplateOverride: e.target.value })} />
        </div>
        <div>
          <label className="text-sm font-medium">Preferred Language</label>
          <select className="w-full mt-1 p-2 border rounded" defaultValue={config?.preferredLanguage || "auto"}
            onChange={(e) => updateMutation.mutate({ preferredLanguage: e.target.value })}>
            <option value="auto">Auto-detect</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="hinglish">Hinglish</option>
            <option value="ta">Tamil</option>
            <option value="te">Telugu</option>
            <option value="kn">Kannada</option>
            <option value="ml">Malayalam</option>
            <option value="bn">Bengali</option>
            <option value="mr">Marathi</option>
            <option value="gu">Gujarati</option>
            <option value="pa">Punjabi</option>
            <option value="or">Odia</option>
            <option value="as">Assamese</option>
            <option value="ur">Urdu</option>
          </select>
        </div>
        <div>
          <label className="text-sm font-medium">Autonomy Tier</label>
          <select className="w-full mt-1 p-2 border rounded" defaultValue={config?.autonomyTier ?? 1}
            onChange={(e) => updateMutation.mutate({ autonomyTier: parseInt(e.target.value) })}>
            <option value={0}>0 — Fully autonomous (executes without approval)</option>
            <option value={1}>1 — Notify (executes + notifies owner)</option>
            <option value={2}>2 — Approval gated (requires owner approval)</option>
          </select>
        </div>
        <div className="flex items-center gap-2">
          <input type="checkbox" defaultChecked={config?.isActive}
            onChange={(e) => updateMutation.mutate({ isActive: e.target.checked })} />
          <label className="text-sm">R1 Active</label>
        </div>
      </CardContent>
    </Card>
  )
}
