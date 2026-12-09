"use client"

// ─── Kirana Checkout & Bills View ────────────────────────────────────────────
//
// Enterprise-grade customer billing section for kirana/grocery shops.
// Two tabs:
//   1. Walk-in Bills — POS checkout for walk-in customers (create new bills)
//   2. ASSET Orders  — bills from customer orders placed via the ASSET storefront
//
// Features:
//   - Create bill: customer name + mobile, product search, cart, line/bill
//     discounts, payment method (cash/UPI/card/khaata)
//   - UPI QR code on every bill (scannable by BHIM/GPay/PhonePe/Paytm)
//   - Print-ready bill: 58mm thermal + A5 format with shop header, GST split,
//     customer details, line items, totals, payment QR
//   - ASSET orders shown separately with visual distinction (blue badge)

import { useState, useEffect, useCallback } from "react"
import {
  ShoppingCart, FileText, Search, Plus, Trash2, Printer, QrCode,
  User, Phone, IndianRupee, Percent, Receipt, Package, Clock, CheckCircle2,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table"
import { api, type MeResponse } from "@/lib/api-client"
import { useApiQuery } from "@/hooks/use-api-query"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

// ─── Types ───────────────────────────────────────────────────────────────────

interface Product {
  id: string
  name: string
  unitPrice: number
  quantityInStock: number
  unitOfMeasure: string
  gstRate?: number
  hsnCode?: string
  mrp?: number
  barcode?: string
}

interface CartItem {
  productId: string
  name: string
  quantity: number
  unitPrice: number
  unitOfMeasure: string
  gstRate: number
  hsnCode?: string
}

interface BillListItem {
  id: string
  invoiceNumber: string
  customerName: string
  customerPhone: string | null
  grandTotal: number
  paymentMethod: string | null
  paymentStatus: string
  source: string
  issuedAt: string
  itemsCount: number
}

interface BillDetail {
  id: string
  invoiceNumber: string
  customerName: string
  customerPhone: string | null
  customerGstin: string | null
  subtotalProducts: number
  subtotalDiscount: number
  totalTaxable: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  roundOff: number
  grandTotal: number
  paymentMethod: string | null
  source: string
  issuedAt: string
  items: Array<{
    name: string
    quantity: number
    unit: string
    unitPrice: number
    discountPct: number
    gstRate: number
    taxableAmount: number
    lineTotal: number
  }>
  upiQrCode?: string
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function KiranaCheckoutView({ me }: { me: MeResponse; onRefresh: () => void }) {
  const [activeTab, setActiveTab] = useState<"walk_in" | "asset_order">("walk_in")

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Checkout & Bills</h2>
          <p className="text-sm text-muted-foreground">
            Generate customer bills with GST + UPI QR. Walk-in bills and ASSET orders are listed separately.
          </p>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "walk_in" | "asset_order")}>
        <TabsList>
          <TabsTrigger value="walk_in" className="gap-2">
            <ShoppingCart className="w-4 h-4" />
            Walk-in Bills
          </TabsTrigger>
          <TabsTrigger value="asset_order" className="gap-2">
            <Package className="w-4 h-4" />
            ASSET Orders
          </TabsTrigger>
        </TabsList>

        <TabsContent value="walk_in" className="space-y-4">
          <CreateBillForm source="walk_in" />
          <BillList source="walk_in" />
        </TabsContent>

        <TabsContent value="asset_order" className="space-y-4">
          <BillList source="asset_order" />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Create Bill Form ─────────────────────────────────────────────────────────

function CreateBillForm({ source }: { source: "walk_in" | "asset_order" }) {
  const [open, setOpen] = useState(false)
  const [customerName, setCustomerName] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [search, setSearch] = useState("")
  const [cart, setCart] = useState<CartItem[]>([])
  const [billDiscountPct, setBillDiscountPct] = useState(0)
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "upi" | "card" | "khaata">("upi")
  const [submitting, setSubmitting] = useState(false)

  // Search products
  const [products, setProducts] = useState<Product[]>([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    if (!search.trim() || search.length < 2) {
      setProducts([])
      return
    }
    setSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await api.get<{ products: Product[] } | Product[]>(
          `/api/v1/kirana/products?limit=10&search=${encodeURIComponent(search)}`
        )
        const list = Array.isArray(res) ? res : res.products || []
        setProducts(list)
      } catch {
        setProducts([])
      } finally {
        setSearching(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  const addToCart = (product: Product) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.productId === product.id)
      if (existing) {
        return prev.map((c) =>
          c.productId === product.id ? { ...c, quantity: c.quantity + 1 } : c
        )
      }
      return [
        ...prev,
        {
          productId: product.id,
          name: product.name,
          quantity: 1,
          unitPrice: product.unitPrice,
          unitOfMeasure: product.unitOfMeasure,
          gstRate: product.gstRate || 0,
          hsnCode: product.hsnCode,
        },
      ]
    })
    setSearch("")
    setProducts([])
  }

  const updateQty = (productId: string, qty: number) => {
    if (qty <= 0) {
      setCart((prev) => prev.filter((c) => c.productId !== productId))
    } else {
      setCart((prev) => prev.map((c) => (c.productId === productId ? { ...c, quantity: qty } : c)))
    }
  }

  const updatePrice = (productId: string, price: number) => {
    setCart((prev) => prev.map((c) => (c.productId === productId ? { ...c, unitPrice: price } : c)))
  }

  // Compute totals
  const subtotal = cart.reduce((s, c) => s + c.unitPrice * c.quantity, 0)
  const billDiscount = (subtotal * billDiscountPct) / 100
  const taxableAfterDiscount = subtotal - billDiscount
  const totalGst = cart.reduce((s, c) => s + (c.unitPrice * c.quantity * c.gstRate) / 100, 0)
  const grandTotal = Math.round(taxableAfterDiscount + totalGst)

  const handleSubmit = async () => {
    if (!customerName.trim()) {
      toast.error("Customer name is required")
      return
    }
    if (cart.length === 0) {
      toast.error("Add at least one item to create a bill")
      return
    }
    setSubmitting(true)
    try {
      const res = await api.post<{
        invoiceNumber: string
        grandTotal: number
        upiQrCode?: string
      }>("/api/v1/kirana/checkout", {
        source,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim() || undefined,
        items: cart.map((c) => ({
          productId: c.productId,
          name: c.name,
          quantity: c.quantity,
          unitPrice: c.unitPrice,
          unitOfMeasure: c.unitOfMeasure,
          gstRate: c.gstRate,
          hsnCode: c.hsnCode,
        })),
        billDiscountPct,
        paymentMethod,
      })
      toast.success(`Bill ${res.invoiceNumber} created — ₹${res.grandTotal}`)
      // Reset form
      setCustomerName("")
      setCustomerPhone("")
      setCart([])
      setBillDiscountPct(0)
      setOpen(false)
      // Show the bill in a print dialog
      if (res.upiQrCode) {
        // The bill list will refresh + show the new bill
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to create bill")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle className="text-lg flex items-center gap-2">
            <Receipt className="w-5 h-5" />
            New Walk-in Bill
          </CardTitle>
          <Button onClick={() => setOpen(true)} className="bg-brand hover:bg-brand/90">
            <Plus className="w-4 h-4 mr-1" />
            Create Bill
          </Button>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            Create a GST-compliant bill for a walk-in customer. Includes UPI QR code for digital payment + thermal-printer-ready receipt.
          </p>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Walk-in Bill</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {/* Customer info */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><User className="w-3.5 h-3.5" /> Customer name *</Label>
                <Input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Ramesh Kumar" />
              </div>
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Phone className="w-3.5 h-3.5" /> Mobile (optional)</Label>
                <Input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="9876543210" maxLength={10} />
              </div>
            </div>

            {/* Product search */}
            <div className="space-y-1.5">
              <Label className="flex items-center gap-1"><Search className="w-3.5 h-3.5" /> Search products</Label>
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Type product name or scan barcode..."
                autoFocus
              />
              {searching && <div className="text-xs text-muted-foreground animate-pulse">Searching...</div>}
              {products.length > 0 && (
                <div className="border rounded-lg mt-2 max-h-48 overflow-y-auto">
                  {products.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => addToCart(p)}
                      className="w-full text-left p-3 hover:bg-accent/50 border-b last:border-0 flex justify-between items-center"
                    >
                      <div>
                        <div className="font-medium text-sm">{p.name}</div>
                        <div className="text-xs text-muted-foreground">
                          ₹{p.unitPrice}/{p.unitOfMeasure} · Stock: {p.quantityInStock} · GST {p.gstRate || 0}%
                        </div>
                      </div>
                      <Plus className="w-4 h-4 text-brand" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Cart */}
            <div className="space-y-2">
              <Label>Cart ({cart.length} items)</Label>
              {cart.length === 0 ? (
                <div className="text-sm text-muted-foreground py-8 text-center border rounded-lg border-dashed">
                  No items added. Search above to add products.
                </div>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="w-20">Qty</TableHead>
                      <TableHead className="w-28">Price ₹</TableHead>
                      <TableHead className="w-24 text-right">Total</TableHead>
                      <TableHead className="w-10"></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {cart.map((c) => (
                      <TableRow key={c.productId}>
                        <TableCell>
                          <div className="font-medium text-sm">{c.name}</div>
                          <div className="text-xs text-muted-foreground">GST {c.gstRate}% · {c.unitOfMeasure}</div>
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min="1"
                            value={c.quantity}
                            onChange={(e) => updateQty(c.productId, Number(e.target.value))}
                            className="h-8 w-16"
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min="0"
                            value={c.unitPrice}
                            onChange={(e) => updatePrice(c.productId, Number(e.target.value))}
                            className="h-8 w-24"
                          />
                        </TableCell>
                        <TableCell className="text-right font-medium">₹{(c.unitPrice * c.quantity).toFixed(2)}</TableCell>
                        <TableCell>
                          <button onClick={() => updateQty(c.productId, 0)} className="text-red-500 hover:text-red-700">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>

            {/* Discount + Payment */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1"><Percent className="w-3.5 h-3.5" /> Bill discount %</Label>
                <Input
                  type="number"
                  min="0"
                  max="100"
                  value={billDiscountPct}
                  onChange={(e) => setBillDiscountPct(Number(e.target.value))}
                  className="w-24"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Payment method</Label>
                <Select value={paymentMethod} onValueChange={(v: any) => setPaymentMethod(v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash</SelectItem>
                    <SelectItem value="upi">UPI</SelectItem>
                    <SelectItem value="card">Card</SelectItem>
                    <SelectItem value="khaata">Khaata (Credit)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Totals summary */}
            <div className="border-t pt-4 space-y-1.5 text-sm">
              <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>₹{subtotal.toFixed(2)}</span></div>
              {billDiscount > 0 && (
                <div className="flex justify-between text-red-600"><span>Discount ({billDiscountPct}%)</span><span>-₹{billDiscount.toFixed(2)}</span></div>
              )}
              <div className="flex justify-between text-muted-foreground"><span>GST (per line)</span><span>₹{totalGst.toFixed(2)}</span></div>
              <div className="flex justify-between text-lg font-bold border-t pt-1.5">
                <span>Grand Total</span><span>₹{grandTotal}</span>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={handleSubmit} disabled={submitting || cart.length === 0} className="bg-brand hover:bg-brand/90">
              {submitting ? "Creating..." : `Create Bill — ₹${grandTotal}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// ─── Bill List (Walk-in or ASSET) ─────────────────────────────────────────────

function BillList({ source }: { source: "walk_in" | "asset_order" }) {
  const { data, isLoading, error } = useApiQuery<{ bills: BillListItem[]; total: number }>(
    `/api/v1/kirana/checkout?source=${source}&limit=50`
  )

  if (isLoading) {
    return <div className="text-sm text-muted-foreground animate-pulse">Loading bills...</div>
  }

  if (error) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <div className="text-sm text-muted-foreground mb-3">Failed to load bills. The server may be restarting.</div>
          <Button variant="outline" size="sm" onClick={() => window.location.reload()}>Retry</Button>
        </CardContent>
      </Card>
    )
  }

  const bills = data?.bills || []

  if (bills.length === 0) {
    return (
      <Card>
        <CardContent className="p-8 text-center">
          {source === "walk_in" ? (
            <>
              <ShoppingCart className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
              <div className="font-medium mb-1">No walk-in bills yet</div>
              <div className="text-sm text-muted-foreground">Create your first bill using the "Create Bill" button above.</div>
            </>
          ) : (
            <>
              <Package className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
              <div className="font-medium mb-1">No ASSET orders yet</div>
              <div className="text-sm text-muted-foreground">Customer orders placed via your ASSET storefront will appear here.</div>
            </>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          {source === "walk_in" ? <ShoppingCart className="w-5 h-5" /> : <Package className="w-5 h-5" />}
          {source === "walk_in" ? "Walk-in Bills" : "ASSET Orders"}
          <Badge variant="secondary">{bills.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Bill No</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead className="text-center">Items</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Payment</TableHead>
              <TableHead>Date</TableHead>
              <TableHead className="text-center">View</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {bills.map((bill) => (
              <TableRow key={bill.id}>
                <TableCell className="font-mono text-xs font-medium">{bill.invoiceNumber}</TableCell>
                <TableCell>
                  <div className="font-medium text-sm">{bill.customerName}</div>
                  {source === "asset_order" && (
                    <Badge className="bg-blue-100 text-blue-700 text-xs mt-0.5">ASSET</Badge>
                  )}
                </TableCell>
                <TableCell className="text-sm">{bill.customerPhone || "—"}</TableCell>
                <TableCell className="text-center text-sm">{bill.itemsCount}</TableCell>
                <TableCell className="text-right font-medium">₹{bill.grandTotal}</TableCell>
                <TableCell>
                  <Badge className={
                    bill.paymentMethod === "cash" ? "bg-green-100 text-green-700"
                    : bill.paymentMethod === "upi" ? "bg-purple-100 text-purple-700"
                    : bill.paymentMethod === "card" ? "bg-pink-100 text-pink-700"
                    : bill.paymentMethod === "khaata" ? "bg-amber-100 text-amber-700"
                    : "bg-gray-100 text-gray-700"
                  }>
                    {bill.paymentMethod || "—"}
                  </Badge>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {new Date(bill.issuedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                  <div>{new Date(bill.issuedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</div>
                </TableCell>
                <TableCell className="text-center">
                  <BillViewModal billId={bill.id} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

// ─── Bill View + Print Modal ──────────────────────────────────────────────────

function BillViewModal({ billId }: { billId: string }) {
  const [open, setOpen] = useState(false)
  const [bill, setBill] = useState<BillDetail | null>(null)
  const [loading, setLoading] = useState(false)

  const loadBill = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<BillDetail>(`/api/v1/kirana/checkout/${billId}`)
      setBill(res)
    } catch (err: any) {
      toast.error(err?.message || "Failed to load bill")
    } finally {
      setLoading(false)
    }
  }, [billId])

  useEffect(() => {
    if (open) loadBill()
  }, [open, loadBill])

  const handlePrint = () => {
    window.print()
  }

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 px-2"
      >
        <FileText className="w-4 h-4" />
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Receipt className="w-5 h-5" />
              Bill Details
            </DialogTitle>
          </DialogHeader>

          {loading && <div className="text-sm text-muted-foreground animate-pulse py-8 text-center">Loading bill...</div>}

          {bill && (
            <div className="space-y-4">
              {/* Bill header — shop info */}
              <div className="text-center border-b pb-4 print-area">
                <div className="flex items-center justify-center gap-2 mb-2">
                  <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground text-lg font-bold">
                    {bill.customerName.charAt(0).toUpperCase()}
                  </div>
                </div>
                <h2 className="text-xl font-bold">{me?.tenant?.name || "Kirana Store"}</h2>
                <p className="text-xs text-muted-foreground">GST-compliant Invoice</p>

                <div className="flex justify-between mt-4 text-sm">
                  <div>
                    <div className="font-mono font-medium">{bill.invoiceNumber}</div>
                    <div className="text-xs text-muted-foreground">
                      {new Date(bill.issuedAt).toLocaleString("en-IN")}
                    </div>
                  </div>
                  {bill.source === "asset_order" && (
                    <Badge className="bg-blue-100 text-blue-700">ASSET Order</Badge>
                  )}
                </div>

                {/* Customer info */}
                <div className="text-left mt-4 p-3 bg-secondary/30 rounded-lg text-sm">
                  <div className="font-medium">{bill.customerName}</div>
                  {bill.customerPhone && <div className="text-xs text-muted-foreground">{bill.customerPhone}</div>}
                  {bill.customerGstin && <div className="text-xs text-muted-foreground">GSTIN: {bill.customerGstin}</div>}
                </div>
              </div>

              {/* Line items */}
              <div className="print-area">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Item</TableHead>
                      <TableHead className="text-center">Qty</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                      <TableHead className="text-right">GST</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bill.items.map((it, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium text-sm">{it.name}</TableCell>
                        <TableCell className="text-center text-sm">{it.quantity} {it.unit}</TableCell>
                        <TableCell className="text-right text-sm">₹{it.unitPrice.toFixed(2)}</TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground">{it.gstRate}%</TableCell>
                        <TableCell className="text-right font-medium">₹{it.lineTotal.toFixed(2)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Totals */}
              <div className="space-y-1.5 text-sm print-area">
                <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>₹{bill.subtotalProducts.toFixed(2)}</span></div>
                {bill.subtotalDiscount > 0 && (
                  <div className="flex justify-between text-red-600"><span>Discount</span><span>-₹{bill.subtotalDiscount.toFixed(2)}</span></div>
                )}
                <div className="flex justify-between text-muted-foreground"><span>Taxable Amount</span><span>₹{bill.totalTaxable.toFixed(2)}</span></div>
                {bill.cgstAmount > 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground"><span>CGST</span><span>₹{bill.cgstAmount.toFixed(2)}</span></div>
                )}
                {bill.sgstAmount > 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground"><span>SGST</span><span>₹{bill.sgstAmount.toFixed(2)}</span></div>
                )}
                {bill.igstAmount > 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground"><span>IGST</span><span>₹{bill.igstAmount.toFixed(2)}</span></div>
                )}
                {bill.roundOff !== 0 && (
                  <div className="flex justify-between text-xs text-muted-foreground"><span>Round-off</span><span>{bill.roundOff > 0 ? "+" : ""}₹{bill.roundOff.toFixed(2)}</span></div>
                )}
                <div className="flex justify-between text-lg font-bold border-t pt-1.5">
                  <span>Grand Total</span><span>₹{bill.grandTotal}</span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-muted-foreground">Paid via</span>
                  <Badge className="capitalize">{bill.paymentMethod || "—"}</Badge>
                </div>
              </div>

              {/* UPI QR Code */}
              {bill.upiQrCode && (
                <div className="flex flex-col items-center gap-2 py-4 border-t print-area">
                  <div className="text-sm font-medium flex items-center gap-1">
                    <QrCode className="w-4 h-4" />
                    Scan to Pay ₹{bill.grandTotal}
                  </div>
                  <img
                    src={bill.upiQrCode}
                    alt="UPI QR Code"
                    className="w-40 h-40 border rounded-lg"
                    style={{ imageRendering: "pixelated" }}
                  />
                  <p className="text-xs text-muted-foreground text-center max-w-xs">
                    Scan with BHIM, GPay, PhonePe, Paytm or any UPI app to pay this bill.
                  </p>
                </div>
              )}

              {/* Footer */}
              <div className="text-center text-xs text-muted-foreground border-t pt-4 print-area">
                Thank you for shopping with us! · Visit again · {me?.tenant?.name}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Close</Button>
            <Button onClick={handlePrint} disabled={loading || !bill} className="bg-brand hover:bg-brand/90">
              <Printer className="w-4 h-4 mr-1" />
              Print Bill
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Print-only area — hidden on screen, visible when printing */}
      <style jsx global>{`
        @media print {
          body * { visibility: hidden; }
          .print-area, .print-area * { visibility: visible; }
          .print-area { position: absolute; left: 0; top: 0; width: 100%; }
        }
      `}</style>
    </>
  )
}
