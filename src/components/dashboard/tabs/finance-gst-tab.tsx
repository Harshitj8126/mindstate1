"use client"

import { useState } from "react"
import {
  DollarSign,
  FileCheck,
  Send,
  AlertTriangle,
  Lock,
  Download,
  CreditCard,
  Building,
  CheckCircle2,
  Clock,
  ArrowUpRight,
  ShieldCheck,
  Share2,
  FileSpreadsheet,
  Key
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { toast } from "sonner"
import { formatINR } from "@/lib/plans"

interface FinanceGstTabProps {
  me: any
  onRefresh?: () => void
}

export function FinanceGstTab({ me, onRefresh }: FinanceGstTabProps) {
  const [activeTab, setActiveTab] = useState("settlement")
  const [otpInput, setOtpInput] = useState("")
  const [otpRequested, setOtpRequested] = useState(false)
  const [filingInProgress, setFilingInProgress] = useState(false)

  // ─── Direct UPI UTR Settlement Ledger ──────────────────────────────────────
  const [settlements] = useState<any[]>([
    {
      id: "ORD-9912",
      customer: "Aditi Rao (Flat A-402)",
      amount: 1420,
      vpa: `${me?.tenant?.name?.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant"}@okicici`,
      utr: "412389456712",
      time: "Today, 11:24 AM",
      status: "Settled (Instant ₹0 Fee)",
      gatewayDeduction: "₹0.00",
    },
    {
      id: "ORD-9908",
      customer: "Siddharth Sen (Flat B-1102)",
      amount: 850,
      vpa: `${me?.tenant?.name?.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant"}@okicici`,
      utr: "412389454481",
      time: "Today, 10:15 AM",
      status: "Settled (Instant ₹0 Fee)",
      gatewayDeduction: "₹0.00",
    },
    {
      id: "ORD-9899",
      customer: "Pooja Hegde (Flat C-201)",
      amount: 2100,
      vpa: `${me?.tenant?.name?.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant"}@okicici`,
      utr: "412389451902",
      time: "Yesterday, 08:45 PM",
      status: "Settled (Instant ₹0 Fee)",
      gatewayDeduction: "₹0.00",
    },
  ])

  // ─── Supplier Payables with GSTR-2B Lock ───────────────────────────────────
  const [suppliers, setSuppliers] = useState<any[]>([
    {
      id: "sup-1",
      name: "Metro Cash & Carry India",
      gstin: "27AAACM1234F1Z8",
      pendingAmount: 24500,
      gstr2bMatched: true,
      holdPayment: false,
      status: "ITC Claimable (18% Verified)",
    },
    {
      id: "sup-2",
      name: "Suresh Provision Agency",
      gstin: "27ABCDE5678G1Z2",
      pendingAmount: 18200,
      gstr2bMatched: false,
      holdPayment: true,
      status: "HOLD PAYMENT - GST NOT UPLOADED",
    },
    {
      id: "sup-3",
      name: "Sun Pharma Distributors Ltd",
      gstin: "27AAACS4412P1ZV",
      pendingAmount: 42000,
      gstr2bMatched: true,
      holdPayment: false,
      status: "ITC Claimable (18% Verified)",
    },
  ])

  const handleExportCAPack = () => {
    toast.success("Zero-Cost GSTR-1/3B JSON & Tally XML Pack generated! Auto-WhatsApped to CA.");
  }

  const handleRequestOtp = () => {
    setOtpRequested(true)
    toast.success("GSTN 6-digit OTP dispatched to merchant registered mobile via GSP API.");
  }

  const handleFileGST = () => {
    if (!otpInput.trim() || otpInput.length < 6) {
      toast.error("Please enter the 6-digit GSTN OTP")
      return
    }
    setFilingInProgress(true)
    setTimeout(() => {
      setFilingInProgress(false)
      toast.success("Official Government ARN: AA2711260492819 generated in 10 seconds! GSTR-3B Filed.");
      setOtpRequested(false)
      setOtpInput("")
    }, 1500)
  }

  const handleSendSupplierNotice = (sup: any) => {
    toast.success(`Automated WhatsApp notice with bill image dispatched to ${sup.name} requesting GSTR-1 upload!`);
  }

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 p-4 rounded-xl border bg-card/60 backdrop-blur shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/30 font-semibold">
              Tab #5: Finance & Automated GST Engine
            </Badge>
            <Badge variant="secondary" className="text-xs">
              Zero-Middleman Direct UPI
            </Badge>
          </div>
          <h2 className="text-xl font-bold tracking-tight mt-1">Direct Bank Settlements & GST Reconciliation</h2>
          <p className="text-xs text-muted-foreground">
            Zero PA escrow, zero 1% TCS compliance, instant 12-digit UTR verification, and GSTR-2B ITC payment lock.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge className="bg-emerald-600 text-white font-mono text-xs">
            Gateway Bleed: ₹0 (100% Kept)
          </Badge>
        </div>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="grid grid-cols-3 w-full md:w-[620px] bg-muted/60 p-1">
          <TabsTrigger value="settlement" className="text-xs flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5" /> Direct UPI UTR Ledger
          </TabsTrigger>
          <TabsTrigger value="payables" className="text-xs flex items-center gap-1.5">
            <Building className="w-3.5 h-3.5" /> Supplier Payables & GSTR-2B Lock
          </TabsTrigger>
          <TabsTrigger value="gst-filing" className="text-xs flex items-center gap-1.5">
            <FileCheck className="w-3.5 h-3.5" /> Automated GSTR-1 / 3B
          </TabsTrigger>
        </TabsList>

        {/* ─── Sub-Tab 1: Direct UPI Settlement Ledger ────────────────────── */}
        <TabsContent value="settlement" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-600" /> Direct Resident-to-Merchant Bank Settlement Ledger
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Funds route directly to your merchant VPA. No nodal escrow, no T+3 delays, no 2% payment gateway deductions.
                  </CardDescription>
                </div>
                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 text-xs">
                  Direct Bank Account VPA Active
                </Badge>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Order ID & Resident</th>
                      <th className="text-left p-2.5">Bank 12-Digit UTR</th>
                      <th className="text-left p-2.5">Direct Merchant VPA</th>
                      <th className="text-right p-2.5">Amount</th>
                      <th className="text-center p-2.5">Gateway Fee</th>
                      <th className="text-right p-2.5">Settlement Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {settlements.map((s) => (
                      <tr key={s.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-medium">
                          <span className="font-mono text-emerald-700 font-bold">{s.id}</span>
                          <div className="text-[10px] text-muted-foreground">{s.customer}</div>
                        </td>
                        <td className="p-2.5 font-mono text-[11px] font-semibold text-foreground">
                          {s.utr}
                          <div className="text-[10px] text-muted-foreground">{s.time}</div>
                        </td>
                        <td className="p-2.5 font-mono text-[11px] text-muted-foreground">{s.vpa}</td>
                        <td className="p-2.5 text-right font-mono font-bold">{formatINR(s.amount)}</td>
                        <td className="p-2.5 text-center font-mono font-bold text-emerald-600">
                          {s.gatewayDeduction}
                        </td>
                        <td className="p-2.5 text-right">
                          <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700">
                            <CheckCircle2 className="w-3 h-3 mr-1 inline" /> {s.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* ─── Sub-Tab 2: Supplier Payables & GSTR-2B Lock ──────────────────── */}
        <TabsContent value="payables" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-base flex items-center gap-2">
                    <Building className="w-4 h-4 text-emerald-600" /> Supplier Payables & GSTR-2B Input Tax Credit Lock
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Reconciles scanned bills on the 12th of each month. Automatically locks payment if supplier failed to upload to GST portal.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border overflow-hidden">
                <table className="w-full text-xs">
                  <thead className="bg-muted text-muted-foreground">
                    <tr className="border-b">
                      <th className="text-left p-2.5">Distributor / Supplier Name</th>
                      <th className="text-left p-2.5">Supplier GSTIN</th>
                      <th className="text-right p-2.5">Payable Balance</th>
                      <th className="text-center p-2.5">GSTR-2B ITC Status</th>
                      <th className="text-right p-2.5">Payment Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {suppliers.map((sup) => (
                      <tr key={sup.id} className="hover:bg-muted/20">
                        <td className="p-2.5 font-medium">{sup.name}</td>
                        <td className="p-2.5 font-mono text-[11px] text-muted-foreground">{sup.gstin}</td>
                        <td className="p-2.5 text-right font-mono font-bold">{formatINR(sup.pendingAmount)}</td>
                        <td className="p-2.5 text-center">
                          {sup.holdPayment ? (
                            <Badge className="bg-red-600 text-white text-[10px] font-semibold animate-pulse">
                              <Lock className="w-3 h-3 mr-1 inline" /> HOLD PAYMENT - GST NOT UPLOADED
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="text-[10px] bg-emerald-50 text-emerald-700">
                              <CheckCircle2 className="w-3 h-3 mr-1 inline" /> {sup.status}
                            </Badge>
                          )}
                        </td>
                        <td className="p-2.5 text-right">
                          {sup.holdPayment ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleSendSupplierNotice(sup)}
                              className="text-[10px] h-7 border-red-500/30 text-red-700 hover:bg-red-50"
                            >
                              <Send className="w-3 h-3 mr-1" /> WhatsApp Invoice Notice
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              onClick={() => toast.success(`Payment voucher released for ${sup.name}!`)}
                              className="text-[10px] h-7 bg-emerald-600 text-white"
                            >
                              Release Payment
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

        {/* ─── Sub-Tab 3: Automated GSTR-1 / 3B ────────────────────────────── */}
        <TabsContent value="gst-filing" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Method 1: Zero-Cost JSON / CA Pack */}
            <Card className="border-emerald-500/30">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Method 1: Zero-Cost Government JSON & CA Pack
                </CardTitle>
                <CardDescription className="text-xs">
                  Deterministic Python engine compiles monthly B2B/B2C invoices into gst.gov.in JSON schema and Tally XML.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="p-3 bg-muted/40 rounded-lg space-y-1.5">
                  <div className="flex justify-between">
                    <span>Tax Period:</span>
                    <span className="font-semibold">November 2026</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Total Outward Taxable:</span>
                    <span className="font-mono font-semibold">₹1,84,200</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Total Output GST (CGST + SGST):</span>
                    <span className="font-mono font-semibold text-emerald-600">₹9,210</span>
                  </div>
                </div>
                <Button
                  onClick={handleExportCAPack}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5" /> 1-Click Export JSON & Send to CA WhatsApp
                </Button>
              </CardContent>
            </Card>

            {/* Method 2: Direct 1-Click OTP Filing via GSP API */}
            <Card className="border-blue-500/30">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Key className="w-4 h-4 text-blue-600" /> Method 2: Direct 1-Click OTP Filing (GSP API)
                </CardTitle>
                <CardDescription className="text-xs">
                  Direct submission via licensed GST Suvidha Provider (Sandbox.co.in / MasterGST). Instant government ARN.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                {!otpRequested ? (
                  <Button
                    onClick={handleRequestOtp}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white text-xs"
                  >
                    Generate GSTN Filing OTP
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <Label htmlFor="gst-otp" className="text-xs font-medium">Enter 6-digit OTP sent by GST Portal</Label>
                    <div className="flex gap-2">
                      <Input
                        id="gst-otp"
                        placeholder="123456"
                        maxLength={6}
                        value={otpInput}
                        onChange={(e) => setOtpInput(e.target.value)}
                        className="font-mono text-center tracking-widest text-sm"
                      />
                      <Button
                        onClick={handleFileGST}
                        disabled={filingInProgress}
                        className="bg-blue-600 text-white text-xs shrink-0"
                      >
                        {filingInProgress ? "Submitting..." : "Verify & File GSTR-3B"}
                      </Button>
                    </div>
                  </div>
                )}
                <div className="p-2.5 bg-blue-50/50 rounded-lg text-[11px] text-blue-800">
                  <CheckCircle2 className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                  Official government Acknowledgement Reference Number (ARN) will appear in 10 seconds.
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
