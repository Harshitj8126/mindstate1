"use client"

/**
 * Real Estate CRM — EMI Calculator sub-tab (#11 of 13).
 *
 * India-aware EMI / cost calculator. Loads master data
 * (GET /api/v1/crm/emi/master-data) on mount and exposes a comprehensive
 * form. On "Calculate" (POST /api/v1/crm/emi/calculate), renders:
 *   • Breakdown table — base price, GST, stamp duty, registration, TDS,
 *     loan amount, down payment, EMI (before/after PMAY subsidy), total
 *     interest, total payable, net outflow.
 *   • Payment plan table — installment, description, amount, duePct,
 *     milestone, dueDate.
 *   • Warnings list — compliance / affordability flags (alert-styled).
 *   • Amortization preview — first 6 rows.
 */

import { useEffect, useState } from "react"
import { Calculator, AlertTriangle, IndianRupee, RefreshCw, TrendingUp, Percent } from "lucide-react"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Slider } from "@/components/ui/slider"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Table, TableHeader, TableRow, TableHead, TableBody, TableCell,
} from "@/components/ui/table"
import {
  formatINR, formatINRCompact, formatDate, SectionCard, KV, LoadingBlock,
} from "./real-estate-shared"

const TENURES = [60, 120, 180, 240, 300, 360]
const PLAN_TYPES = ["CLP", "DP", "Flexi", "TimeLinked", "Subvention"] as const

interface FormState {
  propertyPrice: number
  state: string
  gender: "male" | "female" | "joint"
  isAffordable: boolean
  isCommercial: boolean
  isReadyToMove: boolean
  loanPct: number
  tenureMonths: number
  interestRate: number
  planType: typeof PLAN_TYPES[number]
  pmayEligible: boolean
  pmayScheme: "MIG-I" | "MIG-II" | ""
  pmayIncome: number
}

const DEFAULT_FORM: FormState = {
  propertyPrice: 7500000,
  state: "Maharashtra",
  gender: "male",
  isAffordable: false,
  isCommercial: false,
  isReadyToMove: false,
  loanPct: 80,
  tenureMonths: 240,
  interestRate: 8.5,
  planType: "CLP",
  pmayEligible: false,
  pmayScheme: "",
  pmayIncome: 0,
}

interface Breakdown {
  basePrice: number
  gstRate: number
  gstAmount: number
  stampDuty: number
  stampDutyRate: number
  registrationFee: number
  registrationRate: number
  registrationCap?: number
  tdsAmount: number
  tdsRate: number
  tdsApplies: boolean
  loanAmount: number
  downPayment: number
  emi: number
  emiWithoutSubsidy: number
  pmaySubsidy: number
  pmaySubsidyPct: number
  emiAfterSubsidy: number
  totalInterest: number
  totalPayable: number
  netOutflow: number
  amortization: any[]
  paymentPlan: any[]
  warnings: string[]
}

