"use client"

/**
 * Real Estate CRM — RERA sub-tab (#10 of 13).
 *
 * Renders:
 *   1. A RERA portals table (GET /api/v1/crm/rera/portals) with deep-links.
 *   2. A project selector at the top. Once a project is selected, fetches
 *      the project's quarterly-update timeline
 *      (GET /api/v1/crm/rera/quarterly-updates?projectId=...) and shows
 *      a timeline list with status badges.
 *   3. "Generate Quarterly Update" button (POST
 *      /api/v1/crm/rera/quarterly-updates/generate) for the selected project.
 *   4. "Submit" button per quarterly update row
 *      (POST /api/v1/crm/rera/quarterly-updates/[id]/submit) — accepts an
 *      optional portalRef via inline dialog.
 */

import { useEffect, useState } from "react"
import {
  ShieldCheck, RefreshCw, ExternalLink, Plus, Send, Building2,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatDate, LoadingBlock, EmptyState, StatusBadge, SectionCard, KV,
  QUARTERLY_STATUS_COLORS,
} from "./real-estate-shared"

interface Portal {
  name: string
  url: string
  agentPortal?: string
  quarterlyPortal?: string
  state?: string
}

interface ReraQuarterlyUpdate {
  id: string
  projectId: string
  quarter: number
  year: number
  status: string
  portalUrl?: string
  portalRef?: string
  submittedAt?: string
  submittedBy?: string
  milestones?: any
  photos?: any
  createdAt: string
  project?: { id: string; name: string; reraNumber?: string; state?: string } | null
}

