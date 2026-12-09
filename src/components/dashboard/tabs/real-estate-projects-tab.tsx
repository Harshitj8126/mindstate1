"use client"

/**
 * Real Estate CRM — Projects sub-tab (#4 of 13).
 *
 * Lists projects (GET /api/v1/crm/projects), supports create (POST), and a
 * Project Detail dialog with 4 inner tabs:
 *   • Overview      — basic project info + RERA deep-link
 *   • Units         — table of CrmProjectUnit with status badges
 *   • Cost Sheets   — list of CrmCostSheet versions + line items
 *   • RERA Info     — RERA number validation + portal deep-link button
 *
 * The RERA portal lookup uses GET /api/v1/crm/rera/portals (cached on first
 * detail-dialog open). No indigo / blue.
 */

import { useEffect, useState, useMemo } from "react"
import {
  Building2, Plus, MapPin, FileText, Layers, ExternalLink, RefreshCw,
  ShieldCheck, IndianRupee, ChevronRight,
} from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatINR, formatDate, LoadingBlock, EmptyState, SectionCard, StatusBadge,
  UNIT_STATUS_COLORS, KV,
} from "./real-estate-shared"

interface ProjectSummary {
  id: string; name: string; description?: string; type?: string
  reraNumber?: string; location: string; city?: string; state?: string
  pincode?: string; totalUnits?: number; projectStatus?: string
  isActive: boolean; createdAt: string
  _count?: { units: number }
}

interface ProjectDetail extends ProjectSummary {
  units: any[]
  costSheets: any[]
  _count?: { bookings: number; units: number }
}

