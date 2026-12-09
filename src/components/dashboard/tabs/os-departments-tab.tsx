"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Warehouse as WarehouseIcon, Factory, Briefcase, Users, FolderKanban,
  Plus, RefreshCw, Sparkles, CheckCircle2, ArrowRight, ShieldAlert, Wrench,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import { api, type MeResponse } from "@/lib/api-client"
import { useAppStore } from "@/lib/store"
import { formatINR } from "@/lib/plans"
import { toast } from "sonner"

export function OsDepartmentsTab({ me }: { me: MeResponse; onRefresh?: () => void }) {
  const { openCopilotWithPrompt } = useAppStore()
  const [activeDept, setActiveDept] = useState("warehouses")
  const [loading, setLoading] = useState(false)

  // Warehouses & Supply Chain
  const [whData, setWhData] = useState<{ warehouses: any[]; stocks: any[]; transfers: any[]; totalValuation: number }>({
    warehouses: [],
    stocks: [],
    transfers: [],
    totalValuation: 0,
  })
  const [newWhName, setNewWhName] = useState("")
  const [newWhCity, setNewWhCity] = useState("")
  const [stockWhId, setStockWhId] = useState("")
  const [stockItemName, setStockItemName] = useState("")
  const [stockQty, setStockQty] = useState("10")
  const [stockCost, setStockCost] = useState("100")

  // Manufacturing
  const [mfgData, setMfgData] = useState<{
    boms: any[]
    workOrders: any[]
    machines: any[]
    maintenanceLogs: any[]
    qualityChecks: any[]
  }>({ boms: [], workOrders: [], machines: [], maintenanceLogs: [], qualityChecks: [] })
  const [newMachineName, setNewMachineName] = useState("")
  const [newMachineLoc, setNewMachineLoc] = useState("")

  // Sales CRM
  const [crmData, setCrmData] = useState<{ deals: any[]; quotes: any[]; pipelineValue: number; weightedForecast: number }>({
    deals: [],
    quotes: [],
    pipelineValue: 0,
    weightedForecast: 0,
  })
  const [newDealTitle, setNewDealTitle] = useState("")
  const [newDealCustomer, setNewDealCustomer] = useState("")
  const [newDealValue, setNewDealValue] = useState("25000")

  // HR & Workforce
  const [hrData, setHrData] = useState<{
    employees: any[]
    attendancesToday: any[]
    leaveRequests: any[]
    appraisals: any[]
    monthlyPayrollInr: number
  }>({ employees: [], attendancesToday: [], leaveRequests: [], appraisals: [], monthlyPayrollInr: 0 })
  const [newEmpName, setNewEmpName] = useState("")
  const [newEmpDept, setNewEmpDept] = useState("operations")
  const [newEmpSalary, setNewEmpSalary] = useState("20000")

  // Projects & SLA
  const [projData, setProjData] = useState<{
    projects: any[]
    tasks: any[]
    slaPolicies: any[]
    openTicketsCount: number
    breachedTickets: any[]
  }>({ projects: [], tasks: [], slaPolicies: [], openTicketsCount: 0, breachedTickets: [] })
  const [newProjTitle, setNewProjTitle] = useState("")
  const [newProjDept, setNewProjDept] = useState("operations")

  const loadDepartment = useCallback(async (dept: string) => {
    setLoading(true)
    try {
      if (dept === "warehouses") {
        const res = await api.get<typeof whData>("/api/v1/os/warehouses")
        setWhData(res)
        if (!stockWhId && res.warehouses?.[0]?.id) setStockWhId(res.warehouses[0].id)
      } else if (dept === "manufacturing") {
        const res = await api.get<typeof mfgData>("/api/v1/os/manufacturing")
        setMfgData(res)
      } else if (dept === "crm") {
        const res = await api.get<typeof crmData>("/api/v1/os/crm")
        setCrmData(res)
      } else if (dept === "hr") {
        const res = await api.get<typeof hrData>("/api/v1/os/hr")
        setHrData(res)
      } else if (dept === "projects") {
        const res = await api.get<typeof projData>("/api/v1/os/projects")
        setProjData(res)
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load department data")
    } finally {
      setLoading(false)
    }
  }, [stockWhId])

  useEffect(() => {
    loadDepartment(activeDept)
  }, [activeDept, loadDepartment])

  const createWarehouse = async () => {
    if (!newWhName.trim()) return
    try {
      await api.post("/api/v1/os/warehouses", { kind: "warehouse", name: newWhName.trim(), city: newWhCity.trim() || undefined })
      setNewWhName("")
      setNewWhCity("")
      toast.success("Warehouse added")
      loadDepartment("warehouses")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const addWarehouseStock = async () => {
    if (!stockWhId || !stockItemName.trim()) return
    try {
      await api.post("/api/v1/os/warehouses", {
        kind: "stock",
        warehouseId: stockWhId,
        itemName: stockItemName.trim(),
        quantity: Number(stockQty) || 0,
        unitCost: Number(stockCost) || 0,
      })
      setStockItemName("")
      toast.success("Stock recorded in warehouse")
      loadDepartment("warehouses")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const createMachine = async () => {
    if (!newMachineName.trim()) return
    try {
      await api.post("/api/v1/os/manufacturing", {
        kind: "machine",
        name: newMachineName.trim(),
        location: newMachineLoc.trim() || undefined,
      })
      setNewMachineName("")
      setNewMachineLoc("")
      toast.success("Machine registered")
      loadDepartment("manufacturing")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const createDeal = async () => {
    if (!newDealTitle.trim() || !newDealCustomer.trim()) return
    try {
      await api.post("/api/v1/os/crm", {
        kind: "deal",
        title: newDealTitle.trim(),
        customerName: newDealCustomer.trim(),
        valueInr: Number(newDealValue) || 0,
      })
      setNewDealTitle("")
      setNewDealCustomer("")
      toast.success("Deal added to pipeline")
      loadDepartment("crm")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const advanceDealStage = async (id: string, stage: string) => {
    try {
      await api.patch("/api/v1/os/crm", { kind: "deal", id, stage })
      toast.success(`Deal moved to ${stage}`)
      loadDepartment("crm")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const createEmployee = async () => {
    if (!newEmpName.trim()) return
    try {
      await api.post("/api/v1/os/hr", {
        kind: "employee",
        name: newEmpName.trim(),
        department: newEmpDept,
        monthlySalary: Number(newEmpSalary) || 0,
      })
      setNewEmpName("")
      toast.success("Employee added")
      loadDepartment("hr")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const markAttendance = async (employeeId: string, status: "present" | "absent" | "leave") => {
    try {
      await api.post("/api/v1/os/hr", { kind: "attendance", employeeId, status })
      toast.success(`Marked ${status}`)
      loadDepartment("hr")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const decideLeave = async (leaveId: string, status: "approved" | "rejected") => {
    try {
      await api.patch("/api/v1/os/hr", { leaveId, status })
      toast.success(`Leave ${status}`)
      loadDepartment("hr")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  const createProject = async () => {
    if (!newProjTitle.trim()) return
    try {
      await api.post("/api/v1/os/projects", {
        kind: "project",
        title: newProjTitle.trim(),
        department: newProjDept,
      })
      setNewProjTitle("")
      toast.success("Project created")
      loadDepartment("projects")
    } catch (err: any) {
      toast.error(err?.message || "Failed")
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="border-brand/40 text-brand font-semibold">
              Business OS Departments
            </Badge>
            <span className="text-xs text-muted-foreground">{me?.tenant?.name}</span>
          </div>
          <h2 className="text-xl font-bold mt-1">Cross-Department Operations</h2>
          <p className="text-xs text-muted-foreground">
            Warehouses & Transfers, Manufacturing & QC, Sales Pipeline, HR & Workforce, and Projects & SLA.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              openCopilotWithPrompt(
                `Analyze ${activeDept} operations and tell me what needs attention today.`,
                { workspace: "os_departments", vertical: me?.tenant?.businessType, module: activeDept }
              )
            }
          >
            <Sparkles className="w-3.5 h-3.5 mr-1.5 text-brand" /> Ask Copilot
          </Button>
          <Button variant="outline" size="sm" onClick={() => loadDepartment(activeDept)} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>
      </div>

      <Tabs value={activeDept} onValueChange={setActiveDept} className="space-y-4">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="warehouses" className="gap-1.5"><WarehouseIcon className="w-3.5 h-3.5" /> Inventory & Warehouses</TabsTrigger>
          <TabsTrigger value="manufacturing" className="gap-1.5"><Factory className="w-3.5 h-3.5" /> Manufacturing & QC</TabsTrigger>
          <TabsTrigger value="crm" className="gap-1.5"><Briefcase className="w-3.5 h-3.5" /> Sales Pipeline & Quotes</TabsTrigger>
          <TabsTrigger value="hr" className="gap-1.5"><Users className="w-3.5 h-3.5" /> HR & Workforce</TabsTrigger>
          <TabsTrigger value="projects" className="gap-1.5"><FolderKanban className="w-3.5 h-3.5" /> Projects & Support SLA</TabsTrigger>
        </TabsList>

        {/* 1. Warehouses */}
        <TabsContent value="warehouses" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card><CardHeader className="pb-2"><CardDescription>Active Warehouses</CardDescription><CardTitle>{whData.warehouses.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Tracked Stock Lines</CardDescription><CardTitle>{whData.stocks.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Stock Valuation</CardDescription><CardTitle>{formatINR(whData.totalValuation)}</CardTitle></CardHeader></Card>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Add Warehouse</CardTitle></CardHeader>
              <CardContent className="flex gap-2">
                <Input placeholder="Warehouse name (e.g. Main Godown)" value={newWhName} onChange={(e) => setNewWhName(e.target.value)} />
                <Input placeholder="City" value={newWhCity} onChange={(e) => setNewWhCity(e.target.value)} className="w-36" />
                <Button onClick={createWarehouse}><Plus className="w-4 h-4 mr-1" /> Add</Button>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Add Warehouse Stock</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Select value={stockWhId} onValueChange={setStockWhId}>
                  <SelectTrigger><SelectValue placeholder="Warehouse" /></SelectTrigger>
                  <SelectContent>
                    {whData.warehouses.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input placeholder="Item name" value={stockItemName} onChange={(e) => setStockItemName(e.target.value)} />
                <Input placeholder="Qty" type="number" value={stockQty} onChange={(e) => setStockQty(e.target.value)} />
                <Button onClick={addWarehouseStock}>Save</Button>
              </CardContent>
            </Card>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">Warehouse Stock & Transfers</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {whData.stocks.length === 0 ? (
                <p className="text-xs text-muted-foreground">No multi-warehouse stock lines yet. Create a warehouse and add stock above.</p>
              ) : (
                whData.stocks.map((s) => (
                  <div key={s.id} className="flex items-center justify-between p-2.5 border rounded-lg text-xs">
                    <div>
                      <span className="font-semibold">{s.itemName}</span>
                      <span className="text-muted-foreground ml-2">({s.warehouse?.name})</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <Badge variant={s.quantity <= s.reorderPoint ? "destructive" : "secondary"}>Qty: {s.quantity}</Badge>
                      <span>{formatINR(s.quantity * s.unitCost)}</span>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 2. Manufacturing */}
        <TabsContent value="manufacturing" className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card><CardHeader className="pb-2"><CardDescription>BOMs</CardDescription><CardTitle>{mfgData.boms.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Work Orders</CardDescription><CardTitle>{mfgData.workOrders.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Machines</CardDescription><CardTitle>{mfgData.machines.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>QC Inspections</CardDescription><CardTitle>{mfgData.qualityChecks.length}</CardTitle></CardHeader></Card>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">Register Machine / Equipment</CardTitle></CardHeader>
            <CardContent className="flex gap-2">
              <Input placeholder="Machine name (e.g. CNC Lathe #1)" value={newMachineName} onChange={(e) => setNewMachineName(e.target.value)} />
              <Input placeholder="Shop floor / Bay" value={newMachineLoc} onChange={(e) => setNewMachineLoc(e.target.value)} className="w-44" />
              <Button onClick={createMachine}><Plus className="w-4 h-4 mr-1" /> Register</Button>
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Machines & Maintenance</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {mfgData.machines.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No machines registered yet.</p>
                ) : (
                  mfgData.machines.map((m) => (
                    <div key={m.id} className="flex items-center justify-between p-2.5 border rounded-lg text-xs">
                      <div className="flex items-center gap-2">
                        <Wrench className="w-3.5 h-3.5 text-muted-foreground" />
                        <span className="font-semibold">{m.name}</span>
                        {m.location && <span className="text-muted-foreground">({m.location})</span>}
                      </div>
                      <Badge variant={m.status === "operational" ? "secondary" : "destructive"}>{m.status}</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Active Work Orders</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {mfgData.workOrders.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No work orders yet. Ask Copilot to create a work order from a BOM.</p>
                ) : (
                  mfgData.workOrders.map((wo) => (
                    <div key={wo.id} className="flex items-center justify-between p-2.5 border rounded-lg text-xs">
                      <div>
                        <span className="font-mono font-semibold">{wo.workOrderNumber}</span>
                        <span className="text-muted-foreground ml-2">Qty: {wo.plannedQty}</span>
                      </div>
                      <Badge variant="outline">{wo.status}</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 3. Sales CRM */}
        <TabsContent value="crm" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card><CardHeader className="pb-2"><CardDescription>Open Pipeline Value</CardDescription><CardTitle>{formatINR(crmData.pipelineValue)}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Weighted Forecast</CardDescription><CardTitle>{formatINR(Math.round(crmData.weightedForecast))}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Active Quotes</CardDescription><CardTitle>{crmData.quotes.length}</CardTitle></CardHeader></Card>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">Add Pipeline Deal</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <Input placeholder="Deal title" value={newDealTitle} onChange={(e) => setNewDealTitle(e.target.value)} />
              <Input placeholder="Customer / Account" value={newDealCustomer} onChange={(e) => setNewDealCustomer(e.target.value)} />
              <Input placeholder="Value (INR)" type="number" value={newDealValue} onChange={(e) => setNewDealValue(e.target.value)} />
              <Button onClick={createDeal}><Plus className="w-4 h-4 mr-1" /> Add Deal</Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="text-sm">Deals Pipeline</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {crmData.deals.length === 0 ? (
                <p className="text-xs text-muted-foreground">No pipeline deals yet.</p>
              ) : (
                crmData.deals.map((d) => (
                  <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 border rounded-lg text-xs">
                    <div>
                      <span className="font-semibold">{d.title}</span>
                      <span className="text-muted-foreground ml-2">· {d.customerName}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{formatINR(d.valueInr)}</span>
                      <Select value={d.stage} onValueChange={(v) => advanceDealStage(d.id, v)}>
                        <SelectTrigger className="h-7 w-32 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {["lead", "qualified", "proposal", "negotiation", "won", "lost"].map((st) => (
                            <SelectItem key={st} value={st}>{st}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. HR & Workforce */}
        <TabsContent value="hr" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card><CardHeader className="pb-2"><CardDescription>Employees</CardDescription><CardTitle>{hrData.employees.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Pending Leaves</CardDescription><CardTitle>{hrData.leaveRequests.filter((l) => l.status === "pending").length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Monthly Payroll</CardDescription><CardTitle>{formatINR(hrData.monthlyPayrollInr)}</CardTitle></CardHeader></Card>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">Add Employee</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <Input placeholder="Full name" value={newEmpName} onChange={(e) => setNewEmpName(e.target.value)} />
              <Input placeholder="Department" value={newEmpDept} onChange={(e) => setNewEmpDept(e.target.value)} />
              <Input placeholder="Monthly Salary (INR)" type="number" value={newEmpSalary} onChange={(e) => setNewEmpSalary(e.target.value)} />
              <Button onClick={createEmployee}><Plus className="w-4 h-4 mr-1" /> Add Employee</Button>
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Staff & Today&apos;s Attendance</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {hrData.employees.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No employees added yet.</p>
                ) : (
                  hrData.employees.map((emp) => (
                    <div key={emp.id} className="flex items-center justify-between gap-2 p-2.5 border rounded-lg text-xs">
                      <div>
                        <span className="font-semibold">{emp.name}</span>
                        <span className="text-muted-foreground ml-2">{emp.department} · {formatINR(emp.monthlySalary)}/mo</span>
                      </div>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => markAttendance(emp.id, "present")}>Present</Button>
                        <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => markAttendance(emp.id, "absent")}>Absent</Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Leave Requests</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {hrData.leaveRequests.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No leave requests.</p>
                ) : (
                  hrData.leaveRequests.map((lv) => (
                    <div key={lv.id} className="flex items-center justify-between gap-2 p-2.5 border rounded-lg text-xs">
                      <div>
                        <span className="font-semibold">{lv.employee?.name}</span>
                        <span className="text-muted-foreground ml-2">{lv.leaveType} ({lv.fromDate} → {lv.toDate})</span>
                      </div>
                      {lv.status === "pending" ? (
                        <div className="flex gap-1">
                          <Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => decideLeave(lv.id, "approved")}>Approve</Button>
                          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => decideLeave(lv.id, "rejected")}>Reject</Button>
                        </div>
                      ) : (
                        <Badge variant="outline">{lv.status}</Badge>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 5. Projects & SLA */}
        <TabsContent value="projects" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card><CardHeader className="pb-2"><CardDescription>Active Projects</CardDescription><CardTitle>{projData.projects.length}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>Open Support Tickets</CardDescription><CardTitle>{projData.openTicketsCount}</CardTitle></CardHeader></Card>
            <Card><CardHeader className="pb-2"><CardDescription>SLA Breached Tickets</CardDescription><CardTitle className="text-red-600">{projData.breachedTickets.length}</CardTitle></CardHeader></Card>
          </div>
          <Card>
            <CardHeader><CardTitle className="text-sm">Create Organization Project</CardTitle></CardHeader>
            <CardContent className="flex gap-2">
              <Input placeholder="Project title" value={newProjTitle} onChange={(e) => setNewProjTitle(e.target.value)} />
              <Input placeholder="Department" value={newProjDept} onChange={(e) => setNewProjDept(e.target.value)} className="w-40" />
              <Button onClick={createProject}><Plus className="w-4 h-4 mr-1" /> Create</Button>
            </CardContent>
          </Card>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader><CardTitle className="text-sm">Projects & Milestones</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {projData.projects.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No internal projects yet.</p>
                ) : (
                  projData.projects.map((p) => (
                    <div key={p.id} className="p-2.5 border rounded-lg text-xs flex items-center justify-between">
                      <div>
                        <span className="font-semibold">{p.title}</span>
                        <span className="text-muted-foreground ml-2">({p.department}) · {p.milestones?.length || 0} milestones</span>
                      </div>
                      <Badge variant="secondary">{p.status}</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm flex items-center gap-1.5"><ShieldAlert className="w-4 h-4 text-red-500" /> SLA Watchlist</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {projData.breachedTickets.length === 0 ? (
                  <p className="text-xs text-muted-foreground flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> All open support tickets are within SLA.</p>
                ) : (
                  projData.breachedTickets.map((t) => (
                    <div key={t.id} className="p-2.5 border border-red-200 rounded-lg text-xs flex items-center justify-between">
                      <span>{t.ticketNumber}: {t.title}</span>
                      <Badge variant="destructive">{t.priority}</Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
