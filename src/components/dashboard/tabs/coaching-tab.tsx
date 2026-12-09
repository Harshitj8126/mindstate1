"use client"

import { useEffect, useMemo, useState } from "react"
import {
  GraduationCap, Calendar, Users, IndianRupee, Plus, Trash2, Pencil,
  CheckCircle2, Clock, XCircle, AlertCircle, Phone, Sparkles, Search,
  User, Mail, MapPin, ChevronRight, Receipt, CreditCard, Banknote,
  Smartphone, Wallet, BookOpen, Users2, TrendingUp, CalendarDays, Target,
  Building2, Video,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger,
  DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"
import { CoachAcademicTab } from "./coach-academic-tab"
import { CoachAttendanceTab } from "./coach-attendance-tab"
import { CoachPerformanceTab } from "./coach-performance-tab"
import { CoachFacultyTab } from "./coach-faculty-tab"
import { CoachAdmissionTab } from "./coach-admission-tab"
import { CoachTimetableTab } from "./coach-timetable-tab"
import { CoachBranchTab } from "./coach-branch-tab"
// ─── Phase 3 — AI Edge sub-tabs ─────────────────────────────────────────────
import { CoachAiTab } from "./coach-ai-tab"
import { CoachParentPortalTab } from "./coach-parent-portal-tab"
// ─── Phase 4 — Moat + Scale sub-tabs ─────────────────────────────────────────
import { CoachVideoTab } from "./coach-video-tab"
import { CoachWhiteLabelTab } from "./coach-white-label-tab"
import { CoachRoiTab } from "./coach-roi-tab"

// ─── Domain constants ──────────────────────────────────────────────────────
const COURSES = ["JEE Main", "JEE Advanced", "NEET", "CET", "Foundation 11th", "Foundation 10th"] as const
const COURSE_COLORS: Record<string, string> = {
  "JEE Main": "bg-blue-100 text-blue-700",
  "JEE Advanced": "bg-indigo-100 text-indigo-700",
  NEET: "bg-emerald-100 text-emerald-700",
  CET: "bg-amber-100 text-amber-700",
  "Foundation 11th": "bg-rose-100 text-rose-700",
  "Foundation 10th": "bg-fuchsia-100 text-fuchsia-700",
}

const BATCH_TIMINGS = ["07:00-10:00", "10:00-13:00", "14:00-17:00", "16:00-19:00", "18:00-21:00"] as const

const STUDENT_STATUSES = ["active", "completed", "dropped"] as const
type StudentStatus = (typeof STUDENT_STATUSES)[number]
const STUDENT_STATUS_LABELS: Record<string, string> = {
  active: "Active", completed: "Completed", dropped: "Dropped",
}
const STUDENT_STATUS_COLORS: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  completed: "bg-blue-100 text-blue-700",
  dropped: "bg-red-100 text-red-700",
}
const STUDENT_STATUS_ICONS: Record<string, any> = {
  active: CheckCircle2, completed: GraduationCap, dropped: XCircle,
}

const BATCH_STATUSES = ["active", "completed", "cancelled"] as const
const BATCH_STATUS_LABELS: Record<string, string> = {
  active: "Active", completed: "Completed", cancelled: "Cancelled",
}
const BATCH_STATUS_COLORS: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  completed: "bg-blue-100 text-blue-700",
  cancelled: "bg-red-100 text-red-700",
}

const FEE_STATUSES = ["paid", "pending", "overdue"] as const
type FeeStatus = (typeof FEE_STATUSES)[number]
const FEE_STATUS_LABELS: Record<string, string> = {
  paid: "Paid", pending: "Pending", overdue: "Overdue",
}
const FEE_STATUS_COLORS: Record<string, string> = {
  paid: "bg-green-100 text-green-700",
  pending: "bg-amber-100 text-amber-700",
  overdue: "bg-red-100 text-red-700",
}
const FEE_STATUS_ICONS: Record<string, any> = {
  paid: CheckCircle2, pending: Clock, overdue: AlertCircle,
}

const PAYMENT_MODES = ["upi", "cash", "card", "netbanking"] as const
const PAYMENT_MODE_LABELS: Record<string, string> = {
  upi: "UPI", cash: "Cash", card: "Card", netbanking: "Net Banking",
}
const PAYMENT_MODE_ICONS: Record<string, any> = {
  upi: Smartphone, cash: Banknote, card: CreditCard, netbanking: Wallet,
}

// ─── Demo seed data ────────────────────────────────────────────────────────
const DEMO_BATCHES = [
  { name: "JEE Morning Batch A", course: "JEE Main", startDate: "2025-04-01", endDate: "2026-05-31", timing: "07:00-10:00", maxStudents: 30, teacherName: "Prof. Suresh Iyer", status: "active" },
  { name: "NEET Regular Batch A", course: "NEET", startDate: "2025-04-01", endDate: "2026-05-31", timing: "10:00-13:00", maxStudents: 35, teacherName: "Dr. Anjali Deshmukh", status: "active" },
  { name: "JEE Evening Batch B", course: "JEE Main", startDate: "2025-04-01", endDate: "2026-05-31", timing: "16:00-19:00", maxStudents: 25, teacherName: "Prof. Rajesh Kulkarni", status: "active" },
  { name: "CET Crash Course", course: "CET", startDate: "2026-02-01", endDate: "2026-04-30", timing: "14:00-17:00", maxStudents: 40, teacherName: "Prof. Meera Patil", status: "active" },
  { name: "NEET Repeaters Batch", course: "NEET", startDate: "2025-06-01", endDate: "2026-05-31", timing: "07:00-10:00", maxStudents: 30, teacherName: "Dr. Vikram Bhat", status: "active" },
]