export function RealEstateEmiTab() {
  const [stateList, setStateList] = useState<string[]>([])
  const [form, setForm] = useState<FormState>(DEFAULT_FORM)
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null)
  const [calculating, setCalculating] = useState(false)

  useEffect(() => {
    api.get<{ stateList: string[] }>("/api/v1/crm/emi/master-data")
      .then((r) => {
        const list = r.stateList || []
        setStateList(list)
        if (list.length > 0 && !list.includes(form.state)) {
          setForm((f) => ({ ...f, state: list[0] }))
        }
      })
      .catch((err: any) => toast.error(err.message || "Failed to load EMI master data"))
  }, [])

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }))
  }

  const calculate = async () => {
    if (!form.propertyPrice || form.propertyPrice <= 0) {
      toast.error("Enter a valid property price")
      return
    }
    if (!form.state) {
      toast.error("Select a state (needed for stamp duty)")
      return
    }
    setCalculating(true)
    try {
      const res = await api.post<{ breakdown: Breakdown }>("/api/v1/crm/emi/calculate", {
        ...form,
        pmayScheme: form.pmayScheme || undefined,
        pmayIncome: form.pmayIncome || undefined,
      })
      setBreakdown(res.breakdown)
      toast.success("EMI calculated")
    } catch (err: any) {
      toast.error(err.message || "Calculation failed")
    } finally {
      setCalculating(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid lg:grid-cols-3 gap-4">
        {/* Form */}
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Calculator className="w-4 h-4" />EMI Inputs</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label>Property Price (₹) *</Label>
              <Input type="number" value={form.propertyPrice} onChange={(e) => setField("propertyPrice", parseFloat(e.target.value) || 0)} placeholder="7500000" />
            </div>
            <div className="space-y-1.5">
              <Label>State *</Label>
              <Select value={form.state} onValueChange={(v) => setField("state", v)}>
                <SelectTrigger><SelectValue placeholder="Select state" /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {stateList.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Gender (affects stamp duty in some states)</Label>
              <Select value={form.gender} onValueChange={(v: any) => setField("gender", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="male">Male</SelectItem>
                  <SelectItem value="female">Female</SelectItem>
                  <SelectItem value="joint">Joint (Male + Female)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Loan % — <span className="text-brand font-medium">{form.loanPct}%</span></Label>
              <Slider
                value={[form.loanPct]}
                min={0}
                max={100}
                step={5}
                onValueChange={(v) => setField("loanPct", v[0])}
              />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>0%</span><span>100%</span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Tenure</Label>
                <Select value={String(form.tenureMonths)} onValueChange={(v) => setField("tenureMonths", parseInt(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TENURES.map((t) => <SelectItem key={t} value={String(t)}>{t / 12} yr ({t}m)</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Interest Rate %</Label>
                <Input type="number" step={0.05} value={form.interestRate} onChange={(e) => setField("interestRate", parseFloat(e.target.value) || 0)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Payment Plan</Label>
              <Select value={form.planType} onValueChange={(v: any) => setField("planType", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PLAN_TYPES.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-y-2 gap-x-3 pt-1">
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={form.isAffordable} onCheckedChange={(v) => setField("isAffordable", v === true)} />
                Affordable
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={form.isCommercial} onCheckedChange={(v) => setField("isCommercial", v === true)} />
                Commercial
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={form.isReadyToMove} onCheckedChange={(v) => setField("isReadyToMove", v === true)} />
                Ready to Move
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={form.pmayEligible} onCheckedChange={(v) => setField("pmayEligible", v === true)} />
                PMAY eligible
              </label>
            </div>

            {form.pmayEligible && (
              <div className="grid grid-cols-2 gap-3 pt-1 border-t pt-3">
                <div className="space-y-1.5">
                  <Label>PMAY Scheme</Label>
                  <Select value={form.pmayScheme} onValueChange={(v: any) => setField("pmayScheme", v)}>
                    <SelectTrigger><SelectValue placeholder="Auto" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">Auto (from income)</SelectItem>
                      <SelectItem value="MIG-I">MIG-I</SelectItem>
                      <SelectItem value="MIG-II">MIG-II</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Annual Income (₹)</Label>
                  <Input type="number" value={form.pmayIncome} onChange={(e) => setField("pmayIncome", parseFloat(e.target.value) || 0)} placeholder="1200000" />
                </div>
              </div>
            )}

            <Button
              className="w-full bg-brand hover:bg-brand/90 text-brand-foreground"
              onClick={calculate}
              disabled={calculating}
            >
              <Calculator className="w-4 h-4 mr-1.5" />
              {calculating ? "Calculating…" : "Calculate EMI"}
            </Button>
            <Button variant="outline" size="sm" className="w-full" onClick={() => { setForm(DEFAULT_FORM); setBreakdown(null) }}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" />Reset
            </Button>
          </CardContent>
        </Card>

        {/* Result */}
        <div className="lg:col-span-2 space-y-4">
          {!breakdown ? (
            <Card>
              <CardContent className="p-12">
                <div className="text-center text-sm text-muted-foreground">
                  <Calculator className="w-12 h-12 mx-auto text-muted-foreground/40 mb-3" />
                  Enter property details and click <span className="font-medium text-foreground">Calculate EMI</span> to see the full breakdown, payment plan, and amortization schedule.
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* Breakdown */}
              <SectionCard title="Cost breakdown" icon={IndianRupee}>
                <div className="grid sm:grid-cols-2 gap-x-6">
                  <KV label="Base Price" value={formatINR(breakdown.basePrice)} />
                  <KV label={`GST (${(breakdown.gstRate * 100).toFixed(0)}%)`} value={formatINR(breakdown.gstAmount)} />
                  <KV label={`Stamp Duty (${(breakdown.stampDutyRate * 100).toFixed(2)}%)`} value={formatINR(breakdown.stampDuty)} />
                  <KV label={`Registration (${(breakdown.registrationRate * 100).toFixed(2)}%)`} value={formatINR(breakdown.registrationFee)} />
                  <KV label={`TDS @1% (> ₹50L)`} value={breakdown.tdsApplies ? formatINR(breakdown.tdsAmount) : "Not applicable"} />
                  <KV label="Loan Amount" value={formatINR(breakdown.loanAmount)} />
                  <KV label="Down Payment" value={formatINR(breakdown.downPayment)} />
                  <KV label="EMI (before subsidy)" value={formatINR(breakdown.emiWithoutSubsidy)} mono />
                  <KV label="PMAY Subsidy" value={breakdown.pmaySubsidy ? formatINR(breakdown.pmaySubsidy) : "—"} />
                  <KV label="EMI (after subsidy)" value={formatINR(breakdown.emiAfterSubsidy || breakdown.emi)} mono />
                  <KV label="Total Interest" value={formatINR(breakdown.totalInterest)} />
                  <KV label="Total Payable (loan)" value={formatINR(breakdown.totalPayable)} />
                  <KV label="Net Outflow" value={<span className="font-semibold text-brand">{formatINR(breakdown.netOutflow)}</span>} />
                </div>
              </SectionCard>

              {/* Warnings */}
              {breakdown.warnings?.length > 0 && (
                <Alert>
                  <AlertTriangle className="w-4 h-4" />
                  <AlertTitle>Compliance & affordability flags</AlertTitle>
                  <AlertDescription>
                    <ul className="list-disc ml-5 mt-1 text-xs space-y-0.5">
                      {breakdown.warnings.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}

              {/* Payment plan */}
              {breakdown.paymentPlan?.length > 0 && (
                <SectionCard title={`Payment plan — ${form.planType}`} icon={Percent}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Description</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                        <TableHead className="text-right">Due %</TableHead>
                        <TableHead>Milestone</TableHead>
                        <TableHead>Due Date</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {breakdown.paymentPlan.map((p: any, i: number) => (
                        <TableRow key={i}>
                          <TableCell className="text-xs">{p.installment ?? i + 1}</TableCell>
                          <TableCell className="text-xs">{p.description}</TableCell>
                          <TableCell className="text-right text-xs font-mono">{formatINRCompact(p.amount)}</TableCell>
                          <TableCell className="text-right text-xs">{p.duePct ? `${p.duePct}%` : "—"}</TableCell>
                          <TableCell className="text-xs">{p.milestone || "—"}</TableCell>
                          <TableCell className="text-xs">{p.dueDate ? formatDate(p.dueDate) : "—"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </SectionCard>
              )}

              {/* Amortization preview */}
              {breakdown.amortization?.length > 0 && (
                <SectionCard title="Amortization preview (first 6 months)" icon={TrendingUp}>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Month</TableHead>
                        <TableHead className="text-right">EMI</TableHead>
                        <TableHead className="text-right">Interest</TableHead>
                        <TableHead className="text-right">Principal</TableHead>
                        <TableHead className="text-right">Balance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {breakdown.amortization.slice(0, 6).map((a: any) => (
                        <TableRow key={a.month}>
                          <TableCell className="text-xs">{a.month}</TableCell>
                          <TableCell className="text-right text-xs font-mono">{formatINR(a.emi)}</TableCell>
                          <TableCell className="text-right text-xs font-mono text-amber-700">{formatINR(a.interest)}</TableCell>
                          <TableCell className="text-right text-xs font-mono text-brand">{formatINR(a.principal)}</TableCell>
                          <TableCell className="text-right text-xs font-mono">{formatINRCompact(a.balance)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </SectionCard>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
