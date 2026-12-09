"use client"

import { useState } from "react"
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
  ArrowRight
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { formatINR } from "@/lib/plans"

interface Template3Props {
  me: any
  onRefresh?: () => void
}

export function Template3AppointmentOps({ me, onRefresh }: Template3Props) {
  const [activeSubTab, setActiveSubTab] = useState("slot-grid")
  const businessType = me?.tenant?.businessType || "salons_spas"

  // Contextual text based on vertical
  const isClinic = businessType === "health_diagnostics" || businessType === "clinic"
  const isAcademy = businessType === "academies_fitness" || businessType === "coaching"
  const isSalon = businessType === "salons_spas" || businessType === "salon"
  const isLaundry = businessType === "laundry_appliances" || businessType === "services" || businessType === "auto_service"

  // ─── Sub-Tab A: Slot, Chair & Batch Grid ───────────────────────────────────
  const [slots, setSlots] = useState<any[]>([
    {
      id: "slot-1",
      resource: isSalon ? "Stylist Chair 1 (Rahul)" : isClinic ? "Dr. Mehta (Dental Clinic)" : isAcademy ? "Morning 7:00 AM Yoga Batch" : "AC Jet-Wash Tech (Suresh)",
      time: "10:00 AM - 11:00 AM",
      client: "Priya Sharma (Lodha Park 402)",
      service: isSalon ? "Keratin Hair Spa & Trim" : isClinic ? "Dental Scaling & Checkup" : isAcademy ? "Advance Hatha Yoga (12/15 Joined)" : "1.5T Split AC Deep Jet-Wash",
      status: "Confirmed",
      phoneMasked: "+91 98*** **210 (Bridge Active)",
    },
    {
      id: "slot-2",
      resource: isSalon ? "Stylist Chair 2 (Ananya)" : isClinic ? "Phlebotomist Home Drop" : isAcademy ? "Evening 5:30 PM Kids Coding" : "RO Filter AMC Tech (Deepak)",
      time: "11:30 AM - 12:30 PM",
      client: "Vikram Malhotra (Tower B 1104)",
      service: isSalon ? "Beard Grooming + Head Massage" : isClinic ? "Complete Blood Count (CBC) Sample" : isAcademy ? "Python Basics (8/10 Joined)" : "180-Day RO Carbon Filter Swap",
      status: "In-Progress",
      phoneMasked: "+91 97*** **884 (Bridge Active)",
    },
    {
      id: "slot-3",
      resource: isSalon ? "Stylist Chair 3 (Free)" : isClinic ? "Pediatrician Slot 3" : isAcademy ? "Weekend Zumba Batch" : "Technician 3 (Available)",
      time: "02:00 PM - 03:00 PM",
      client: "Slot Available",
      service: "Empty Slot (Eligible for Flash Deal)",
      status: "Available",
      phoneMasked: "N/A",
    },
  ])

  // ─── Sub-Tab B: Tag & Job Tracker ──────────────────────────────────────────
  const [pipelineJobs, setPipelineJobs] = useState<any[]>([
    {
      id: "JOB-481",
      resident: "Anjali Verma (Tower A 701)",
      category: isLaundry ? "Dry Clean 3x Silk Sarees" : isClinic ? "Lab Blood Test CBC" : isSalon ? "Bridal Makeup Package" : "Trial Class Request",
      stage: "Washing / Processing",
      qrTag: "QR-GARM-8891",
      assignedTo: "Staff Member A",
      estCompletion: "Today, 6:00 PM Wave",
    },
    {
      id: "JOB-482",
      resident: "Rajesh Iyer (Tower C 302)",
      category: isLaundry ? "Curtain Steam Press 4 Pcs" : isClinic ? "Digital Lab Report Vault" : isSalon ? "Hair Highlights & Color" : "Monthly Fee Reminded",
      stage: "Ready for Delivery",
      qrTag: "QR-GARM-8892",
      assignedTo: "Staff Member B",
      estCompletion: "Ready for Dispatch",
    },
  ])

  // ─── Sub-Tab C: Recall & Protection ────────────────────────────────────────
  const [recalls] = useState<any[]>([
    {
      id: "r1",
      name: "Sunita Kapoor (Flat 604)",
      trigger: isClinic ? "6-Month Preventive Dental Recall" : isAcademy ? "1st-of-Month Recurring Fee Due" : isSalon ? "30-Day Root Touchup Recall" : "180-Day RO Membrane & Filter AMC",
      lastVisit: "May 2026",
      action: "WhatsApp Bot Scheduled",
    },
    {
      id: "r2",
      name: "Karan Mehta (Tower B 901)",
      trigger: isClinic ? "Annual Lipid Profile Follow-up" : isAcademy ? "Quarterly Gym Membership Renewal" : isSalon ? "Keratin Maintenance Follow-up" : "AC Gas/Jet-Wash Pre-Summer AMC",
      lastVisit: "Apr 2026",
      action: "1-Tap UPI Autopay Sent",
    },
  ])

  const handleCallMasked = (client: any) => {
    toast.success(`Ephemeral Virtual Bridge Call Initiated to ${client.client}! Phone number masked.`);
  }

  const handleTriggerRecall = (item: any) => {
    toast.success(`Automated recall notice dispatched to ${item.name} for ${item.trigger}!`);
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
        <div className="flex items-center gap-2">
          <Badge className="bg-purple-600 text-white font-mono text-xs">
            Phone Masking: PROTECTED
          </Badge>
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
                    {slots.map((slot) => (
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