interface DemoStudent {
  name: string; phone: string; email?: string; parentName: string; parentPhone: string;
  address: string; courseName: string; batchName: string; enrollmentDate: string;
  status: StudentStatus; totalFees: number; feesPaid: number; notes?: string;
}
const DEMO_STUDENTS: DemoStudent[] = [
  { name: "Aarav Sharma", phone: "+91 98765 43210", email: "aarav.s@gmail.com", parentName: "Rakesh Sharma", parentPhone: "+91 98220 11223", address: "12, Karve Road, Pune", courseName: "JEE Main", batchName: "JEE Morning Batch A", enrollmentDate: "2025-03-15", status: "active", totalFees: 125000, feesPaid: 60000, notes: "Strong in Physics. Needs help with Organic Chemistry." },
  { name: "Sneha Patil", phone: "+91 98123 45678", email: "sneha.p@gmail.com", parentName: "Suresh Patil", parentPhone: "+91 98220 44556", address: "Flat 4, FC Road, Pune", courseName: "JEE Main", batchName: "JEE Morning Batch A", enrollmentDate: "2025-03-16", status: "active", totalFees: 125000, feesPaid: 125000, notes: "Top scorer in last mock test." },
  { name: "Rohan Iyer", phone: "+91 99001 22334", email: "rohan.iyer@gmail.com", parentName: "Anil Iyer", parentPhone: "+91 98220 77889", address: "23, Baner Road, Pune", courseName: "JEE Main", batchName: "JEE Morning Batch A", enrollmentDate: "2025-03-20", status: "active", totalFees: 125000, feesPaid: 30000 },
  { name: "Isha Reddy", phone: "+91 90876 54321", email: "isha.r@gmail.com", parentName: "Mahesh Reddy", parentPhone: "+91 98220 66554", address: "5, Koregaon Park, Pune", courseName: "NEET", batchName: "NEET Regular Batch A", enrollmentDate: "2025-03-18", status: "active", totalFees: 135000, feesPaid: 90000, notes: "Biology strong. Physics needs practice." },
  { name: "Karan Mehta", phone: "+91 91234 56780", email: "karan.m@gmail.com", parentName: "Paresh Mehta", parentPhone: "+91 98220 33221", address: "78, Model Colony, Pune", courseName: "NEET", batchName: "NEET Regular Batch A", enrollmentDate: "2025-03-19", status: "active", totalFees: 135000, feesPaid: 45000 },
  { name: "Pooja Deshpande", phone: "+91 98180 55667", email: "pooja.d@gmail.com", parentName: "Sanjay Deshpande", parentPhone: "+91 98220 99880", address: "45, Kothrud, Pune", courseName: "NEET", batchName: "NEET Regular Batch A", enrollmentDate: "2025-03-22", status: "active", totalFees: 135000, feesPaid: 135000, notes: "Cleared NEET with 652/720 in 1st attempt." },
  { name: "Aditya Joshi", phone: "+91 90040 67890", email: "aditya.j@gmail.com", parentName: "Nilesh Joshi", parentPhone: "+91 98220 55443", address: "11, Aundh, Pune", courseName: "JEE Main", batchName: "JEE Evening Batch B", enrollmentDate: "2025-04-02", status: "active", totalFees: 125000, feesPaid: 60000 },
  { name: "Tanvi Kulkarni", phone: "+91 99001 33445", email: "tanvi.k@gmail.com", parentName: "Prasad Kulkarni", parentPhone: "+91 98220 22110", address: "67, Viman Nagar, Pune", courseName: "JEE Main", batchName: "JEE Evening Batch B", enrollmentDate: "2025-04-05", status: "active", totalFees: 125000, feesPaid: 30000 },
  { name: "Vedant Nair", phone: "+91 98765 12340", email: "vedant.n@gmail.com", parentName: "Mohan Nair", parentPhone: "+91 98220 88776", address: "34, Hadapsar, Pune", courseName: "CET", batchName: "CET Crash Course", enrollmentDate: "2026-01-15", status: "active", totalFees: 45000, feesPaid: 45000 },
  { name: "Ananya Bhat", phone: "+91 90040 11122", email: "ananya.b@gmail.com", parentName: "Ganesh Bhat", parentPhone: "+91 98220 12345", address: "5, Deccan, Pune", courseName: "CET", batchName: "CET Crash Course", enrollmentDate: "2026-01-16", status: "active", totalFees: 45000, feesPaid: 15000 },
  { name: "Arjun Rao", phone: "+91 98180 22334", email: "arjun.r@gmail.com", parentName: "Krishna Rao", parentPhone: "+91 98220 44551", address: "89, Camp, Pune", courseName: "NEET", batchName: "NEET Repeaters Batch", enrollmentDate: "2025-06-01", status: "active", totalFees: 145000, feesPaid: 80000, notes: "Repeat candidate. Missed NEET by 3 marks last year." },
  { name: "Diya Krishnan", phone: "+91 99001 44556", email: "diya.k@gmail.com", parentName: "Sriram Krishnan", parentPhone: "+91 98220 66778", address: "12, Wakad, Pune", courseName: "NEET", batchName: "NEET Repeaters Batch", enrollmentDate: "2025-06-02", status: "active", totalFees: 145000, feesPaid: 40000 },
  { name: "Sahil Khan", phone: "+91 91234 67890", parentName: "Imran Khan", parentPhone: "+91 98220 77888", address: "23, Kondhwa, Pune", courseName: "JEE Main", batchName: "JEE Morning Batch A", enrollmentDate: "2024-04-01", status: "completed", totalFees: 125000, feesPaid: 125000, notes: "Cleared JEE Main with 98.4 percentile." },
  { name: "Riya Shah", phone: "+91 90040 99887", parentName: "Bhavesh Shah", parentPhone: "+91 98220 11100", address: "45, Sadashiv Peth, Pune", courseName: "NEET", batchName: "NEET Regular Batch A", enrollmentDate: "2024-04-05", status: "completed", totalFees: 135000, feesPaid: 135000, notes: "Admitted to BJ Medical College." },
  { name: "Kabir Singh", phone: "+91 98180 66778", parentName: "Manjit Singh", parentPhone: "+91 98220 33442", address: "8, Shivaji Nagar, Pune", courseName: "JEE Main", batchName: "JEE Evening Batch B", enrollmentDate: "2024-04-01", status: "dropped", totalFees: 125000, feesPaid: 30000, notes: "Discontinued after 2 months — shifted to Mumbai." },
]

// Demo fees built after students & batches exist
function buildDemoFees(students: any[]) {
  const find = (n: string) => students.find(s => s.name === n)
  const now = Date.now()
  const isoFuture = (days: number) => new Date(now + days * 86400 * 1000).toISOString()
  const isoPast = (days: number) => new Date(now - days * 86400 * 1000).toISOString()

  const out: any[] = []
  // Aarav Sharma — 3 installments, 2 paid + 1 pending
  const aarav = find("Aarav Sharma")
  if (aarav) {
    out.push({ studentId: aarav.id, amount: 30000, paymentDate: isoPast(60), paymentMode: "upi", installmentNumber: 1, status: "paid", notes: "Admission + 1st installment via GPay" })
    out.push({ studentId: aarav.id, amount: 30000, paymentDate: isoPast(20), paymentMode: "card", installmentNumber: 2, status: "paid", notes: "HDFC card swipe" })
    out.push({ studentId: aarav.id, amount: 35000, paymentMode: "upi", installmentNumber: 3, status: "pending", dueDate: isoFuture(10), notes: "3rd installment due" })
  }
  // Sneha Patil — fully paid
  const sneha = find("Sneha Patil")
  if (sneha) {
    out.push({ studentId: sneha.id, amount: 50000, paymentDate: isoPast(70), paymentMode: "netbanking", installmentNumber: 1, status: "paid", notes: "HDFC net banking" })
    out.push({ studentId: sneha.id, amount: 40000, paymentDate: isoPast(30), paymentMode: "upi", installmentNumber: 2, status: "paid" })
    out.push({ studentId: sneha.id, amount: 35000, paymentDate: isoPast(2), paymentMode: "cash", installmentNumber: 3, status: "paid", notes: "Cash deposit at office" })
  }
  // Rohan Iyer — 1 paid + 1 overdue + 1 pending
  const rohan = find("Rohan Iyer")
  if (rohan) {
    out.push({ studentId: rohan.id, amount: 30000, paymentDate: isoPast(40), paymentMode: "upi", installmentNumber: 1, status: "paid" })
    out.push({ studentId: rohan.id, amount: 35000, installmentNumber: 2, status: "overdue", dueDate: isoPast(15), notes: "Due date missed — parent to be called" })
    out.push({ studentId: rohan.id, amount: 30000, installmentNumber: 3, status: "pending", dueDate: isoFuture(25) })
  }
  // Isha Reddy — 2 paid + 1 pending
  const isha = find("Isha Reddy")
  if (isha) {
    out.push({ studentId: isha.id, amount: 45000, paymentDate: isoPast(80), paymentMode: "card", installmentNumber: 1, status: "paid" })
    out.push({ studentId: isha.id, amount: 45000, paymentDate: isoPast(25), paymentMode: "upi", installmentNumber: 2, status: "paid" })
    out.push({ studentId: isha.id, amount: 45000, installmentNumber: 3, status: "pending", dueDate: isoFuture(15) })
  }
  // Karan Mehta — 1 paid + 1 overdue
  const karan = find("Karan Mehta")
  if (karan) {
    out.push({ studentId: karan.id, amount: 45000, paymentDate: isoPast(60), paymentMode: "cash", installmentNumber: 1, status: "paid" })
    out.push({ studentId: karan.id, amount: 45000, installmentNumber: 2, status: "overdue", dueDate: isoPast(7) })
  }
  // Pooja Deshpande — all paid
  const pooja = find("Pooja Deshpande")
  if (pooja) {
    out.push({ studentId: pooja.id, amount: 45000, paymentDate: isoPast(120), paymentMode: "upi", installmentNumber: 1, status: "paid" })
    out.push({ studentId: pooja.id, amount: 45000, paymentDate: isoPast(50), paymentMode: "netbanking", installmentNumber: 2, status: "paid" })
    out.push({ studentId: pooja.id, amount: 45000, paymentDate: isoPast(5), paymentMode: "card", installmentNumber: 3, status: "paid" })
  }
  // Aditya Joshi — 2 paid
  const aditya = find("Aditya Joshi")
  if (aditya) {
    out.push({ studentId: aditya.id, amount: 30000, paymentDate: isoPast(30), paymentMode: "upi", installmentNumber: 1, status: "paid" })
    out.push({ studentId: aditya.id, amount: 30000, paymentDate: isoPast(2), paymentMode: "cash", installmentNumber: 2, status: "paid" })
  }
  // Tanvi Kulkarni — 1 paid + 1 pending
  const tanvi = find("Tanvi Kulkarni")
  if (tanvi) {
    out.push({ studentId: tanvi.id, amount: 30000, paymentDate: isoPast(20), paymentMode: "upi", installmentNumber: 1, status: "paid" })
    out.push({ studentId: tanvi.id, amount: 35000, installmentNumber: 2, status: "pending", dueDate: isoFuture(8) })
  }
  // Vedant Nair — fully paid (crash course)
  const vedant = find("Vedant Nair")
  if (vedant) {
    out.push({ studentId: vedant.id, amount: 45000, paymentDate: isoPast(15), paymentMode: "upi", installmentNumber: 1, status: "paid", notes: "Full crash-course fee" })
  }
  // Ananya Bhat — 1 paid + 1 pending
  const ananya = find("Ananya Bhat")
  if (ananya) {
    out.push({ studentId: ananya.id, amount: 15000, paymentDate: isoPast(12), paymentMode: "cash", installmentNumber: 1, status: "paid" })
    out.push({ studentId: ananya.id, amount: 15000, installmentNumber: 2, status: "pending", dueDate: isoFuture(20) })
  }
  // Arjun Rao (repeaters) — 2 paid + 1 pending
  const arjun = find("Arjun Rao")
  if (arjun) {
    out.push({ studentId: arjun.id, amount: 40000, paymentDate: isoPast(90), paymentMode: "netbanking", installmentNumber: 1, status: "paid" })
    out.push({ studentId: arjun.id, amount: 40000, paymentDate: isoPast(15), paymentMode: "upi", installmentNumber: 2, status: "paid" })
    out.push({ studentId: arjun.id, amount: 65000, installmentNumber: 3, status: "pending", dueDate: isoFuture(12) })
  }
  // Diya Krishnan — 1 paid + 1 overdue
  const diya = find("Diya Krishnan")
  if (diya) {
    out.push({ studentId: diya.id, amount: 40000, paymentDate: isoPast(50), paymentMode: "card", installmentNumber: 1, status: "paid" })
    out.push({ studentId: diya.id, amount: 45000, installmentNumber: 2, status: "overdue", dueDate: isoPast(3) })
  }
  // Completed students — all paid
  const sahil = find("Sahil Khan")
  if (sahil) {
    out.push({ studentId: sahil.id, amount: 125000, paymentDate: isoPast(420), paymentMode: "upi", installmentNumber: 1, status: "paid", notes: "One-time full fee payment" })
  }
  const riya = find("Riya Shah")
  if (riya) {
    out.push({ studentId: riya.id, amount: 135000, paymentDate: isoPast(420), paymentMode: "netbanking", installmentNumber: 1, status: "paid", notes: "One-time full fee payment" })
  }
  return out
}

