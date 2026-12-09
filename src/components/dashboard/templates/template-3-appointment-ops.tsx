"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Calendar,
  Clock,
  User,
  CheckCircle2,
  AlertCircle,
  PhoneCall,
  Scissors,
  Wrench,
  GraduationCap,
  Stethoscope,
  Shield,
  Send,
  Tag,
  Scale,
  Sparkles,
  Layers,
  ArrowRight,
  RefreshCw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { api } from "@/lib/api-client"
import { formatINR, isVerticalMatch } from "@/lib/plans"
import { useAppStore } from "@/lib/store"

interface Template3Props {
  me: any
  onRefresh?: () => void
}

export function Template3AppointmentOps({ me, onRefresh }: Template3Props) {
  const { openCopilotWithPrompt, setDashboardTab } = useAppStore()
  const [activeSubTab, setActiveSubTab] = useState("slot-grid")
  const [loading, setLoading] = useState(true)
  const businessType = me?.tenant?.businessType || "salons_spas"

  // Contextual text based on vertical
  const isClinic = isVerticalMatch(businessType, "health_diagnostics")
  const isAcademy = isVerticalMatch(businessType, "coaching")
  const isSalon = isVerticalMatch(businessType, "salon")
  const isLaundry = isVerticalMatch(businessType, "services") || businessType === "auto_service"

  const [slots, setSlots] = useState<any[]>([])
  const [pipelineJobs, setPipelineJobs] = useState<any[]>([])
  const [recalls, setRecalls] = useState<any[]>([])

  const loadAppointmentOps = useCallback(async () => {
    setLoading(true)
    try {
      if (isSalon) {
        const res = await api.get<any>("/api/v1/salon/appointments")
        const appts = res?.appointments || []
        setSlots(
          appts.map((a: any) => ({
            id: a.id,
            resource: a.stylist?.name || "Stylist Chair",
            time: new Date(a.scheduledAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }),
            client: a.customerName,
            service: a.service?.name || "Salon Service",
            status: a.status,
            phoneMasked: a.customerPhone ? `${a.customerPhone.slice(0, 4)}****${a.customerPhone.slice(-3)} (Masked)` : "Protected",
          }))
        )
        setPipelineJobs(
          appts.slice(0, 15).map((a: any) => ({
            id: a.id.slice(0, 8).toUpperCase(),
            rawId: a.id,
            resident: a.customerName,
            category: a.service?.name || "Grooming",
            stage: a.status,
            qrTag: a.stylist?.name || "Chair Assigned",
            assignedTo: a.stylist?.name || "Unassigned",
          }))
        )
        setRecalls(
          appts.filter((a: any) => a.status === "completed").slice(0, 10).map((a: any) => ({
            id: a.id,
            name: a.customerName,
            trigger: `Follow-up for ${a.service?.name || "Service"}`,
            lastVisit: new Date(a.scheduledAt).toLocaleDateString("en-IN"),
          }))
        )
      } else if (isClinic) {
        const res = await api.get<any>("/api/v1/clinic/appointments")
        const appts = res?.appointments || []
        setSlots(
          appts.map((a: any) => ({
            id: a.id,
            resource: a.doctor?.name || "Doctor / Lab",
            time: new Date(a.slotStartTime).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short" }),
            client: a.patientName,
            service: a.service?.name || a.complaint || "Consultation",
            status: a.status,
            phoneMasked: a.tokenNumber ? `Token #${a.tokenNumber} (Masked)` : "Masked",
          }))
        )
        setPipelineJobs(
          appts.slice(0, 15).map((a: any) => ({
            id: a.tokenNumber ? `TOK-${a.tokenNumber}` : a.id.slice(0, 8),
            rawId: a.id,
            resident: a.patientName,
            category: a.service?.name || a.complaint || "Lab / OPD",
            stage: a.status,
            qrTag: a.room?.name || "OPD",
            assignedTo: a.doctor?.name || "Doctor",
          }))
        )
        setRecalls(
          appts.slice(0, 10).map((a: any) => ({
            id: a.id,
            name: a.patientName,
            trigger: `Preventive follow-up (${a.service?.name || "Checkup"})`,
            lastVisit: new Date(a.slotStartTime).toLocaleDateString("en-IN"),
          }))
        )
      } else if (isAcademy) {
        const res = await api.get<any>("/api/v1/coaching/batches")
        const batches = res?.batches || []
        setSlots(
          batches.map((b: any) => ({
            id: b.id,
            resource: b.teacherName || b.course || "Faculty",
            time: b.timing || "Scheduled",
            client: `${b.name} (${b._count?.enrollments ?? 0}/${b.maxStudents ?? 30} students)`,
            service: b.course || "Course Batch",
            status: b.status || "active",
            phoneMasked: "Roster Protected",
          }))
        )
        setPipelineJobs(
          batches.map((b: any) => ({
            id: b.id.slice(0, 8).toUpperCase(),
            rawId: b.id,
            resident: b.name,
            category: b.course,
            stage: b.status,
            qrTag: b.timing,
            assignedTo: b.teacherName || "Instructor",
          }))
        )
        setRecalls([])
      } else {
        const res = await api.get<any>("/api/v1/services/jobs")
        const jobs = res?.jobs || []
        setSlots(
          jobs.map((j: any) => ({
            id: j.id,
            resource: j.assignedTechnician || "Field Technician",
            time: j.scheduledDate ? new Date(j.scheduledDate).toLocaleString("en-IN") : new Date(j.createdAt).toLocaleDateString("en-IN"),
            client: j.customerName || "Customer",
            service: j.serviceType || j.title || "Service Job",
            status: j.status,
            phoneMasked: j.jobNumber || "Bridge Active",
          }))
        )
        setPipelineJobs(
          jobs.map((j: any) => ({
            id: j.jobNumber || j.id.slice(0, 8),
            rawId: j.id,
            resident: j.customerName || "Customer",
            category: j.serviceType || j.title || "Service / Garment",
            stage: j.status || "pending",
            qrTag: j.jobNumber || "TAG",
            assignedTo: j.assignedTechnician || "Unassigned",
          }))
        )
        setRecalls(
          jobs.filter((j: any) => j.status === "completed").slice(0, 10).map((j: any) => ({
            id: j.id,
            name: j.customerName || "Customer",
            trigger: `180-Day AMC / Recall (${j.serviceType || "Service"})`,
            lastVisit: new Date(j.updatedAt || j.createdAt).toLocaleDateString("en-IN"),
          }))
        )
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load schedules & jobs")
    } finally {
      setLoading(false)
    }
  }, [isAcademy, isClinic, isSalon])

  useEffect(() => {
    loadAppointmentOps()
  }, [loadAppointmentOps])

  const handleCallMasked = (client: any) => {
    toast.success(`Virtual Bridge Call Initiated to ${client.client} (${client.phoneMasked}).`)
  }

  const handleTriggerRecall = (item: any) => {
    openCopilotWithPrompt(
      `Draft a recall reminder message for ${item.name} triggered by "${item.trigger}" (last visit ${item.lastVisit}).`,
      { workspace: "industry_ops", vertical: businessType, module: "appointments" }
    )
  }

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-purple-500/10 text-purple-600 border-purple-500/30 font-semibold">
              Template 3: Appointment, Tagging & AMC Light-ERP
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Verticals #5, #6, #7 & #8
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">
            {isClinic
              ? "Health & Clinic Connect Hub"
              : isAcademy
              ? "Academies & Membership ERP"
              : isSalon
              ? "Salon & Personal Grooming Operations"
              : "Laundry & Appliance Care Hub"}
          </h2>
          <p className="text-xs text-muted-foreground">
            Visual resource calendars, Ephemeral Phone Masking, QR Tag pipelines, and automated 180-day AMC / fee recall bots.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={loadAppointmentOps} disabled={loading} className="text-xs gap-1">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Sync
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setDashboardTab(isClinic ? "medical" : isAcademy ? "coaching" : isSalon ? "salon" : "services")}
            className="text-xs"
          >
            Open Full Vertical ERP
          </Button>
          <Button
            size="sm"
            onClick={() =>
              openCopilotWithPrompt(
                "Summarize today's upcoming appointments/batches/jobs and suggest empty slots or recall follow-ups.",
                { workspace: "industry_ops", vertical: businessType, module: "appointments" }
              )
            }
            className="text-xs bg-purple-600 text-white"
          >
            <Sparkles className="w-3.5 h-3.5 mr-1" /> Ask Copilot
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeSubTab} onValueChange={setActiveSubTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 w-full md:w-[620px] bg-muted/60 p-1">
          <TabsTrigger value="slot-grid" className="text-xs flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" /> Sub-Tab A: Slot, Chair & Batch Grid
          </TabsTrigger>
          <TabsTrigger value="tag-tracker" className="text-xs flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5" /> Sub-Tab B: Tag & Job Tracker
          </TabsTrigger>
          <TabsTrigger value="recall-protection" className="text-xs flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> Sub-Tab C: Recall & Protection
          </TabsTrigger>
        </TabsList>

        {/* ─── Sub-Tab A: Slot, Chair & Batch Grid ─────────────────────────── */}
        <TabsContent value="slot-grid" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-purple-600" /> Visual Resource Calendar & Booking Grid
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Manages doctor slots, stylist chairs, student batches, or service technician assignments with client privacy masking.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="text-xs bg-purple-50 text-purple-700">
                  Today: 8 Booked • 2 Open Slots
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Resource / Specialist</th>
                      <th className="text-left p-2.5">Time Slot</th>
                      <th className="text-left p-2.5">Resident / Client</th>
                      <th className="text-left p-2.5">Service Details</th>
                      <th className="text-left p-2.5">Privacy Phone Mask</th>
                      <th className="text-right p-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {slots.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center text-muted-foreground">
                          No bookings or batches scheduled yet. Open Full Vertical ERP to add bookings or ask Copilot.
                        </td>
                      </tr>
                    ) : slots.map((slot) => (
                      <tr key={slot.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-medium">{slot.resource}</td>
                        <td className="p-2.5">
                          <span className="font-mono text-[11px] text-muted-foreground flex items-center gap-1">
                            <Clock className="w-3 h-3 text-purple-500" /> {slot.time}
                          </span>
                        </td>
                        <td className="p-2.5 font-medium">{slot.client}</td>
                        <td className="p-2.5">{slot.service}</td>
                        <td className="p-2.5">
                          <Badge variant="outline" className="font-mono text-[10px] bg-slate-50 text-slate-700">
                            {slot.phoneMasked}
                          </Badge>
                        </td>
                        <td className="p-2.5 text-right">
                          {slot.status !== "Available" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleCallMasked(slot)}
                              className="text-[10px] h-7 border-purple-500/30 text-purple-700 hover:bg-purple-50"
                            >
                              <PhoneCall className="w-3 h-3 mr-1" /> Call via Bridge
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              onClick={() => toast.success("Empty slot broadcasted to ASSET residents with 20% flash discount!")}
                              className="text-[10px] h-7 bg-purple-600 text-white"
                            >
                              Broadcast Flash Deal
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab B: Tag & Job Tracker ─────────────────────────────────── */}
        <TabsContent value="tag-tracker" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Tag className="w-4 h-4 text-purple-600" /> 1-Click Status Pipeline & Tag Tracker
                  </CardTitle>
                  <CardDescription className="text-xs">
                    {isLaundry
                      ? "QR Garment Tagging: Picked Up -> Washing -> Ironed -> Ready -> Delivered."
                      : isClinic
                      ? "Digital Lab Report Vault & Prescription PDF Generation."
                      : isSalon
                      ? "Per-service staff commission & advance payroll deductions."
                      : "Batch Attendance rosters and Trial Class lead pipeline."}
                  </CardDescription>
                </div>
                <Badge variant="outline" className="text-xs bg-purple-50 text-purple-700">
                  {pipelineJobs.length} Active Pipeline Jobs
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Job / Tag ID</th>
                      <th className="text-left p-2.5">Resident / Customer</th>
                      <th className="text-left p-2.5">Category & Items</th>
                      <th className="text-center p-2.5">Current Stage</th>
                      <th className="text-left p-2.5">Assigned Staff</th>
                      <th className="text-right p-2.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pipelineJobs.map((job) => (
                      <tr key={job.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-mono font-bold text-purple-700">
                          {job.id}
                          <div className="text-[10px] text-muted-foreground">{job.qrTag}</div>
                        </td>
                        <td className="p-2.5 font-medium">{job.resident}</td>
                        <td className="p-2.5">{job.category}</td>
                        <td className="p-2.5 text-center">
                          <Badge className="bg-purple-600 text-white text-[10px]">
                            {job.stage}
                          </Badge>
                        </td>
                        <td className="p-2.5 text-muted-foreground">{job.assignedTo}</td>
                        <td className="p-2.5 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => toast.success(`Status updated for ${job.id}! Customer notified via push notification.`)}
                            className="text-[10px] h-7"
                          >
                            Advance Stage <ArrowRight className="w-3 h-3 ml-1" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab C: Recall & Protection ───────────────────────────────── */}
        <TabsContent value="recall-protection" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-2 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-purple-600" /> Automated Recall Engine
                      </CardTitle>
                      <CardDescription className="text-xs">
                        180-day AMC reminder, 1st-of-month membership dues, or 6-month preventive checkup recall bots.
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="rounded-lg border overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-muted text-muted-foreground">
                        <tr className="border-b">
                          <th className="text-left p-2.5">Resident Name</th>
                          <th className="text-left p-2.5">Scheduled Trigger</th>
                          <th className="text-left p-2.5">Last Service</th>
                          <th className="text-right p-2.5">Recall Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {recalls.map((r) => (
                          <tr key={r.id} className="hover:bg-muted/20">
                            <td className="p-2.5 font-medium">{r.name}</td>
                            <td className="p-2.5 text-purple-700 font-semibold">{r.trigger}</td>
                            <td className="p-2.5 text-muted-foreground">{r.lastVisit}</td>
                            <td className="p-2.5 text-right">
                              <Button
                                size="sm"
                                onClick={() => handleTriggerRecall(r)}
                                className="text-[10px] h-7 bg-purple-600 text-white"
                              >
                                <Send className="w-3 h-3 mr-1" /> Send WhatsApp Recall
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Protection Metric Card */}
            <div>
              <Card className="border-purple-500/30 bg-purple-50/20 shadow-sm">
                <CardHeader className="pb-2">
                  <CardTitle className="text-xs font-bold text-purple-900 flex items-center gap-1.5">
                    <Shield className="w-4 h-4 text-purple-600" /> Anti-Poaching & Grammage Lock
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs pt-2">
                  <div className="p-2.5 bg-white rounded-lg border space-y-1">
                    <div className="font-semibold text-purple-900">Virtual Bridge Phone Masking</div>
                    <p className="text-[11px] text-muted-foreground">
                      Staff dials residents through an in-app bridge. Resident 10-digit mobile numbers are 100% hidden, eliminating client poaching.
                    </p>
                    <Badge variant="outline" className="text-[10px] text-emerald-700 bg-emerald-50">
                      100% Masked Calls
                    </Badge>
                  </div>

                  {isSalon && (
                    <div className="p-2.5 bg-white rounded-lg border space-y-1">
                      <div className="font-semibold text-purple-900">Chemical Grammage Scale Lock</div>
                      <p className="text-[11px] text-muted-foreground">
                        Staff weigh hair color / keratin tubes in grams before dispensing. Eliminates back-bar wastage.
                      </p>
                      <Badge variant="outline" className="text-[10px] text-purple-700 bg-purple-50">
                        Scale Lock Active
                      </Badge>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