export function RealEstateReraTab() {
  const [portals, setPortals] = useState<Portal[]>([])
  const [portalsLoading, setPortalsLoading] = useState(true)
  const [projects, setProjects] = useState<any[]>([])
  const [projectId, setProjectId] = useState<string>("")
  const [updates, setUpdates] = useState<ReraQuarterlyUpdate[]>([])
  const [updatesLoading, setUpdatesLoading] = useState(false)
  const [submitTarget, setSubmitTarget] = useState<ReraQuarterlyUpdate | null>(null)
  const [generating, setGenerating] = useState(false)

  // Load portals + projects on mount
  useEffect(() => {
    Promise.all([
      api.get<{ portals: any[]; count: number }>("/api/v1/crm/rera/portals")
        .then((r) => {
          // portals may be a Record<state, { name, url, ... }> or an array
          const raw = r.portals
          if (Array.isArray(raw)) {
            setPortals(raw as Portal[])
          } else if (raw && typeof raw === "object") {
            // convert Record<state, Portal> → Portal[]
            setPortals(Object.entries(raw).map(([state, p]: [string, any]) => ({ ...(p as Portal), state })))
          } else {
            setPortals([])
          }
        })
        .catch(() => setPortals([]))
        .finally(() => setPortalsLoading(false)),
      api.get<{ projects: any[] }>("/api/v1/crm/projects")
        .then((r) => {
          setProjects(r.projects || [])
          if (r.projects && r.projects.length > 0) setProjectId(r.projects[0].id)
        })
        .catch(() => setProjects([])),
    ])
  }, [])

  // Load quarterly updates when project changes
  useEffect(() => {
    if (!projectId) {
      setUpdates([])
      return
    }
    setUpdatesLoading(true)
    api.get<{ updates: ReraQuarterlyUpdate[]; count: number }>(`/api/v1/crm/rera/quarterly-updates?projectId=${projectId}`)
      .then((r) => setUpdates(r.updates || []))
      .catch(() => setUpdates([]))
      .finally(() => setUpdatesLoading(false))
  }, [projectId])

  const generate = async () => {
    if (!projectId) {
      toast.error("Select a project first")
      return
    }
    setGenerating(true)
    try {
      await api.post("/api/v1/crm/rera/quarterly-updates/generate", { projectId })
      toast.success("Quarterly update draft generated")
      // refresh
      setUpdatesLoading(true)
      api.get<{ updates: ReraQuarterlyUpdate[]; count: number }>(`/api/v1/crm/rera/quarterly-updates?projectId=${projectId}`)
        .then((r) => setUpdates(r.updates || []))
        .finally(() => setUpdatesLoading(false))
    } catch (err: any) {
      toast.error(err.message || "Failed to generate update")
    } finally {
      setGenerating(false)
    }
  }

  return (
    <div className="space-y-4">
      <SectionCard title="RERA portals" icon={ShieldCheck}>
        {portalsLoading ? (
          <LoadingBlock rows={2} />
        ) : portals.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No portal data" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>State</TableHead>
                <TableHead>Portal</TableHead>
                <TableHead>Agent Portal</TableHead>
                <TableHead>Quarterly Portal</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {portals.map((p) => (
                <TableRow key={p.state || p.name}>
                  <TableCell className="font-medium text-sm">{p.state || "—"}</TableCell>
                  <TableCell className="text-xs">
                    <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline inline-flex items-center gap-1">
                      {p.name} <ExternalLink className="w-3 h-3" />
                    </a>
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.agentPortal ? (
                      <a href={p.agentPortal} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline inline-flex items-center gap-1">
                        Open <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : "—"}
                  </TableCell>
                  <TableCell className="text-xs">
                    {p.quarterlyPortal ? (
                      <a href={p.quarterlyPortal} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline inline-flex items-center gap-1">
                        Open <ExternalLink className="w-3 h-3" />
                      </a>
                    ) : "—"}
                  </TableCell>
                  <TableCell>
                    <a href={p.url} target="_blank" rel="noopener noreferrer">
                      <Button size="sm" variant="outline">Visit</Button>
                    </a>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      <SectionCard
        title="Quarterly-update timeline"
        icon={Building2}
        action={
          <div className="flex items-center gap-2">
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="w-[200px] h-8 text-xs"><SelectValue placeholder="Select project" /></SelectTrigger>
              <SelectContent>
                {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={generate} disabled={!projectId || generating}>
              <Plus className="w-3.5 h-3.5 mr-1" />{generating ? "Generating…" : "Generate Q-Update"}
            </Button>
          </div>
        }
      >
        {!projectId ? (
          <EmptyState icon={Building2} title="Select a project" desc="Pick a project above to view / generate its RERA quarterly-update timeline." />
        ) : updatesLoading ? (
          <LoadingBlock rows={2} />
        ) : updates.length === 0 ? (
          <EmptyState icon={ShieldCheck} title="No quarterly updates" desc="Click 'Generate Q-Update' to draft the current quarter's update from construction milestones." />
        ) : (
          <div className="space-y-2">
            {updates.map((u) => (
              <Card key={u.id}>
                <CardContent className="p-3 flex items-center justify-between gap-3 flex-wrap">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium flex items-center gap-2 flex-wrap">
                      Q{u.quarter} {u.year}
                      <StatusBadge status={u.status} colorMap={QUARTERLY_STATUS_COLORS} />
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Project: {u.project?.name || "—"}
                      {u.submittedAt && ` · submitted ${formatDate(u.submittedAt)}`}
                      {u.portalRef && ` · ref ${u.portalRef}`}
                    </div>
                    {u.portalUrl && (
                      <a href={u.portalUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-brand hover:underline inline-flex items-center gap-1 mt-1">
                        Portal <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  {u.status === "due" && (
                    <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setSubmitTarget(u)}>
                      <Send className="w-3.5 h-3.5 mr-1" />Submit
                    </Button>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </SectionCard>

      <SubmitDialog
        update={submitTarget}
        onClose={() => setSubmitTarget(null)}
        onDone={() => {
          if (projectId) {
            setUpdatesLoading(true)
            api.get<{ updates: ReraQuarterlyUpdate[]; count: number }>(`/api/v1/crm/rera/quarterly-updates?projectId=${projectId}`)
              .then((r) => setUpdates(r.updates || []))
              .finally(() => setUpdatesLoading(false))
          }
        }}
      />
    </div>
  )
}

function SubmitDialog({
  update, onClose, onDone,
}: {
  update: ReraQuarterlyUpdate | null
  onClose: () => void
  onDone: () => void
}) {
  const [portalRef, setPortalRef] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => { if (update) setPortalRef("") }, [update])

  const handleSave = async () => {
    if (!update) return
    setSaving(true)
    try {
      await api.post(`/api/v1/crm/rera/quarterly-updates/${update.id}/submit`, {
        portalRef: portalRef || undefined,
      })
      toast.success("Quarterly update submitted")
      onClose(); onDone()
    } catch (err: any) {
      toast.error(err.message || "Failed to submit")
    } finally {
      setSaving(false)
    }
  }

  if (!update) return null
  return (
    <Dialog open={!!update} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Submit Q{update.quarter} {update.year} update</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="text-xs text-muted-foreground">
            Mark this quarterly update as submitted to the RERA portal. Optionally include the portal reference / receipt number.
          </div>
          <div className="space-y-1.5">
            <Label>Portal reference (optional)</Label>
            <Input value={portalRef} onChange={(e) => setPortalRef(e.target.value)} placeholder="e.g. MAHA/Q4-2024/012345" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Submitting…" : "Mark Submitted"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