// ─── Main CoachingTab component ────────────────────────────────────────────
export function CoachingTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [students, setStudents] = useState<any[]>([])
  const [batches, setBatches] = useState<any[]>([])
  const [fees, setFees] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [seedLoading, setSeedLoading] = useState(false)

  // Dialog state
  const [studentDialogOpen, setStudentDialogOpen] = useState(false)
  const [editingStudent, setEditingStudent] = useState<any | null>(null)
  const [batchDialogOpen, setBatchDialogOpen] = useState(false)
  const [editingBatch, setEditingBatch] = useState<any | null>(null)
  const [feeDialogOpen, setFeeDialogOpen] = useState(false)
  const [editingFee, setEditingFee] = useState<any | null>(null)
  const [selectedFee, setSelectedFee] = useState<any | null>(null)
  const [selectedStudent, setSelectedStudent] = useState<any | null>(null)

  // Filter state
  const [searchStu, setSearchStu] = useState("")
  const [searchBat, setSearchBat] = useState("")
  const [searchFee, setSearchFee] = useState("")
  const [stuStatusFilter, setStuStatusFilter] = useState<string>("all")
  const [stuBatchFilter, setStuBatchFilter] = useState<string>("all")
  const [stuCourseFilter, setStuCourseFilter] = useState<string>("all")
  const [feeStatusFilter, setFeeStatusFilter] = useState<string>("all")

  const loadAll = () => {
    setLoading(true)
    api.get<any>("/api/v1/coaching/dashboard").then(setDashboard).catch(() => {})
    api.get<{ students: any[] }>("/api/v1/coaching/students").then((st) => setStudents(st.students)).catch(() => {})
    api.get<{ batches: any[] }>("/api/v1/coaching/batches").then((ba) => setBatches(ba.batches)).catch(() => {})
    api.get<{ fees: any[] }>("/api/v1/coaching/fees").then((fe) => setFees(fe.fees)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  const handleLoadDemo = async () => {
    setSeedLoading(true)
    let batAdded = 0
    let stuAdded = 0
    let feeAdded = 0
    try {
      // 1. Seed batches
      for (const b of DEMO_BATCHES) {
        try {
          await api.post("/api/v1/coaching/batches", b)
          batAdded++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
            return
          }
        }
      }
      // 2. Re-fetch batches to resolve IDs
      const batRes = await api.get<{ batches: any[] }>("/api/v1/coaching/batches")
      const batById = new Map(batRes.batches.map(b => [b.name, b]))

      // 3. Seed students (resolve batchId by name)
      for (const s of DEMO_STUDENTS) {
        const batch = batById.get(s.batchName)
        try {
          await api.post("/api/v1/coaching/students", {
            name: s.name, phone: s.phone, email: s.email, parentName: s.parentName,
            parentPhone: s.parentPhone, address: s.address, courseName: s.courseName,
            batchId: batch?.id || null, enrollmentDate: s.enrollmentDate,
            status: s.status, totalFees: s.totalFees, feesPaid: s.feesPaid, notes: s.notes,
          })
          stuAdded++
        } catch (err: any) {
          if (!String(err.message).includes("already exists")) {
            toast.error(err.message)
          }
        }
      }
      // 4. Re-fetch students, build demo fees
      const stuRes = await api.get<{ students: any[] }>("/api/v1/coaching/students")
      const demoFees = buildDemoFees(stuRes.students)
      for (const f of demoFees) {
        try {
          await api.post("/api/v1/coaching/fees", f)
          feeAdded++
        } catch (err: any) {
          toast.error(err.message)
        }
      }
      toast.success(`Loaded ${batAdded} batches, ${stuAdded} students, ${feeAdded} fee records.`)
      loadAll()
      onRefresh()
    } finally {
      setSeedLoading(false)
    }
  }

  // ─── Filtered lists ────────────────────────────────────────────────────────
  const filteredStudents = students.filter(s => {
    if (stuStatusFilter !== "all" && s.status !== stuStatusFilter) return false
    if (stuBatchFilter !== "all" && s.batchId !== stuBatchFilter) return false
    if (stuCourseFilter !== "all" && s.courseName !== stuCourseFilter) return false
    if (!searchStu) return true
    const q = searchStu.toLowerCase()
    return s.name?.toLowerCase().includes(q) ||
      s.phone?.toLowerCase().includes(q) ||
      s.email?.toLowerCase().includes(q) ||
      s.parentName?.toLowerCase().includes(q) ||
      s.parentPhone?.toLowerCase().includes(q) ||
      s.courseName?.toLowerCase().includes(q)
  })

  // Group students by batch for display (null batch → "Unassigned")
  const studentsByBatch = useMemo(() => {
    const map = new Map<string, { batch: any; students: any[] }>()
    for (const s of filteredStudents) {
      const key = s.batchId || "__none"
      if (!map.has(key)) {
        map.set(key, { batch: s.batch || null, students: [] })
      }
      map.get(key)!.students.push(s)
    }
    return Array.from(map.entries()).map(([k, v]) => ({ key: k, ...v }))
  }, [filteredStudents])

  const filteredBatches = batches.filter(b => {
    if (!searchBat) return true
    const q = searchBat.toLowerCase()
    return b.name?.toLowerCase().includes(q) ||
      b.course?.toLowerCase().includes(q) ||
      b.teacherName?.toLowerCase().includes(q) ||
      b.timing?.toLowerCase().includes(q)
  })

  const filteredFees = fees.filter(f => {
    if (feeStatusFilter !== "all" && f.status !== feeStatusFilter) return false
    if (!searchFee) return true
    const q = searchFee.toLowerCase()
    return f.student?.name?.toLowerCase().includes(q) ||
      f.student?.phone?.toLowerCase().includes(q) ||
      f.student?.parentName?.toLowerCase().includes(q) ||
      f.notes?.toLowerCase().includes(q)
  })

  // ─── Delete handlers ──────────────────────────────────────────────────────
  const handleDeleteStudent = async (s: any) => {
    if (!confirm(`Delete student "${s.name}"? This will also delete their fee records.`)) return
    try {
      await api.delete(`/api/v1/coaching/students/${s.id}`)
      toast.success("Student deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleDeleteBatch = async (b: any) => {
    if (!confirm(`Delete batch "${b.name}"? Only allowed when no students are enrolled.`)) return
    try {
      await api.delete(`/api/v1/coaching/batches/${b.id}`)
      toast.success("Batch deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleDeleteFee = async (f: any) => {
    if (!confirm(`Delete this fee record? (₹${f.amount} for ${f.student?.name})`)) return
    try {
      await api.delete(`/api/v1/coaching/fees/${f.id}`)
      toast.success("Fee record deleted")
      loadAll()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  if (loading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading Coaching module…</div>
  }

  const s = dashboard?.summary || {}

  return (
    <div className="space-y-6">
      {/* Header with demo loader */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
              <GraduationCap className="w-5 h-5" />
            </div>
            <div>
              <div className="font-medium">Coaching Institute Operations</div>
              <div className="text-sm text-muted-foreground">Manage students, batches and fee collections end-to-end. JEE Main / NEET / CET ready.</div>
            </div>
          </div>
          <Button onClick={handleLoadDemo} disabled={seedLoading} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {seedLoading ? "Seeding…" : <><Sparkles className="w-4 h-4 mr-2" /> Load demo data</>}
          </Button>
        </CardContent>
      </Card>

      {/* Summary stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Total Students" value={s.totalStudents || 0} icon={Users} accent />
        <StatCard label="Active Batches" value={s.activeBatches || 0} icon={BookOpen} />
        <StatCard label="Fees Collected" value={`₹${Number(s.totalCollected || 0).toLocaleString("en-IN")}`} icon={IndianRupee} />
        <StatCard label="Pending + Overdue" value={`₹${Number((s.totalPending || 0) + (s.totalOverdue || 0)).toLocaleString("en-IN")}`} icon={Clock} />
      </div>

      {/* Revenue detail cards */}
      <div className="grid md:grid-cols-3 gap-4">
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><IndianRupee className="w-4 h-4" /> Total Billed</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">₹{Number(s.totalFeesBilled || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">Across {s.totalStudents || 0} students · ₹{Math.round((s.totalFeesBilled || 0) / Math.max(s.totalStudents || 1, 1)).toLocaleString("en-IN")}/student avg</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><CheckCircle2 className="w-4 h-4" /> Collected</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-green-700">₹{Number(s.totalFeesPaid || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1">This month ₹{Number(s.monthCollected || 0).toLocaleString("en-IN")} · {((s.totalFeesBilled || 0) > 0 ? Math.round(((s.totalFeesPaid || 0) / s.totalFeesBilled) * 100) : 0)}% of billed</div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><AlertCircle className="w-4 h-4" /> Outstanding</CardTitle></CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-red-700">₹{Number(s.outstanding || 0).toLocaleString("en-IN")}</div>
            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
              <span className="flex items-center gap-1"><Clock className="w-3 h-3 text-amber-600" />₹{Number(s.totalPending || 0).toLocaleString("en-IN")} pending</span>
              <span className="flex items-center gap-1"><AlertCircle className="w-3 h-3 text-red-500" />₹{Number(s.totalOverdue || 0).toLocaleString("en-IN")} overdue</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Fee status pipeline */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2"><Receipt className="w-4 h-4" /> Fee Collection Pipeline</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap items-stretch gap-2">
            {FEE_STATUSES.map((st, i) => {
              const Icon = FEE_STATUS_ICONS[st]
              const count = dashboard?.byFeeStatus?.[st] || 0
              const total = (s.totalStudents || 1)
              const amount = st === "paid" ? s.totalCollected : st === "pending" ? s.totalPending : s.totalOverdue
              return (
                <div key={st} className="flex items-center gap-2 flex-1 min-w-[180px]">
                  <div className={cn("flex-1 rounded-xl border p-3", FEE_STATUS_COLORS[st])}>
                    <div className="flex items-center justify-between mb-1">
                      <Icon className="w-4 h-4" />
                      <span className="text-2xl font-bold">{count}</span>
                    </div>
                    <div className="text-[10px] uppercase tracking-wide font-medium">{FEE_STATUS_LABELS[st]}</div>
                    <div className="text-xs font-bold mt-0.5">₹{Number(amount || 0).toLocaleString("en-IN")}</div>
                  </div>
                  {i < FEE_STATUSES.length - 1 && <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="students">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="students"><Users className="w-4 h-4 mr-2" /> Students ({students.length})</TabsTrigger>
          <TabsTrigger value="batches"><BookOpen className="w-4 h-4 mr-2" /> Batches ({batches.length})</TabsTrigger>
          <TabsTrigger value="fees"><Receipt className="w-4 h-4 mr-2" /> Fees ({fees.length})</TabsTrigger>
          <TabsTrigger value="academics"><BookOpen className="w-4 h-4 mr-2" /> Academics</TabsTrigger>
          <TabsTrigger value="attendance"><Calendar className="w-4 h-4 mr-2" /> Attendance</TabsTrigger>
          <TabsTrigger value="performance"><TrendingUp className="w-4 h-4 mr-2" /> Performance</TabsTrigger>
          <TabsTrigger value="faculty"><Users className="w-4 h-4 mr-2" /> Faculty</TabsTrigger>
          <TabsTrigger value="admissions"><GraduationCap className="w-4 h-4 mr-2" /> Admissions</TabsTrigger>
          <TabsTrigger value="timetable"><CalendarDays className="w-4 h-4 mr-2" /> Timetable</TabsTrigger>
          <TabsTrigger value="branches"><Building2 className="w-4 h-4 mr-2" /> Branches</TabsTrigger>
          <TabsTrigger value="ai-tools"><Sparkles className="w-4 h-4 mr-2" /> AI Tools</TabsTrigger>
          <TabsTrigger value="parent-portal"><Users className="w-4 h-4 mr-2" /> Parent Portal</TabsTrigger>
          <TabsTrigger value="videos"><Video className="w-4 h-4 mr-2" /> Videos</TabsTrigger>
          <TabsTrigger value="white-label"><Building2 className="w-4 h-4 mr-2" /> White Label</TabsTrigger>
          <TabsTrigger value="roi"><TrendingUp className="w-4 h-4 mr-2" /> ROI</TabsTrigger>
        </TabsList>

        {/* ─── Students tab ─────────────────────────────────────────────────── */}
        <TabsContent value="students" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={searchStu} onChange={(e) => setSearchStu(e.target.value)} placeholder="Search student / parent / phone…" className="pl-8 w-64" />
              </div>
              <Select value={stuStatusFilter} onValueChange={setStuStatusFilter}>
                <SelectTrigger className="w-36"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {STUDENT_STATUSES.map(st => <SelectItem key={st} value={st}>{STUDENT_STATUS_LABELS[st]}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={stuCourseFilter} onValueChange={setStuCourseFilter}>
                <SelectTrigger className="w-40"><SelectValue placeholder="All courses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All courses</SelectItem>
                  {COURSES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={stuBatchFilter} onValueChange={setStuBatchFilter}>
                <SelectTrigger className="w-52"><SelectValue placeholder="All batches" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  <SelectItem value="all">All batches</SelectItem>
                  {batches.map(b => <SelectItem key={b.id} value={b.id}>{b.name} ({b.course})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <StudentDialog
              open={studentDialogOpen}
              onOpenChange={(o) => { setStudentDialogOpen(o); if (!o) setEditingStudent(null) }}
              editing={editingStudent}
              batches={batches}
              onSaved={() => { loadAll(); setStudentDialogOpen(false); setEditingStudent(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingStudent(null); setStudentDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Student
                </Button>
              }
            />
          </div>

          {filteredStudents.length === 0 ? (
            <EmptyState icon={Users} title="No students yet" desc="Enroll your first student or click 'Load demo data' to seed 15 students across JEE Main, NEET and CET batches with realistic fee records." />
          ) : (
            <div className="space-y-4 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {studentsByBatch.map(({ key, batch, students: sList }) => {
                const enrolled = batch?._count?.students ?? sList.length
                const cap = batch?.maxStudents ?? 0
                const capPct = cap > 0 ? Math.min(100, Math.round((enrolled / cap) * 100)) : 0
                return (
                  <Card key={key} className="border-brand/20">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2">
                          <BookOpen className="w-4 h-4 text-brand" />
                          <span>{batch ? batch.name : "Unassigned"}</span>
                          {batch && <Badge className={cn(COURSE_COLORS[batch.course] || "bg-gray-100 text-gray-700", "text-[10px]")}>{batch.course}</Badge>}
                          {batch && <Badge variant="outline" className="text-[10px]"><Clock className="w-3 h-3 mr-0.5" />{batch.timing}</Badge>}
                          {batch && <Badge variant="outline" className="text-[10px]"><User className="w-3 h-3 mr-0.5" />{batch.teacherName}</Badge>}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {sList.length} student{sList.length !== 1 ? "s" : ""} shown
                          {cap > 0 && <span className="ml-2">· {enrolled}/{cap} enrolled ({capPct}%)</span>}
                        </div>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="pt-2 space-y-2">
                      {sList.map(stu => {
                        const StatusIcon = STUDENT_STATUS_ICONS[stu.status] || CheckCircle2
                        const feePct = stu.totalFees > 0 ? Math.min(100, Math.round((stu.feesPaid / stu.totalFees) * 100)) : 0
                        return (
                          <Card key={stu.id} className="hover:border-brand/40 transition-colors">
                            <CardContent className="p-4">
                              <div className="flex items-start justify-between gap-3 flex-wrap">
                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                  <div className={cn("flex items-center justify-center w-10 h-10 rounded-full", stu.courseName ? COURSE_COLORS[stu.courseName] : "bg-brand/10 text-brand")}>
                                    <GraduationCap className="w-5 h-5" />
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <span className="font-medium text-sm">{stu.name}</span>
                                      <Badge className={cn(STUDENT_STATUS_COLORS[stu.status], "text-[10px]")}><StatusIcon className="w-2.5 h-2.5 mr-0.5" />{STUDENT_STATUS_LABELS[stu.status]}</Badge>
                                      {stu.courseName && <Badge className={cn(COURSE_COLORS[stu.courseName], "text-[10px]")}>{stu.courseName}</Badge>}
                                    </div>
                                    <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                                      <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{stu.phone}</span>
                                      {stu.parentName && <span className="flex items-center gap-1"><User className="w-3 h-3" />{stu.parentName}</span>}
                                      {stu.parentPhone && <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{stu.parentPhone}</span>}
                                      <span className="flex items-center gap-1"><CalendarDays className="w-3 h-3" />Enr. {new Date(stu.enrollmentDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>
                                    </div>
                                    {/* Fee progress bar */}
                                    <div className="mt-2 flex items-center gap-2">
                                      <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden max-w-xs">
                                        <div className={cn("h-full", feePct === 100 ? "bg-green-500" : feePct >= 50 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${feePct}%` }} />
                                      </div>
                                      <span className="text-[10px] text-muted-foreground">₹{Number(stu.feesPaid).toLocaleString("en-IN")} / ₹{Number(stu.totalFees).toLocaleString("en-IN")} ({feePct}%)</span>
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  <Button size="sm" variant="ghost" className="h-7" onClick={() => setSelectedStudent(stu)}>
                                    <ChevronRight className="w-3 h-3" /> View
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingStudent(stu); setStudentDialogOpen(true) }}>
                                    <Pencil className="w-3 h-3" />
                                  </Button>
                                  <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteStudent(stu)}>
                                    <Trash2 className="w-3 h-3" />
                                  </Button>
                                </div>
                              </div>
                            </CardContent>
                          </Card>
                        )
                      })}
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Batches tab ─────────────────────────────────────────────────── */}
        <TabsContent value="batches" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
              <Input value={searchBat} onChange={(e) => setSearchBat(e.target.value)} placeholder="Search batch / course / teacher…" className="pl-8 w-72" />
            </div>
            <BatchDialog
              open={batchDialogOpen}
              onOpenChange={(o) => { setBatchDialogOpen(o); if (!o) setEditingBatch(null) }}
              editing={editingBatch}
              onSaved={() => { loadAll(); setBatchDialogOpen(false); setEditingBatch(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingBatch(null); setBatchDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Batch
                </Button>
              }
            />
          </div>
          {filteredBatches.length === 0 ? (
            <EmptyState icon={BookOpen} title="No batches yet" desc="Create batches like 'JEE Morning Batch A' (07:00-10:00) with course, teacher name and max students. Or click 'Load demo data' for 5 sample batches." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredBatches.map(b => {
                const enrolled = b._count?.students || 0
                const cap = b.maxStudents || 0
                const capPct = cap > 0 ? Math.min(100, Math.round((enrolled / cap) * 100)) : 0
                return (
                  <Card key={b.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex items-center gap-2">
                          <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-brand/10 text-brand">
                            <BookOpen className="w-5 h-5" />
                          </div>
                          <div>
                            <div className="font-semibold text-sm">{b.name}</div>
                            <Badge className={cn(COURSE_COLORS[b.course] || "bg-gray-100 text-gray-700", "text-[10px] mt-0.5")}>{b.course}</Badge>
                          </div>
                        </div>
                        <Badge className={cn(BATCH_STATUS_COLORS[b.status], "text-[10px]")}>{BATCH_STATUS_LABELS[b.status]}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground space-y-1">
                        <div className="flex items-center gap-1.5"><Clock className="w-3 h-3" />{b.timing}</div>
                        {b.teacherName && <div className="flex items-center gap-1.5"><User className="w-3 h-3" />{b.teacherName}</div>}
                        <div className="flex items-center gap-1.5"><Calendar className="w-3 h-3" />Starts {new Date(b.startDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}{b.endDate ? ` · ends ${new Date(b.endDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : ""}</div>
                      </div>
                      {/* Capacity progress */}
                      <div className="mt-3">
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1">
                          <span>Capacity</span>
                          <span>{enrolled}/{cap || "∞"} enrolled {cap > 0 ? `(${capPct}%)` : ""}</span>
                        </div>
                        <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                          <div className={cn("h-full", capPct >= 90 ? "bg-red-500" : capPct >= 70 ? "bg-amber-500" : "bg-brand")} style={{ width: `${capPct}%` }} />
                        </div>
                      </div>
                      <div className="flex items-center gap-2 mt-3 pt-3 border-t">
                        <Badge variant="outline" className="text-[10px]"><Users className="w-3 h-3 mr-0.5" />{enrolled} student{enrolled !== 1 ? "s" : ""}</Badge>
                        <div className="flex-1" />
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingBatch(b); setBatchDialogOpen(true) }}>
                          <Pencil className="w-3 h-3 mr-1" /> Edit
                        </Button>
                        <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteBatch(b)}>
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Fees tab ───────────────────────────────────────────────────── */}
        <TabsContent value="fees" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative">
                <Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
                <Input value={searchFee} onChange={(e) => setSearchFee(e.target.value)} placeholder="Search student / notes…" className="pl-8 w-64" />
              </div>
              <Select value={feeStatusFilter} onValueChange={setFeeStatusFilter}>
                <SelectTrigger className="w-36"><SelectValue placeholder="All statuses" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All statuses</SelectItem>
                  {FEE_STATUSES.map(st => <SelectItem key={st} value={st}>{FEE_STATUS_LABELS[st]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <FeeDialog
              open={feeDialogOpen}
              onOpenChange={(o) => { setFeeDialogOpen(o); if (!o) setEditingFee(null) }}
              editing={editingFee}
              students={students}
              onSaved={() => { loadAll(); setFeeDialogOpen(false); setEditingFee(null) }}
              trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => { setEditingFee(null); setFeeDialogOpen(true) }}>
                  <Plus className="w-4 h-4 mr-2" /> Add Fee Record
                </Button>
              }
            />
          </div>
          {filteredFees.length === 0 ? (
            <EmptyState icon={Receipt} title="No fee records yet" desc="Track installments with due dates, payment modes (UPI/Cash/Card/Net Banking) and status (paid/pending/overdue). Or click 'Load demo data' for sample fee records." />
          ) : (
            <div className="space-y-2 max-h-[800px] overflow-y-auto pr-1 custom-scroll">
              {filteredFees.map(f => {
                const StatusIcon = FEE_STATUS_ICONS[f.status] || Clock
                const ModeIcon = PAYMENT_MODE_ICONS[f.paymentMode] || Banknote
                const st = f.student
                return (
                  <Card key={f.id} className="hover:border-brand/40 transition-colors">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0 flex-1">
                          <div className={cn("flex items-center justify-center w-10 h-10 rounded-full shrink-0", FEE_STATUS_COLORS[f.status])}>
                            <ModeIcon className="w-5 h-5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-medium text-sm">{st?.name || "Unknown student"}</span>
                              <Badge className={cn(FEE_STATUS_COLORS[f.status], "text-[10px]")}><StatusIcon className="w-2.5 h-2.5 mr-0.5" />{FEE_STATUS_LABELS[f.status]}</Badge>
                              <Badge variant="outline" className="text-[10px]"># Installment {f.installmentNumber}</Badge>
                              <Badge variant="outline" className="text-[10px]">{PAYMENT_MODE_LABELS[f.paymentMode] || f.paymentMode}</Badge>
                            </div>
                            <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                              {st?.courseName && <span className="flex items-center gap-1"><BookOpen className="w-3 h-3" />{st.courseName}</span>}
                              {st?.batch?.name && <span className="flex items-center gap-1"><Calendar className="w-3 h-3" />{st.batch.name}</span>}
                              {st?.phone && <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{st.phone}</span>}
                              {f.status === "paid" && f.paymentDate && <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" />Paid {new Date(f.paymentDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>}
                              {f.status !== "paid" && f.dueDate && (
                                <span className={cn("flex items-center gap-1 font-medium", f.status === "overdue" ? "text-red-600" : "text-amber-600")}>
                                  <AlertCircle className="w-3 h-3" />Due {new Date(f.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                                </span>
                              )}
                            </div>
                            {f.notes && <div className="text-xs text-muted-foreground mt-1 line-clamp-1 italic">"{f.notes}"</div>}
                          </div>
                        </div>
                        <div className="text-right shrink-0 flex flex-col items-end gap-1">
                          <div className="text-lg font-bold">₹{Number(f.amount).toLocaleString("en-IN")}</div>
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="outline" className="h-7" onClick={() => setSelectedFee(f)}>
                              <ChevronRight className="w-3 h-3" /> Details
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7" onClick={() => { setEditingFee(f); setFeeDialogOpen(true) }}>
                              <Pencil className="w-3 h-3" />
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 text-red-600 hover:text-red-700" onClick={() => handleDeleteFee(f)}>
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Academics tab (Phase 1) ──────────────────────────────────────── */}
        <TabsContent value="academics" className="space-y-4">
          <CoachAcademicTab me={me} />
        </TabsContent>

        {/* ─── Attendance tab (Phase 1) ────────────────────────────────────── */}
        <TabsContent value="attendance" className="space-y-4">
          <CoachAttendanceTab me={me} />
        </TabsContent>

        {/* ─── Performance tab (Phase 1) ───────────────────────────────────── */}
        <TabsContent value="performance" className="space-y-4">
          <CoachPerformanceTab me={me} />
        </TabsContent>

        {/* ─── Faculty tab (Phase 2) ──────────────────────────────────────── */}
        <TabsContent value="faculty" className="space-y-4">
          <CoachFacultyTab />
        </TabsContent>

        {/* ─── Admissions tab (Phase 2) ──────────────────────────────────── */}
        <TabsContent value="admissions" className="space-y-4">
          <CoachAdmissionTab />
        </TabsContent>

        {/* ─── Timetable tab (Phase 2) ───────────────────────────────────── */}
        <TabsContent value="timetable" className="space-y-4">
          <CoachTimetableTab />
        </TabsContent>

        {/* ─── Branches tab (Phase 2) ────────────────────────────────────── */}
        <TabsContent value="branches" className="space-y-4">
          <CoachBranchTab />
        </TabsContent>

        {/* ─── AI Tools tab (Phase 3) ───────────────────────────────────────── */}
        <TabsContent value="ai-tools" className="space-y-4">
          <CoachAiTab me={me} />
        </TabsContent>

        {/* ─── Parent Portal tab (Phase 3) ──────────────────────────────────── */}
        <TabsContent value="parent-portal" className="space-y-4">
          <CoachParentPortalTab />
        </TabsContent>

        {/* ─── Videos tab (Phase 4) ─────────────────────────────────────────── */}
        <TabsContent value="videos" className="space-y-4">
          <CoachVideoTab />
        </TabsContent>

        {/* ─── White Label tab (Phase 4) ────────────────────────────────────── */}
        <TabsContent value="white-label" className="space-y-4">
          <CoachWhiteLabelTab />
        </TabsContent>

        {/* ─── ROI tab (Phase 4) ───────────────────────────────────────────── */}
        <TabsContent value="roi" className="space-y-4">
          <CoachRoiTab />
        </TabsContent>
      </Tabs>

      {/* Detail dialogs */}
      <FeeDetailDialog
        fee={selectedFee}
        onClose={() => setSelectedFee(null)}
        onSaved={loadAll}
      />
      <StudentDetailDialog
        student={selectedStudent}
        onClose={() => setSelectedStudent(null)}
        onEdit={(s) => { setSelectedStudent(null); setEditingStudent(s); setStudentDialogOpen(true) }}
      />
    </div>
  )
}

// ─── Student Add/Edit Dialog ────────────────────────────────────────────────
function StudentDialog({
  open, onOpenChange, editing, batches, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  batches: any[]
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const todayLocal = () => {
    const d = new Date()
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 10)
  }
  const [form, setForm] = useState({
    name: "", phone: "", email: "", parentName: "", parentPhone: "",
    address: "", courseName: "JEE Main", batchId: "_none",
    enrollmentDate: todayLocal(), status: "active",
    totalFees: 125000, feesPaid: 0, notes: "",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name || "",
        phone: editing.phone || "",
        email: editing.email || "",
        parentName: editing.parentName || "",
        parentPhone: editing.parentPhone || "",
        address: editing.address || "",
        courseName: editing.courseName || "JEE Main",
        batchId: editing.batchId || "_none",
        enrollmentDate: editing.enrollmentDate ? new Date(editing.enrollmentDate).toISOString().slice(0, 10) : todayLocal(),
        status: editing.status || "active",
        totalFees: editing.totalFees || 0,
        feesPaid: editing.feesPaid || 0,
        notes: editing.notes || "",
      })
    } else {
      setForm({ name: "", phone: "", email: "", parentName: "", parentPhone: "", address: "", courseName: "JEE Main", batchId: "_none", enrollmentDate: todayLocal(), status: "active", totalFees: 125000, feesPaid: 0, notes: "" })
    }
  }, [editing, open])

  const handleSave = async () => {
    if (!form.name || !form.phone) {
      toast.error("Student name & phone are required")
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        email: form.email || null,
        parentName: form.parentName || null,
        parentPhone: form.parentPhone || null,
        address: form.address || null,
        courseName: form.courseName || null,
        batchId: form.batchId === "_none" ? null : form.batchId,
        notes: form.notes || null,
        totalFees: Number(form.totalFees),
        feesPaid: Number(form.feesPaid),
      }
      if (editing) {
        await api.patch(`/api/v1/coaching/students/${editing.id}`, payload)
        toast.success("Student updated!")
      } else {
        await api.post("/api/v1/coaching/students", payload)
        toast.success("Student enrolled!")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  // Auto-pick batch when course changes (first matching batch)
  useEffect(() => {
    if (form.batchId === "_none" || !batches.find(b => b.id === form.batchId)) {
      const match = batches.find(b => b.course === form.courseName && b.status === "active")
      if (match) setForm(f => ({ ...f, batchId: match.id }))
    }
  }, [form.courseName, batches])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Users className="w-4 h-4" /> {editing ? "Edit Student" : "Add Student"}</DialogTitle>
          <DialogDescription>Student phone must be reachable. Parent info is used for fee reminders.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Student Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Aarav Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Student Phone *</Label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+91 98765 43210" />
          </div>
          <div className="space-y-1.5">
            <Label>Student Email</Label>
            <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="aarav.s@gmail.com" />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {STUDENT_STATUSES.map(st => <SelectItem key={st} value={st}>{STUDENT_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Course</Label>
            <Select value={form.courseName} onValueChange={(v) => setForm({ ...form, courseName: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {COURSES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Batch</Label>
            <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
              <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
              <SelectContent className="max-h-72">
                <SelectItem value="_none">Unassigned</SelectItem>
                {batches.map(b => (
                  <SelectItem key={b.id} value={b.id}>{b.name} · {b.course} · {b.timing}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Parent Name</Label>
            <Input value={form.parentName} onChange={(e) => setForm({ ...form, parentName: e.target.value })} placeholder="Rakesh Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Parent Phone</Label>
            <Input value={form.parentPhone} onChange={(e) => setForm({ ...form, parentPhone: e.target.value })} placeholder="+91 98220 11223" />
          </div>
          <div className="space-y-1.5">
            <Label>Enrollment Date</Label>
            <Input type="date" value={form.enrollmentDate} onChange={(e) => setForm({ ...form, enrollmentDate: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Total Fees (₹)</Label>
            <Input type="number" value={form.totalFees} onChange={(e) => setForm({ ...form, totalFees: parseFloat(e.target.value) || 0 })} placeholder="125000" />
          </div>
          <div className="space-y-1.5">
            <Label>Fees Paid (₹)</Label>
            <Input type="number" value={form.feesPaid} onChange={(e) => setForm({ ...form, feesPaid: parseFloat(e.target.value) || 0 })} placeholder="60000" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Address</Label>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="12, Karve Road, Pune" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Strong in Physics. Needs help with Organic Chemistry." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Enroll Student"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Batch Add/Edit Dialog ──────────────────────────────────────────────────
function BatchDialog({
  open, onOpenChange, editing, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const todayLocal = () => {
    const d = new Date()
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 10)
  }
  const [form, setForm] = useState({
    name: "", course: "JEE Main", startDate: todayLocal(), endDate: "",
    timing: "07:00-10:00", maxStudents: 30, teacherName: "", status: "active",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        name: editing.name || "",
        course: editing.course || "JEE Main",
        startDate: editing.startDate ? new Date(editing.startDate).toISOString().slice(0, 10) : todayLocal(),
        endDate: editing.endDate ? new Date(editing.endDate).toISOString().slice(0, 10) : "",
        timing: editing.timing || "07:00-10:00",
        maxStudents: editing.maxStudents || 30,
        teacherName: editing.teacherName || "",
        status: editing.status || "active",
      })
    } else {
      setForm({ name: "", course: "JEE Main", startDate: todayLocal(), endDate: "", timing: "07:00-10:00", maxStudents: 30, teacherName: "", status: "active" })
    }
  }, [editing, open])

  const handleSave = async () => {
    if (!form.name || !form.course || !form.timing) {
      toast.error("Name, course & timing are required")
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        maxStudents: Number(form.maxStudents),
        endDate: form.endDate || null,
        teacherName: form.teacherName || null,
      }
      if (editing) {
        await api.patch(`/api/v1/coaching/batches/${editing.id}`, payload)
        toast.success("Batch updated!")
      } else {
        await api.post("/api/v1/coaching/batches", payload)
        toast.success("Batch created!")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><BookOpen className="w-4 h-4" /> {editing ? "Edit Batch" : "Add Batch"}</DialogTitle>
          <DialogDescription>Batch name must be unique per course within your institute.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Batch Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="JEE Morning Batch A" />
          </div>
          <div className="space-y-1.5">
            <Label>Course *</Label>
            <Select value={form.course} onValueChange={(v) => setForm({ ...form, course: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {COURSES.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {BATCH_STATUSES.map(st => <SelectItem key={st} value={st}>{BATCH_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Timing *</Label>
            <Select value={form.timing} onValueChange={(v) => setForm({ ...form, timing: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {BATCH_TIMINGS.map(t => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Max Students</Label>
            <Input type="number" min="1" max="500" value={form.maxStudents} onChange={(e) => setForm({ ...form, maxStudents: parseInt(e.target.value) || 30 })} placeholder="30" />
          </div>
          <div className="space-y-1.5">
            <Label>Teacher Name</Label>
            <Input value={form.teacherName} onChange={(e) => setForm({ ...form, teacherName: e.target.value })} placeholder="Prof. Suresh Iyer" />
          </div>
          <div className="space-y-1.5">
            <Label>Start Date *</Label>
            <Input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>End Date</Label>
            <Input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Create Batch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Fee Add/Edit Dialog ────────────────────────────────────────────────────
function FeeDialog({
  open, onOpenChange, editing, students, onSaved, trigger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  editing: any | null
  students: any[]
  onSaved: () => void
  trigger: React.ReactNode
}) {
  const todayLocal = () => {
    const d = new Date()
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 10)
  }
  const inDays = (n: number) => {
    const d = new Date()
    d.setDate(d.getDate() + n)
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
    return d.toISOString().slice(0, 10)
  }
  const [form, setForm] = useState({
    studentId: "", amount: 30000, paymentDate: todayLocal(), paymentMode: "upi",
    installmentNumber: 1, status: "paid", dueDate: inDays(15), notes: "",
  })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (editing) {
      setForm({
        studentId: editing.studentId || "",
        amount: editing.amount || 30000,
        paymentDate: editing.paymentDate ? new Date(editing.paymentDate).toISOString().slice(0, 10) : todayLocal(),
        paymentMode: editing.paymentMode || "upi",
        installmentNumber: editing.installmentNumber || 1,
        status: editing.status || "paid",
        dueDate: editing.dueDate ? new Date(editing.dueDate).toISOString().slice(0, 10) : "",
        notes: editing.notes || "",
      })
    } else {
      setForm({ studentId: students[0]?.id || "", amount: 30000, paymentDate: todayLocal(), paymentMode: "upi", installmentNumber: 1, status: "paid", dueDate: inDays(15), notes: "" })
    }
  }, [editing, open, students])

  const selectedStudent = students.find(s => s.id === form.studentId)
  const balanceDue = selectedStudent ? Number(selectedStudent.totalFees) - Number(selectedStudent.feesPaid) : 0

  const handleSave = async () => {
    if (!form.studentId || !form.amount) {
      toast.error("Student & amount are required")
      return
    }
    setSaving(true)
    try {
      const payload = {
        studentId: form.studentId,
        amount: Number(form.amount),
        paymentDate: form.status === "paid" ? form.paymentDate : undefined,
        paymentMode: form.paymentMode,
        installmentNumber: Number(form.installmentNumber),
        status: form.status,
        dueDate: form.status !== "paid" && form.dueDate ? form.dueDate : null,
        notes: form.notes || null,
      }
      if (editing) {
        await api.patch(`/api/v1/coaching/fees/${editing.id}`, payload)
        toast.success("Fee record updated!")
      } else {
        await api.post("/api/v1/coaching/fees", payload)
        toast.success("Fee record added!")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Receipt className="w-4 h-4" /> {editing ? "Edit Fee Record" : "Add Fee Record"}</DialogTitle>
          <DialogDescription>Paid installments increment the student's "fees paid" balance automatically.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Student *</Label>
            <Select value={form.studentId} onValueChange={(v) => setForm({ ...form, studentId: v })}>
              <SelectTrigger><SelectValue placeholder="Select student" /></SelectTrigger>
              <SelectContent className="max-h-72">
                {students.length === 0 && <SelectItem value="_none" disabled>No students yet — add one first</SelectItem>}
                {students.map(st => (
                  <SelectItem key={st.id} value={st.id}>{st.name} · {st.courseName || "No course"} · ₹{Number(st.feesPaid).toLocaleString("en-IN")}/₹{Number(st.totalFees).toLocaleString("en-IN")} paid</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {selectedStudent && (
            <div className="sm:col-span-2 p-2 rounded-lg bg-secondary/50 border text-xs flex items-center justify-between">
              <span className="text-muted-foreground">{selectedStudent.name} · {selectedStudent.courseName}</span>
              <span className={cn("font-medium", balanceDue > 0 ? "text-amber-600" : "text-green-600")}>
                Balance due: ₹{balanceDue.toLocaleString("en-IN")}
              </span>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Amount (₹) *</Label>
            <Input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: parseFloat(e.target.value) || 0 })} placeholder="30000" />
          </div>
          <div className="space-y-1.5">
            <Label>Installment #</Label>
            <Input type="number" min="1" value={form.installmentNumber} onChange={(e) => setForm({ ...form, installmentNumber: parseInt(e.target.value) || 1 })} placeholder="1" />
          </div>
          <div className="space-y-1.5">
            <Label>Status</Label>
            <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {FEE_STATUSES.map(st => <SelectItem key={st} value={st}>{FEE_STATUS_LABELS[st]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Payment Mode</Label>
            <Select value={form.paymentMode} onValueChange={(v) => setForm({ ...form, paymentMode: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAYMENT_MODES.map(p => <SelectItem key={p} value={p}>{PAYMENT_MODE_LABELS[p]}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          {form.status === "paid" ? (
            <div className="space-y-1.5">
              <Label>Payment Date</Label>
              <Input type="date" value={form.paymentDate} onChange={(e) => setForm({ ...form, paymentDate: e.target.value })} />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label>Due Date</Label>
              <Input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
            </div>
          )}
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="3rd installment due · GPay to office number" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : editing ? "Save Changes" : "Add Fee Record"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Fee Detail Dialog (with status quick-actions) ──────────────────────────
function FeeDetailDialog({
  fee, onClose, onSaved,
}: {
  fee: any | null
  onClose: () => void
  onSaved: () => void
}) {
  const [status, setStatus] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (fee) setStatus(fee.status)
  }, [fee])

  if (!fee) return null

  const handleUpdateStatus = async (newStatus: string) => {
    setSaving(true)
    try {
      const payload: any = { status: newStatus }
      // When marking paid, stamp paymentDate as today (server will fill if not provided)
      if (newStatus === "paid" && fee.status !== "paid") {
        // Let server auto-stamp paymentDate if not provided
      }
      if (newStatus !== "paid" && fee.dueDate) {
        payload.dueDate = new Date(fee.dueDate).toISOString().slice(0, 10)
      }
      await api.patch(`/api/v1/coaching/fees/${fee.id}`, payload)
      toast.success(`Marked as ${FEE_STATUS_LABELS[newStatus]}`)
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async () => {
    if (!confirm("Delete this fee record?")) return
    setSaving(true)
    try {
      await api.delete(`/api/v1/coaching/fees/${fee.id}`)
      toast.success("Fee record deleted")
      onSaved()
      onClose()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  const StatusIcon = FEE_STATUS_ICONS[fee.status] || Clock
  const ModeIcon = PAYMENT_MODE_ICONS[fee.paymentMode] || Banknote
  const st = fee.student

  return (
    <Dialog open={!!fee} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Receipt className="w-5 h-5" /> Fee Record Details</DialogTitle>
          <DialogDescription>
            {st?.name} · Installment #{fee.installmentNumber}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {/* Status banner */}
          <div className={cn("p-3 rounded-lg flex items-center justify-between", FEE_STATUS_COLORS[fee.status])}>
            <div className="flex items-center gap-2">
              <StatusIcon className="w-5 h-5" />
              <span className="font-medium">{FEE_STATUS_LABELS[fee.status]}</span>
            </div>
            <Badge className={cn("text-[10px]", "bg-white/40")}>
              <ModeIcon className="w-3 h-3 mr-0.5" />
              {PAYMENT_MODE_LABELS[fee.paymentMode] || fee.paymentMode}
            </Badge>
          </div>

          {/* Amount + student */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><IndianRupee className="w-3 h-3" /> Amount</div>
              <div className="text-2xl font-bold">₹{Number(fee.amount).toLocaleString("en-IN")}</div>
              <div className="text-xs text-muted-foreground mt-0.5">Installment #{fee.installmentNumber}</div>
            </div>
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><User className="w-3 h-3" /> Student</div>
              <div className="text-sm font-medium">{st?.name || "—"}</div>
              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2">
                {st?.courseName && <Badge variant="outline" className="text-[10px]">{st.courseName}</Badge>}
                {st?.batch?.name && <span className="text-[10px]">{st.batch.name}</span>}
              </div>
            </div>
          </div>

          {/* Dates */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><CheckCircle2 className="w-3 h-3" /> Payment Date</div>
              <div className="text-sm font-medium">{fee.paymentDate ? new Date(fee.paymentDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"}</div>
            </div>
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Calendar className="w-3 h-3" /> Due Date</div>
              <div className="text-sm font-medium">{fee.dueDate ? new Date(fee.dueDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"}</div>
            </div>
          </div>

          {/* Student contact */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Phone className="w-3 h-3" /> Student Phone</div>
              <div className="text-sm font-medium">{st?.phone || "—"}</div>
            </div>
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><User className="w-3 h-3" /> Parent</div>
              <div className="text-sm font-medium">{st?.parentName || "—"}</div>
              {st?.parentPhone && <div className="text-xs text-muted-foreground mt-0.5">{st.parentPhone}</div>}
            </div>
          </div>

          {fee.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{fee.notes}</div>
            </div>
          )}

          {/* Quick status actions */}
          <div className="space-y-2">
            <Label>Quick Status Actions</Label>
            <div className="grid grid-cols-3 gap-2">
              {FEE_STATUSES.map(st2 => {
                const Icon = FEE_STATUS_ICONS[st2]
                return (
                  <Button
                    key={st2}
                    size="sm"
                    variant={status === st2 ? "default" : "outline"}
                    onClick={() => handleUpdateStatus(st2)}
                    disabled={saving || status === st2}
                    className={cn(status === st2 && "bg-brand hover:bg-brand/90 text-brand-foreground")}
                  >
                    <Icon className="w-3 h-3 mr-1" /> {FEE_STATUS_LABELS[st2]}
                  </Button>
                )
              })}
            </div>
          </div>

          <div className="flex justify-between pt-2 border-t">
            <Button variant="outline" size="sm" className="text-red-600 hover:text-red-700" onClick={handleDelete} disabled={saving}>
              <Trash2 className="w-3 h-3 mr-1" /> Delete
            </Button>
            <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Student Detail Dialog ───────────────────────────────────────────────────
function StudentDetailDialog({
  student, onClose, onEdit,
}: {
  student: any | null
  onClose: () => void
  onEdit: (s: any) => void
}) {
  if (!student) return null

  const feePct = student.totalFees > 0 ? Math.min(100, Math.round((student.feesPaid / student.totalFees) * 100)) : 0
  const balance = Number(student.totalFees) - Number(student.feesPaid)

  return (
    <Dialog open={!!student} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><GraduationCap className="w-5 h-5" /> {student.name}</DialogTitle>
          <DialogDescription>
            {student.courseName} · enrolled {new Date(student.enrollmentDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {/* Fee summary banner */}
          <div className={cn("p-3 rounded-lg flex items-center justify-between", STUDENT_STATUS_COLORS[student.status])}>
            <div className="flex items-center gap-2">
              <GraduationCap className="w-5 h-5" />
              <span className="font-medium">{STUDENT_STATUS_LABELS[student.status]}</span>
            </div>
            {student.batch && <Badge className={cn(COURSE_COLORS[student.batch.course] || "bg-white/30", "text-[10px]")}>{student.batch.name}</Badge>}
          </div>

          {/* Contact */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Phone className="w-3 h-3" /> Student Phone</div>
              <div className="text-sm font-medium">{student.phone}</div>
            </div>
            {student.email && (
              <div className="p-3 rounded-lg bg-secondary/50">
                <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><Mail className="w-3 h-3" /> Email</div>
                <div className="text-sm font-medium break-all">{student.email}</div>
              </div>
            )}
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><User className="w-3 h-3" /> Parent</div>
              <div className="text-sm font-medium">{student.parentName || "—"}</div>
              {student.parentPhone && <div className="text-xs text-muted-foreground mt-0.5">{student.parentPhone}</div>}
            </div>
            {student.batch && (
              <div className="p-3 rounded-lg bg-secondary/50">
                <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><BookOpen className="w-3 h-3" /> Batch</div>
                <div className="text-sm font-medium">{student.batch.name}</div>
                <div className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1"><Clock className="w-3 h-3" />{student.batch.timing}{student.batch.teacherName ? ` · ${student.batch.teacherName}` : ""}</div>
              </div>
            )}
          </div>

          {student.address && (
            <div className="p-3 rounded-lg bg-secondary/50">
              <div className="text-[10px] text-muted-foreground flex items-center gap-1 mb-1"><MapPin className="w-3 h-3" /> Address</div>
              <div className="text-sm">{student.address}</div>
            </div>
          )}

          {/* Fee progress */}
          <div className="p-3 rounded-lg bg-secondary/50">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-2">
              <span className="flex items-center gap-1"><IndianRupee className="w-3 h-3" /> Fees</span>
              <span>{feePct}% collected</span>
            </div>
            <div className="h-2 bg-muted rounded-full overflow-hidden mb-2">
              <div className={cn("h-full", feePct === 100 ? "bg-green-500" : feePct >= 50 ? "bg-amber-500" : "bg-red-500")} style={{ width: `${feePct}%` }} />
            </div>
            <div className="flex items-center justify-between text-sm">
              <span><span className="text-muted-foreground">Paid:</span> <span className="font-bold text-green-700">₹{Number(student.feesPaid).toLocaleString("en-IN")}</span></span>
              <span><span className="text-muted-foreground">Total:</span> ₹{Number(student.totalFees).toLocaleString("en-IN")}</span>
              <span><span className="text-muted-foreground">Balance:</span> <span className="font-bold text-red-700">₹{balance.toLocaleString("en-IN")}</span></span>
            </div>
          </div>

          {student.notes && (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              <div className="text-xs font-medium text-amber-900 mb-1">Notes</div>
              <div className="text-sm text-amber-800">{student.notes}</div>
            </div>
          )}

          <div className="flex justify-between pt-2 border-t">
            <Button variant="outline" size="sm" onClick={onClose}>Close</Button>
            <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => onEdit(student)}>
              <Pencil className="w-3 h-3 mr-1" /> Edit Student
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── EmptyState helper ──────────────────────────────────────────────────────
function EmptyState({ icon: Icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <div className="text-center py-12">
      <Icon className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
      <div className="font-medium text-sm mb-1">{title}</div>
      <div className="text-sm text-muted-foreground max-w-md mx-auto">{desc}</div>
    </div>
  )
}
