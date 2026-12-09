"use client"

import { useEffect, useState, useRef } from "react"
import { Database, Upload, RefreshCw, CheckCircle2, AlertCircle, Activity, Package, TrendingDown } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { api, type MeResponse } from "@/lib/api-client"
import { POS_TYPES } from "@/lib/plans"
import { useAppStore } from "@/lib/store"
import { toast } from "sonner"

interface PosStatus {
  connection: {
    id: string
    posType: string
    status: string
    syncIntervalMinutes: number
    lastSyncAt: string | null
    skuCount: number
    config: any
    syncLogs: Array<{ id: string; status: string; itemsSynced: number; message: string | null; startedAt: string; completedAt: string | null }>
  } | null
  outOfStock?: number
}

export function PosSyncTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [status, setStatus] = useState<PosStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [connecting, setConnecting] = useState(false)
  const [selectedPos, setSelectedPos] = useState("csv")
  const [syncing, setSyncing] = useState(false)
  const [inventory, setInventory] = useState<{ items: any[]; total: number; categories: string[] } | null>(null)
  const [search, setSearch] = useState("")
  const [category, setCategory] = useState<string>("all")
  const fileRef = useRef<HTMLInputElement>(null)

  const loadStatus = () => api.get<PosStatus>("/api/v1/pos/status").then(setStatus).catch(() => {}).finally(() => setLoading(false))
  const loadInventory = () => {
    const params = new URLSearchParams({ pageSize: "20" })
    if (search) params.set("search", search)
    if (category !== "all") params.set("category", category)
    api.get<{ items: any[]; total: number; categories: string[] }>(`/api/v1/pos/inventory?${params}`).then(setInventory).catch(() => {})
  }

  useEffect(() => { loadStatus() }, [])
  useEffect(() => { loadInventory() }, [search, category])

  const handleConnect = async () => {
    setConnecting(true)
    try {
      await api.post("/api/v1/pos/connect", { posType: selectedPos, syncIntervalMinutes: selectedPos === "csv" ? 0 : 15 })
      toast.success("POS connected!")
      loadStatus()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setConnecting(false)
    }
  }

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setSyncing(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      const res = await api.upload<{ message: string; count: number }>("/api/v1/pos/upload", formData)
      toast.success(res.message)
      loadStatus()
      loadInventory()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSyncing(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      const res = await api.post<{ message: string }>("/api/v1/pos/sync")
      toast.success(res.message)
      loadStatus()
      loadInventory()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSyncing(false)
    }
  }

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading inventory sync…</div>

  const conn = status?.connection
  const planAllowsPos = me.plan?.maxPosConnections ? me.plan.maxPosConnections > 0 : false

  return (
    <div className="space-y-6">
      {!planAllowsPos && (
        <Card className="border-amber-300 bg-amber-50">
          <CardContent className="p-4 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0" />
            <div className="flex-1">
              <div className="text-sm font-medium text-amber-900">Your {me.plan?.name} plan doesn't include POS sync</div>
              <div className="text-xs text-amber-700">Upgrade to Professional or higher to sync live inventory from Tally, Vyapar, Petpooja, and more.</div>
            </div>
            <Button size="sm" onClick={() => useAppStore.getState().setDashboardTab("billing")}>Upgrade</Button>
          </CardContent>
        </Card>
      )}

      {/* Connection status */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2"><Database className="w-4 h-4" /> POS Connection</CardTitle>
              {conn && (
                <Badge className={conn.status === "connected" ? "bg-green-100 text-green-700 hover:bg-green-100" : "bg-amber-100 text-amber-700 hover:bg-amber-100"}>
                  {conn.status}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            {conn ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div><div className="text-xs text-muted-foreground">POS Type</div><div className="text-sm font-medium capitalize">{conn.posType}</div></div>
                  <div><div className="text-xs text-muted-foreground">SKU Count</div><div className="text-sm font-medium">{conn.skuCount}</div></div>
                  <div><div className="text-xs text-muted-foreground">Out of Stock</div><div className="text-sm font-medium">{status?.outOfStock || 0}</div></div>
                  <div><div className="text-xs text-muted-foreground">Last Sync</div><div className="text-sm font-medium">{conn.lastSyncAt ? new Date(conn.lastSyncAt).toLocaleString() : "Never"}</div></div>
                </div>
                <Button onClick={handleSync} disabled={syncing} variant="outline" size="sm">
                  <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? "animate-spin" : ""}`} /> Sync now
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-sm text-muted-foreground">No POS connected yet. Choose your POS software to start syncing live inventory.</div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Select value={selectedPos} onValueChange={setSelectedPos}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {POS_TYPES.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button onClick={handleConnect} disabled={connecting} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                    {connecting ? "Connecting…" : "Connect POS"}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Upload className="w-4 h-4" /> Quick CSV Upload</CardTitle></CardHeader>
          <CardContent>
            <label className="cursor-pointer block">
              <div className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border hover:border-brand/40 hover:bg-brand/5 rounded-lg p-4 transition-colors">
                {syncing ? <RefreshCw className="w-5 h-5 animate-spin text-brand" /> : <Upload className="w-5 h-5 text-muted-foreground" />}
                <div className="text-xs font-medium">{syncing ? "Syncing…" : "Upload CSV"}</div>
                <div className="text-[10px] text-muted-foreground text-center">Columns: name, price, quantity, category</div>
              </div>
              <input ref={fileRef} type="file" className="hidden" accept=".csv" onChange={handleCsvUpload} disabled={syncing} />
            </label>
            <Button variant="outline" size="sm" className="w-full mt-2" onClick={() => {
              const csv = "name,price,quantity,category,unit\nBasmati Rice 5kg,525,20,Grain,pack\nSunflower Oil 1L,145,15,Oil,litre\nCrocin 500mg,32,50,Medicine,strip"
              const blob = new Blob([csv], { type: "text/csv" })
              const url = URL.createObjectURL(blob)
              const a = document.createElement("a")
              a.href = url; a.download = "inventory-template.csv"; a.click()
            }}>Download template</Button>
          </CardContent>
        </Card>
      </div>

      {/* Sync history */}
      {conn && conn.syncLogs && conn.syncLogs.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base flex items-center gap-2"><Activity className="w-4 h-4" /> Sync History (last {conn.syncLogs.length})</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2 max-h-64 overflow-y-auto scroll-thin">
              {conn.syncLogs.map((log) => (
                <div key={log.id} className="flex items-center gap-3 p-2 rounded-lg border text-sm">
                  {log.status === "success" ? <CheckCircle2 className="w-4 h-4 text-green-600" /> : <AlertCircle className="w-4 h-4 text-red-500" />}
                  <div className="flex-1 min-w-0">
                    <div className="truncate">{log.message || `${log.itemsSynced} items synced`}</div>
                    <div className="text-[10px] text-muted-foreground">{new Date(log.startedAt).toLocaleString()}</div>
                  </div>
                  <Badge variant="secondary" className="text-[10px]">{log.itemsSynced} items</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Inventory table */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <CardTitle className="text-base flex items-center gap-2"><Package className="w-4 h-4" /> Inventory</CardTitle>
            <div className="flex gap-2">
              <Input placeholder="Search items…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-48 h-8 text-sm" />
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger className="w-40 h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {inventory?.categories.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {!inventory || inventory.items.length === 0 ? (
            <div className="text-center py-10">
              <Package className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm text-muted-foreground">{inventory?.total === 0 ? "No inventory items yet. Upload a CSV to sync your stock." : "Loading inventory…"}</div>
            </div>
          ) : (
            <>
              <div className="text-xs text-muted-foreground mb-3">{inventory.total} items total · showing {inventory.items.length}</div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="text-xs">SKU</TableHead>
                    <TableHead className="text-xs">Name</TableHead>
                    <TableHead className="text-xs">Category</TableHead>
                    <TableHead className="text-xs text-right">Price</TableHead>
                    <TableHead className="text-xs text-right">Stock</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {inventory.items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="text-xs font-mono">{item.skuId}</TableCell>
                      <TableCell className="text-sm font-medium">{item.name}</TableCell>
                      <TableCell className="text-xs">{item.category}</TableCell>
                      <TableCell className="text-sm text-right">₹{item.unitPrice}</TableCell>
                      <TableCell className="text-sm text-right">{item.quantityInStock} {item.unitOfMeasure}</TableCell>
                      <TableCell>
                        {item.isAvailable ? (
                          <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[10px]">In stock</Badge>
                        ) : (
                          <Badge variant="destructive" className="text-[10px]"><TrendingDown className="w-2.5 h-2.5 mr-0.5" />Out</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