export function RealEstateProjectsTab() {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const load = async () => {
    setLoading(true)
    try {
      const res = await api.get<{ projects: ProjectSummary[]; count: number }>("/api/v1/crm/projects")
      setProjects(res.projects || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load projects")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <div className="text-sm text-muted-foreground">
          {projects.length} project{projects.length !== 1 ? "s" : ""} · click a row to view units, cost sheets, and RERA info
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="w-4 h-4 mr-1.5" />Refresh</Button>
          <ProjectCreateDialog onSaved={load} open={createOpen} setOpen={setCreateOpen} trigger={
            <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" size="sm">
              <Plus className="w-4 h-4 mr-1.5" />Add Project
            </Button>
          } />
        </div>
      </div>

      {loading ? (
        <LoadingBlock rows={4} />
      ) : projects.length === 0 ? (
        <EmptyState icon={Building2} title="No projects yet" desc="Create your first project to manage units, cost sheets, bookings, and RERA compliance." />
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {projects.map((p) => (
            <Card
              key={p.id}
              className="hover:border-brand/40 transition-colors cursor-pointer"
              onClick={() => setSelectedId(p.id)}
            >
              <CardContent className="p-4">
                <div className="flex items-start justify-between mb-2 gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-sm truncate">{p.name}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5 truncate">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span className="truncate">{[p.location, p.city, p.state].filter(Boolean).join(", ")}</span>
                    </div>
                  </div>
                  {p.projectStatus && (
                    <Badge variant="secondary" className="text-[10px] capitalize shrink-0">{p.projectStatus}</Badge>
                  )}
                </div>
                {p.description && (
                  <div className="text-xs text-muted-foreground mb-2 line-clamp-2">{p.description}</div>
                )}
                <div className="flex flex-wrap gap-2 mt-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                    <Layers className="w-3 h-3" />
                    {p._count?.units ?? 0} units
                  </span>
                  {p.reraNumber && (
                    <span className="inline-flex items-center gap-1 text-brand">
                      <ShieldCheck className="w-3 h-3" />
                      RERA
                    </span>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <ProjectDetailDialog
        projectId={selectedId}
        onClose={() => setSelectedId(null)}
        onSaved={load}
      />
    </div>
  )
}

// ─── Project create dialog ──────────────────────────────────────────────────

function ProjectCreateDialog({
  onSaved, trigger, open, setOpen,
}: {
  onSaved: () => void
  trigger: React.ReactNode
  open: boolean
  setOpen: (o: boolean) => void
}) {
  const [form, setForm] = useState({
    name: "", description: "", type: "Residential", reraNumber: "",
    location: "", city: "", state: "", pincode: "", totalUnits: 0, projectStatus: "prelaunch",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.name || !form.location) {
      toast.error("Name and location are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/crm/projects", {
        ...form,
        totalUnits: Number(form.totalUnits) || undefined,
      })
      toast.success("Project created")
      setOpen(false)
      setForm({ name: "", description: "", type: "Residential", reraNumber: "", location: "", city: "", state: "", pincode: "", totalUnits: 0, projectStatus: "prelaunch" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to create project")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Project</DialogTitle>
          <DialogDescription>Create a real estate project with location, RERA, and unit count.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Project Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Maratha Greens" />
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Residential">Residential</SelectItem>
                <SelectItem value="Commercial">Commercial</SelectItem>
                <SelectItem value="Mixed">Mixed Use</SelectItem>
                <SelectItem value="Plotting">Plotting</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Project Status</Label>
            <Select value={form.projectStatus} onValueChange={(v) => setForm({ ...form, projectStatus: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="prelaunch">Pre-launch</SelectItem>
                <SelectItem value="launch">Launched</SelectItem>
                <SelectItem value="under_construction">Under Construction</SelectItem>
                <SelectItem value="ready_to_move">Ready to Move</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>RERA Number</Label>
            <Input value={form.reraNumber} onChange={(e) => setForm({ ...form, reraNumber: e.target.value })} placeholder="P52100001234" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Location *</Label>
            <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Baner, Pune" />
          </div>
          <div className="space-y-1.5">
            <Label>City</Label>
            <Input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="Pune" />
          </div>
          <div className="space-y-1.5">
            <Label>State</Label>
            <Input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} placeholder="Maharashtra" />
          </div>
          <div className="space-y-1.5">
            <Label>Pincode</Label>
            <Input value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value })} placeholder="411045" />
          </div>
          <div className="space-y-1.5">
            <Label>Total Units (planned)</Label>
            <Input type="number" value={form.totalUnits} onChange={(e) => setForm({ ...form, totalUnits: parseInt(e.target.value) || 0 })} placeholder="120" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="Premium gated community with amenities..." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Create Project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Project detail dialog ──────────────────────────────────────────────────

function ProjectDetailDialog({
  projectId, onClose, onSaved,
}: {
  projectId: string | null
  onClose: () => void
  onSaved: () => void
}) {
  const [project, setProject] = useState<ProjectDetail | null>(null)
  const [loading, setLoading] = useState(false)
  const [portals, setPortals] = useState<Record<string, string>>({})
  const [portalsLoaded, setPortalsLoaded] = useState(false)

  useEffect(() => {
    if (!projectId) {
      setProject(null)
      return
    }
    setLoading(true)
    api.get<{ project: ProjectDetail }>(`/api/v1/crm/projects/${projectId}`)
      .then((r) => setProject(r.project))
      .catch((err: any) => {
        toast.error(err.message || "Failed to load project detail")
        onClose()
      })
      .finally(() => setLoading(false))
    if (!portalsLoaded) {
      api.get<{ portals: Record<string, string> }>("/api/v1/crm/rera/portals")
        .then((r) => setPortals(r.portals || {}))
        .catch(() => {})
        .finally(() => setPortalsLoaded(true))
    }
  }, [projectId])

  const portalUrl = useMemo(() => {
    if (!project?.state) return null
    return portals[project.state] || null
  }, [project?.state, portals])

  if (!projectId) return null

  return (
    <Dialog open={!!projectId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Building2 className="w-5 h-5" />
            {loading ? "Loading…" : project?.name || "Project Detail"}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <LoadingBlock rows={3} />
        ) : project ? (
          <Tabs defaultValue="overview">
            <TabsList className="w-full justify-start flex-wrap h-auto">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="units">Units ({project.units?.length ?? 0})</TabsTrigger>
              <TabsTrigger value="costsheets">Cost Sheets ({project.costSheets?.length ?? 0})</TabsTrigger>
              <TabsTrigger value="rera">RERA Info</TabsTrigger>
            </TabsList>

            {/* Overview */}
            <TabsContent value="overview" className="space-y-3 mt-4">
              <Card>
                <CardContent className="p-4 space-y-1">
                  <KV label="Name" value={project.name} />
                  <KV label="Type" value={project.type} />
                  <KV label="Status" value={<span className="capitalize">{project.projectStatus || "—"}</span>} />
                  <KV label="Location" value={[project.location, project.city, project.state].filter(Boolean).join(", ")} />
                  <KV label="Pincode" value={project.pincode} />
                  <KV label="RERA Number" value={project.reraNumber || "Not registered"} />
                  <KV label="Total Units (planned)" value={project.totalUnits ?? "—"} />
                  <KV label="Units defined" value={project._count?.units ?? project.units?.length ?? 0} />
                  <KV label="Bookings" value={project._count?.bookings ?? 0} />
                  <KV label="Created" value={formatDate(project.createdAt)} />
                </CardContent>
              </Card>
              {project.description && (
                <Card>
                  <CardContent className="p-4">
                    <div className="text-xs text-muted-foreground mb-1">Description</div>
                    <div className="text-sm">{project.description}</div>
                  </CardContent>
                </Card>
              )}
            </TabsContent>

            {/* Units */}
            <TabsContent value="units" className="mt-4">
              {project.units?.length ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Unit #</TableHead>
                      <TableHead>Wing</TableHead>
                      <TableHead>Floor</TableHead>
                      <TableHead>Config</TableHead>
                      <TableHead className="text-right">Carpet (sqft)</TableHead>
                      <TableHead className="text-right">Base Price</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {project.units.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="font-mono text-xs">{u.unitNumber}</TableCell>
                        <TableCell>{u.wing || "—"}</TableCell>
                        <TableCell>{u.floor ?? "—"}</TableCell>
                        <TableCell>{u.configuration}</TableCell>
                        <TableCell className="text-right">{u.carpetArea ?? "—"}</TableCell>
                        <TableCell className="text-right">{u.basePrice ? formatINR(u.basePrice) : "—"}</TableCell>
                        <TableCell><StatusBadge status={u.status} colorMap={UNIT_STATUS_COLORS} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <EmptyState icon={Layers} title="No units defined" desc="Add units to this project via the API to track inventory." />
              )}
            </TabsContent>

            {/* Cost Sheets */}
            <TabsContent value="costsheets" className="mt-4 space-y-3">
              {project.costSheets?.length ? (
                project.costSheets.map((cs: any) => (
                  <Card key={cs.id}>
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-3">
                        <div className="font-medium text-sm">Version: {cs.version}</div>
                        <div className="text-xs text-muted-foreground">{formatDate(cs.createdAt)}</div>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                        <KV label="Base Price" value={formatINR(cs.basePrice)} />
                        <KV label="Floor Rise" value={cs.floorRise ? formatINR(cs.floorRise) : "—"} />
                        <KV label="PLC Charges" value={cs.plcCharges ? formatINR(cs.plcCharges) : "—"} />
                        <KV label="Amenity" value={cs.amenityCharges ? formatINR(cs.amenityCharges) : "—"} />
                        <KV label="Parking" value={cs.parkingCharges ? formatINR(cs.parkingCharges) : "—"} />
                        <KV label="Club" value={cs.clubMembership ? formatINR(cs.clubMembership) : "—"} />
                        <KV label="Stamp Duty %" value={cs.stampDutyPct ? `${cs.stampDutyPct}%` : "—"} />
                        <KV label="Registration %" value={cs.registrationPct ? `${cs.registrationPct}%` : "—"} />
                        <KV label="Other" value={cs.otherCharges ? formatINR(cs.otherCharges) : "—"} />
                      </div>
                      {cs.items?.length > 0 && (
                        <div className="mt-3 text-xs text-muted-foreground">
                          {cs.items.length} line items in this cost sheet
                        </div>
                      )}
                    </CardContent>
                  </Card>
                ))
              ) : (
                <EmptyState icon={FileText} title="No cost sheets" desc="Cost sheets are used to compute the price breakdown for units in this project." />
              )}
            </TabsContent>

            {/* RERA Info */}
            <TabsContent value="rera" className="mt-4 space-y-3">
              <Card>
                <CardContent className="p-4 space-y-2">
                  <KV label="RERA Number" value={project.reraNumber || "Not registered"} />
                  <KV label="State" value={project.state || "—"} />
                  <KV label="Project Status" value={<span className="capitalize">{project.projectStatus || "—"}</span>} />
                </CardContent>
              </Card>
              {project.reraNumber && portalUrl && (
                <Card className="border-brand/30 bg-brand/5">
                  <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <div className="text-sm font-medium flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-brand" />
                        {project.state} RERA Portal
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">Deep-link to file quarterly updates & verify registration</div>
                    </div>
                    <a href={portalUrl} target="_blank" rel="noopener noreferrer">
                      <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground">
                        Open Portal <ExternalLink className="w-3.5 h-3.5 ml-1" />
                      </Button>
                    </a>
                  </CardContent>
                </Card>
              )}
              {!project.reraNumber && (
                <Card>
                  <CardContent className="p-4 text-sm text-muted-foreground">
                    This project is not RERA-registered. Add a RERA number via the edit dialog once registered.
                  </CardContent>
                </Card>
              )}
              <div className="text-xs text-muted-foreground px-1">
                Tip: use the dedicated RERA sub-tab for quarterly-update filing workflow.
              </div>
            </TabsContent>
          </Tabs>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
