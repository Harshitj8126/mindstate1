"use client"

import { useEffect, useMemo, useState, useCallback } from "react"
import {
  Store, Plus, Pencil, Trash2, ExternalLink, Eye, MessageSquare, Phone,
  Search, ImageIcon, Globe, RefreshCw, Save, Package,
  Mail, CheckCircle2,
  Clock, MapPin, Hash, ShoppingCart, Inbox, Bell,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
// P3 Phase 2: the new "Promote" sub-tab (compose + send notifications to ASSET followers).
import { AssetPromoteView } from "./asset-promote-view"

// ─── Types ────────────────────────────────────────────────────────────────────
export interface AssetStorefront {
  id: string
  tenantId: string
  slug: string
  name: string
  tagline: string | null
  about: string | null
  heroImage: string | null
  logo: string | null
  address: string | null
  city: string | null
  phone: string | null
  hours: string | null
  isPublished: boolean
  publishedAt: string | null
  viewCount: number
  createdAt: string
  updatedAt: string
}

export interface AssetListing {
  id: string
  tenantId: string
  storefrontId: string | null
  title: string
  description: string | null
  category: string | null
  price: number
  currency: string
  unit: string | null
  images: string | null // JSON array of URLs
  sourceType: string // "manual" | "inventory_item" | "rest_menu_item" | "med_drug" | "elec_product" | "salon_service" | "salon_product" | "travel_itinerary"
  sourceId: string | null
  isPublished: boolean
  publishedAt: string | null
  viewCount: number
  inquiryCount: number
  tags: string | null // JSON array
  createdAt: string
  updatedAt: string
}

export interface AssetInquiry {
  id: string
  listingId: string
  tenantId: string
  customerName: string | null
  customerPhone: string | null
  customerEmail: string | null
  message: string | null
  inquiryType: string // "view" | "call" | "whatsapp" | "message" | "order"
  createdAt: string
  // Joined listing title (added by API)
  listingTitle?: string | null
}

export interface ImportSource {
  id: string
  name: string
  description: string | null
  category: string | null
  price: number
  unit: string | null
  image: string | null
  sourceType: string // "inventory_item" | "rest_menu_item" | ...
  available: boolean
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function parseImageUrls(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((u) => typeof u === "string")
  } catch {}
  // Allow comma-separated values as a fallback
  return raw.split(",").map((s) => s.trim()).filter(Boolean)
}

function parseTags(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((t) => typeof t === "string")
  } catch {}
  return raw.split(",").map((s) => s.trim()).filter(Boolean)
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
}

function formatPrice(price: number, currency = "INR"): string {
  const symbol = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `
  return `${symbol}${Number(price || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function formatRelativeTime(iso: string): string {
  try {
    const date = new Date(iso)
    const diffMs = Date.now() - date.getTime()
    const minutes = Math.floor(diffMs / 60000)
    if (minutes < 1) return "just now"
    if (minutes < 60) return `${minutes}m ago`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours}h ago`
    const days = Math.floor(hours / 24)
    if (days < 7) return `${days}d ago`
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })
  } catch {
    return iso
  }
}

const SOURCE_LABELS: Record<string, string> = {
  manual: "Manual",
  inventory_item: "Inventory Item",
  rest_menu_item: "Menu Item",
  med_drug: "Medicine",
  elec_product: "Electronics",
  salon_service: "Salon Service",
  salon_product: "Salon Product",
  travel_itinerary: "Travel Package",
}

const INQUIRY_TYPE_LABELS: Record<string, string> = {
  view: "View",
  call: "Call",
  whatsapp: "WhatsApp",
  message: "Message",
  order: "Order",
}

const INQUIRY_TYPE_COLORS: Record<string, string> = {
  view: "bg-secondary text-secondary-foreground",
  call: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  whatsapp: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300",
  message: "bg-secondary text-secondary-foreground",
  order: "bg-brand text-brand-foreground",
}

// ─── Main component ───────────────────────────────────────────────────────────
export function AssetTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [tab, setTab] = useState<string>("storefront")

  return (
    <div className="space-y-6">
      {/* Header card */}
      <Card className="bg-gradient-to-br from-brand/10 via-background to-background">
        <CardContent className="p-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-brand text-brand-foreground shrink-0">
              <Store className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-lg sm:text-xl font-semibold flex items-center gap-2 flex-wrap">
                ASSET — Public Storefront &amp; Listings
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                Publish a consumer-facing storefront on the ASSET app. Import products from your
                existing inventory (POS / menu / pharmacy / salon / electronics) — or create
                manual listings. Customers browse, call, WhatsApp, and inquire in one place.
              </p>
            </div>
            <div className="hidden md:flex flex-col items-end gap-1 text-xs text-muted-foreground">
              <span>Business: <span className="font-medium text-foreground">{me.tenant.name}</span></span>
              <span>Type: <span className="font-medium text-foreground capitalize">{me.tenant.businessType.replace(/_/g, " ")}</span></span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="storefront" className="gap-2">
            <Store className="w-4 h-4" /> Storefront
          </TabsTrigger>
          <TabsTrigger value="listings" className="gap-2">
            <Package className="w-4 h-4" /> Listings
          </TabsTrigger>
          <TabsTrigger value="inquiries" className="gap-2">
            <Inbox className="w-4 h-4" /> Inquiries
          </TabsTrigger>
          <TabsTrigger value="promote" className="gap-2">
            <Bell className="w-4 h-4" /> Promote
          </TabsTrigger>
        </TabsList>

        <TabsContent value="storefront" className="space-y-4">
          <StorefrontSubTab me={me} />
        </TabsContent>

        <TabsContent value="listings" className="space-y-4">
          {/* Quick publish: auto-publish all inventory items as ASSET listings */}
          <PublishAllCard onPublished={() => { /* trigger refresh */ }} />
          <ListingsSubTab me={me} />
        </TabsContent>

        <TabsContent value="inquiries" className="space-y-4">
          <InquiriesSubTab me={me} />
        </TabsContent>

        <TabsContent value="promote" className="space-y-4">
          <AssetPromoteView me={me} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Sub-tab A: Storefront ─────────────────────────────────────────────────────
function StorefrontSubTab({ me }: { me: MeResponse }) {
  const [storefront, setStorefront] = useState<AssetStorefront | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [togglingPublish, setTogglingPublish] = useState(false)

  const [form, setForm] = useState({
    name: me.tenant.name || "",
    slug: slugify(me.tenant.name || ""),
    tagline: "",
    about: "",
    heroImage: "",
    logo: "",
    address: "",
    city: me.tenant.city || "",
    phone: "",
    hours: "Mon–Sun, 9:00 AM – 9:00 PM",
  })

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ storefront: AssetStorefront | null }>("/api/v1/asset/storefront")
      setStorefront(res.storefront)
      if (res.storefront) {
        setForm({
          name: res.storefront.name,
          slug: res.storefront.slug,
          tagline: res.storefront.tagline || "",
          about: res.storefront.about || "",
          heroImage: res.storefront.heroImage || "",
          logo: res.storefront.logo || "",
          address: res.storefront.address || "",
          city: res.storefront.city || "",
          phone: res.storefront.phone || "",
          hours: res.storefront.hours || "",
        })
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to load storefront")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const handleSave = async () => {
    if (!form.name.trim()) {
      toast.error("Business name is required")
      return
    }
    if (!form.slug.trim()) {
      toast.error("Slug is required for the public URL")
      return
    }
    setSaving(true)
    try {
      const payload: Record<string, string> = {
        name: form.name.trim(),
        slug: slugify(form.slug),
        tagline: form.tagline.trim(),
        about: form.about.trim(),
        heroImage: form.heroImage.trim(),
        logo: form.logo.trim(),
        address: form.address.trim(),
        city: form.city.trim(),
        phone: form.phone.trim(),
        hours: form.hours.trim(),
      }
      const res = await api.post<{ storefront: AssetStorefront }>("/api/v1/asset/storefront", payload)
      setStorefront(res.storefront)
      toast.success("Storefront saved")
    } catch (err: any) {
      toast.error(err.message || "Failed to save storefront")
    } finally {
      setSaving(false)
    }
  }

  const handleTogglePublish = async () => {
    if (!storefront) {
      toast.error("Save your storefront first before publishing")
      return
    }
    setTogglingPublish(true)
    try {
      const res = await api.post<{ storefront: AssetStorefront }>(
        `/api/v1/asset/storefront`,
        { isPublished: !storefront.isPublished },
      )
      setStorefront(res.storefront)
      toast.success(res.storefront.isPublished ? "Storefront published — now live on ASSET" : "Storefront unpublished")
    } catch (err: any) {
      toast.error(err.message || "Failed to toggle publish")
    } finally {
      setTogglingPublish(false)
    }
  }

  const publicUrl = storefront?.slug
    ? (typeof window !== "undefined" ? window.location.origin : "") + `/asset/${storefront.slug}`
    : null

  return (
    <div className="space-y-4">
      {/* Status + actions row */}
      <Card>
        <CardContent className="p-4 sm:p-6">
          <div className="flex flex-col lg:flex-row gap-4 lg:items-center">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-medium">Storefront status:</span>
                {loading ? (
                  <Skeleton className="h-6 w-24" />
                ) : !storefront ? (
                  <Badge variant="outline" className="text-amber-700 border-amber-300 bg-amber-50 dark:text-amber-200 dark:border-amber-700 dark:bg-amber-950/40">
                    Not created
                  </Badge>
                ) : storefront.isPublished ? (
                  <Badge className="bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Live
                  </Badge>
                ) : (
                  <Badge variant="outline" className="text-muted-foreground">
                    Draft
                  </Badge>
                )}
              </div>
              {storefront && (
                <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> {storefront.viewCount} views</span>
                  <span className="flex items-center gap-1"><Hash className="w-3.5 h-3.5" /> /asset/{storefront.slug}</span>
                  {storefront.publishedAt && (
                    <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Published {formatRelativeTime(storefront.publishedAt)}</span>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {publicUrl && storefront?.isPublished && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => window.open(publicUrl, "_blank", "noopener,noreferrer")}
                >
                  <ExternalLink className="w-4 h-4 mr-2" /> View public storefront
                </Button>
              )}
              <Button
                size="sm"
                disabled={loading || !storefront || togglingPublish}
                onClick={handleTogglePublish}
                className={cn(
                  storefront?.isPublished
                    ? "bg-amber-600 hover:bg-amber-700 text-white"
                    : "bg-brand hover:bg-brand/90 text-brand-foreground",
                )}
              >
                {togglingPublish ? (
                  <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Working…</>
                ) : storefront?.isPublished ? (
                  <>Unpublish</>
                ) : (
                  <><Globe className="w-4 h-4 mr-2" /> Publish Storefront</>
                )}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Editable form */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Store className="w-4 h-4 text-brand" /> Storefront details
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="sf-name">Business name <span className="text-red-500">*</span></Label>
                  <Input
                    id="sf-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    maxLength={80}
                    placeholder="Sharma Medical Store"
                  />
                  <div className="text-[11px] text-muted-foreground">Display name shown to customers.</div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sf-slug">URL slug <span className="text-red-500">*</span></Label>
                  <Input
                    id="sf-slug"
                    value={form.slug}
                    onChange={(e) => setForm({ ...form, slug: e.target.value })}
                    placeholder="sharma-medical-store"
                  />
                  <div className="text-[11px] text-muted-foreground">
                    Public URL: /asset/<span className="font-mono">{slugify(form.slug) || "your-slug"}</span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sf-tagline">Tagline</Label>
                <Input
                  id="sf-tagline"
                  value={form.tagline}
                  onChange={(e) => setForm({ ...form, tagline: e.target.value })}
                  maxLength={120}
                  placeholder="Your trusted neighbourhood pharmacy since 1995"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sf-about">About</Label>
                <Textarea
                  id="sf-about"
                  value={form.about}
                  onChange={(e) => setForm({ ...form, about: e.target.value })}
                  rows={4}
                  placeholder="Tell customers what you do, your specialities, what makes you different…"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="sf-logo">Logo URL</Label>
                  <Input
                    id="sf-logo"
                    value={form.logo}
                    onChange={(e) => setForm({ ...form, logo: e.target.value })}
                    placeholder="https://…/logo.png"
                  />
                  <div className="text-[11px] text-muted-foreground">Square image, ≥ 256×256 px.</div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sf-hero">Hero image</Label>
                  <Input
                    type="file"
                    accept="image/png,image/jpeg,image/jpg,image/webp"
                    onChange={async (e) => {
                      const f = e.target.files?.[0]
                      if (!f) return
                      const fd = new FormData()
                      fd.append("file", f)
                      try {
                        const res = await fetch("/api/v1/asset/upload-image", { method: "POST", body: fd, credentials: "include" })
                        const data = await res.json()
                        if (data.success && data.url) {
                          setForm({ ...form, heroImage: data.url })
                          toast.success("Hero image uploaded")
                        } else {
                          toast.error(data.error || "Upload failed")
                        }
                      } catch (err: any) {
                        toast.error(err?.message || "Upload failed")
                      }
                    }}
                    className="cursor-pointer"
                  />
                  {form.heroImage && (
                    <div className="text-xs text-muted-foreground">Current: {form.heroImage}</div>
                  )}
                  <div className="text-[11px] text-muted-foreground">Wide banner, ≥ 1200×400 px. Uploads to /upload/images/.</div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sf-address">Address</Label>
                <Textarea
                  id="sf-address"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  rows={2}
                  placeholder="Shop No. 12, Main Bazaar Road, Karol Bagh"
                />
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="sf-city">City</Label>
                  <Input
                    id="sf-city"
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                    placeholder="New Delhi"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sf-phone">Phone</Label>
                  <Input
                    id="sf-phone"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 90000 00000"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sf-hours">Hours</Label>
                  <Input
                    id="sf-hours"
                    value={form.hours}
                    onChange={(e) => setForm({ ...form, hours: e.target.value })}
                    placeholder="Mon–Sun, 9 AM – 9 PM"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  onClick={handleSave}
                  disabled={saving}
                  className="bg-brand hover:bg-brand/90 text-brand-foreground"
                >
                  {saving ? (
                    <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
                  ) : (
                    <><Save className="w-4 h-4 mr-2" /> Save Storefront</>
                  )}
                </Button>
                {publicUrl && (
                  <Button
                    variant="outline"
                    onClick={() => window.open(publicUrl, "_blank", "noopener,noreferrer")}
                  >
                    <ExternalLink className="w-4 h-4 mr-2" /> Preview public page
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Preview card — slimmed-down mock of the public page */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Eye className="w-4 h-4 text-brand" /> Live preview
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="rounded-xl border overflow-hidden bg-background">
            {form.heroImage ? (
              <div
                className="h-32 sm:h-48 bg-cover bg-center"
                style={{ backgroundImage: `url(${form.heroImage})` }}
              />
            ) : (
              <div className="h-32 sm:h-48 bg-gradient-to-br from-brand/30 to-brand-muted flex items-center justify-center">
                <ImageIcon className="w-10 h-10 text-muted-foreground" />
              </div>
            )}
            <div className="p-4 sm:p-6 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-12 h-12 rounded-lg overflow-hidden bg-secondary shrink-0 flex items-center justify-center">
                  {form.logo ? (
                    <img src={form.logo} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <Store className="w-6 h-6 text-muted-foreground" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-lg font-semibold truncate">{form.name || "Your business name"}</div>
                  {form.tagline && (
                    <div className="text-sm text-muted-foreground">{form.tagline}</div>
                  )}
                </div>
              </div>
              {form.about && (
                <p className="text-sm text-muted-foreground line-clamp-3">{form.about}</p>
              )}
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {form.address && (
                  <span className="flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {form.address}{form.city ? `, ${form.city}` : ""}</span>
                )}
                {form.phone && (
                  <span className="flex items-center gap-1"><Phone className="w-3.5 h-3.5" /> {form.phone}</span>
                )}
                {form.hours && (
                  <span className="flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> {form.hours}</span>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Sub-tab B: Listings ──────────────────────────────────────────────────────
function ListingsSubTab({ me }: { me: MeResponse }) {
  const [listings, setListings] = useState<AssetListing[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [filterPublished, setFilterPublished] = useState<"all" | "published" | "draft">("all")
  const [createOpen, setCreateOpen] = useState(false)
  const [editTarget, setEditTarget] = useState<AssetListing | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<AssetListing | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ listings: AssetListing[] }>("/api/v1/asset/listings")
      setListings(res.listings || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load listings")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    let items = listings
    if (filterPublished === "published") items = items.filter((l) => l.isPublished)
    else if (filterPublished === "draft") items = items.filter((l) => !l.isPublished)
    const q = search.trim().toLowerCase()
    if (q) {
      items = items.filter((l) =>
        l.title.toLowerCase().includes(q) ||
        (l.description || "").toLowerCase().includes(q) ||
        (l.category || "").toLowerCase().includes(q),
      )
    }
    return items
  }, [listings, search, filterPublished])

  const stats = useMemo(() => {
    const total = listings.length
    const published = listings.filter((l) => l.isPublished).length
    const totalViews = listings.reduce((acc, l) => acc + (l.viewCount || 0), 0)
    const totalInquiries = listings.reduce((acc, l) => acc + (l.inquiryCount || 0), 0)
    return { total, published, totalViews, totalInquiries }
  }, [listings])

  const handleTogglePublish = async (listing: AssetListing) => {
    // Optimistic update
    setListings((prev) =>
      prev.map((l) => (l.id === listing.id ? { ...l, isPublished: !l.isPublished } : l))
    )
    try {
      await api.post<{ listing: AssetListing }>(
        `/api/v1/asset/listings/${listing.id}/publish`,
        {},
      )
      toast.success(listing.isPublished ? "Listing unpublished" : "Listing published — now visible on your storefront")
      load()
    } catch (err: any) {
      // Revert on error
      setListings((prev) =>
        prev.map((l) => (l.id === listing.id ? { ...l, isPublished: listing.isPublished } : l))
      )
      toast.error(err.message || "Failed to toggle publish")
    }
  }

  const handleDelete = async () => {
    if (!deleteTarget) return
    try {
      await api.delete(`/api/v1/asset/listings/${deleteTarget.id}`)
      toast.success("Listing deleted")
      setDeleteTarget(null)
      load()
    } catch (err: any) {
      toast.error(err.message || "Failed to delete listing")
    }
  }

  return (
    <div className="space-y-4">
      {/* Stats row */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile icon={<Package className="w-4 h-4" />} label="Total listings" value={stats.total} />
        <StatTile icon={<CheckCircle2 className="w-4 h-4" />} label="Published" value={stats.published} accent="emerald" />
        <StatTile icon={<Eye className="w-4 h-4" />} label="Total views" value={stats.totalViews} />
        <StatTile icon={<MessageSquare className="w-4 h-4" />} label="Inquiries" value={stats.totalInquiries} />
      </div>

      {/* Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search listings…"
                className="pl-9"
              />
            </div>
            <Select value={filterPublished} onValueChange={(v: any) => setFilterPublished(v)}>
              <SelectTrigger className="w-full sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All listings</SelectItem>
                <SelectItem value="published">Published</SelectItem>
                <SelectItem value="draft">Draft</SelectItem>
              </SelectContent>
            </Select>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => setImportOpen(true)}
              >
                <Plus className="w-4 h-4 mr-2" /> Import from Inventory
              </Button>
              <Button
                onClick={() => setCreateOpen(true)}
                className="bg-brand hover:bg-brand/90 text-brand-foreground"
              >
                <Plus className="w-4 h-4 mr-2" /> Create Listing
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Listings table */}
      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<Package className="w-10 h-10" />}
              title={listings.length === 0 ? "No listings yet" : "No listings match your filters"}
              description={
                listings.length === 0
                  ? "Create your first listing manually, or import products from your existing inventory."
                  : "Try adjusting your search or filter."
              }
              action={
                listings.length === 0 ? (
                  <div className="flex flex-wrap gap-2 justify-center">
                    <Button onClick={() => setCreateOpen(true)} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                      <Plus className="w-4 h-4 mr-2" /> Create Listing
                    </Button>
                    <Button variant="outline" onClick={() => setImportOpen(true)}>
                      <Plus className="w-4 h-4 mr-2" /> Import from Inventory
                    </Button>
                  </div>
                ) : undefined
              }
            />
          ) : (
            <div className="max-h-[60vh] overflow-y-auto scroll-thin">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[200px]">Title</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Price</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Views</TableHead>
                    <TableHead className="text-right">Inq.</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((listing) => {
                    const images = parseImageUrls(listing.images)
                    const thumb = images[0]
                    return (
                      <TableRow key={listing.id}>
                        <TableCell>
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-md overflow-hidden bg-secondary shrink-0 flex items-center justify-center">
                              {thumb ? (
                                <img src={thumb} alt="" className="w-full h-full object-cover" />
                              ) : (
                                <Package className="w-5 h-5 text-muted-foreground" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-medium text-sm truncate">{listing.title}</div>
                              {listing.description && (
                                <div className="text-xs text-muted-foreground truncate max-w-[220px]">
                                  {listing.description}
                                </div>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {listing.category ? (
                            <Badge variant="outline" className="font-normal">{listing.category}</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-sm">
                          {formatPrice(listing.price, listing.currency)}
                          {listing.unit && (
                            <span className="text-xs text-muted-foreground"> /{listing.unit}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="font-normal text-xs">
                            {SOURCE_LABELS[listing.sourceType] || listing.sourceType}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={listing.isPublished}
                              onCheckedChange={() => handleTogglePublish(listing)}
                              aria-label={listing.isPublished ? "Unpublish listing" : "Publish listing"}
                            />
                            <span className={cn(
                              "text-xs",
                              listing.isPublished ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-muted-foreground"
                            )}>
                              {listing.isPublished ? "Live" : "Draft"}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right text-sm">{listing.viewCount}</TableCell>
                        <TableCell className="text-right text-sm">{listing.inquiryCount}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0"
                              onClick={() => setEditTarget(listing)}
                              aria-label="Edit listing"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40"
                              onClick={() => setDeleteTarget(listing)}
                              aria-label="Delete listing"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create dialog */}
      <ListingDialog
        mode="create"
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSaved={() => {
          setCreateOpen(false)
          load()
        }}
      />

      {/* Edit dialog */}
      <ListingDialog
        mode="edit"
        listing={editTarget}
        open={!!editTarget}
        onOpenChange={(o) => { if (!o) setEditTarget(null) }}
        onSaved={() => {
          setEditTarget(null)
          load()
        }}
      />

      {/* Import dialog */}
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        me={me}
        onImported={() => {
          setImportOpen(false)
          load()
        }}
      />

      {/* Delete confirm */}
      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete listing?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove &ldquo;{deleteTarget?.title}&rdquo; from your ASSET
              storefront. Existing inquiries will be retained for audit purposes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ─── Sub-tab C: Inquiries ─────────────────────────────────────────────────────
function InquiriesSubTab({ me }: { me: MeResponse }) {
  const [inquiries, setInquiries] = useState<AssetInquiry[]>([])
  const [loading, setLoading] = useState(true)
  const [filterType, setFilterType] = useState<string>("all")
  const [search, setSearch] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ inquiries: AssetInquiry[] }>("/api/v1/asset/inquiries")
      setInquiries(res.inquiries || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load inquiries")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const filtered = useMemo(() => {
    let items = inquiries
    if (filterType !== "all") items = items.filter((i) => i.inquiryType === filterType)
    const q = search.trim().toLowerCase()
    if (q) {
      items = items.filter((i) =>
        (i.customerName || "").toLowerCase().includes(q) ||
        (i.customerPhone || "").toLowerCase().includes(q) ||
        (i.customerEmail || "").toLowerCase().includes(q) ||
        (i.listingTitle || "").toLowerCase().includes(q) ||
        (i.message || "").toLowerCase().includes(q)
      )
    }
    return items
  }, [inquiries, filterType, search])

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <Card>
        <CardContent className="p-4">
          <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by customer, listing, message…"
                className="pl-9"
              />
            </div>
            <Select value={filterType} onValueChange={setFilterType}>
              <SelectTrigger className="w-full sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All inquiry types</SelectItem>
                <SelectItem value="view">View</SelectItem>
                <SelectItem value="call">Call</SelectItem>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="message">Message</SelectItem>
                <SelectItem value="order">Order</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              <RefreshCw className={cn("w-4 h-4 mr-2", loading && "animate-spin")} /> Refresh
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* List */}
      {loading ? (
        <Card>
          <CardContent className="p-6 space-y-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 w-full" />
            ))}
          </CardContent>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="p-0">
            <EmptyState
              icon={<Inbox className="w-10 h-10" />}
              title={inquiries.length === 0 ? "No inquiries yet" : "No inquiries match your filters"}
              description={
                inquiries.length === 0
                  ? "When customers view, call, WhatsApp, or inquire on your storefront listings, their messages will appear here."
                  : "Try a different filter or search term."
              }
            />
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {filtered.map((inq) => (
            <Card key={inq.id} className="overflow-hidden">
              <CardContent className="p-4 sm:p-5">
                <div className="flex flex-col sm:flex-row gap-4">
                  {/* Type icon */}
                  <div className="flex-shrink-0">
                    <div className={cn(
                      "w-11 h-11 rounded-full flex items-center justify-center",
                      INQUIRY_TYPE_COLORS[inq.inquiryType] || "bg-secondary text-secondary-foreground",
                    )}>
                      {inq.inquiryType === "call" || inq.inquiryType === "whatsapp" ? (
                        <Phone className="w-5 h-5" />
                      ) : inq.inquiryType === "order" ? (
                        <ShoppingCart className="w-5 h-5" />
                      ) : inq.inquiryType === "view" ? (
                        <Eye className="w-5 h-5" />
                      ) : (
                        <MessageSquare className="w-5 h-5" />
                      )}
                    </div>
                  </div>

                  {/* Body */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2 justify-between">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-sm">
                          {inq.customerName || "Anonymous customer"}
                        </span>
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-normal text-xs",
                            INQUIRY_TYPE_COLORS[inq.inquiryType] || "",
                          )}
                        >
                          {INQUIRY_TYPE_LABELS[inq.inquiryType] || inq.inquiryType}
                        </Badge>
                      </div>
                      <span className="text-xs text-muted-foreground">
                        {formatRelativeTime(inq.createdAt)}
                      </span>
                    </div>

                    <div className="text-sm">
                      <span className="text-muted-foreground">Listing: </span>
                      <span className="font-medium">{inq.listingTitle || "(deleted listing)"}</span>
                    </div>

                    {inq.message && (
                      <div className="text-sm bg-secondary/40 rounded-md p-3 border border-secondary">
                        {inq.message}
                      </div>
                    )}

                    {/* Customer contact row */}
                    <div className="flex flex-wrap gap-3 text-xs">
                      {inq.customerPhone && (
                        <a
                          href={`tel:${inq.customerPhone}`}
                          className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          <Phone className="w-3.5 h-3.5" /> {inq.customerPhone}
                        </a>
                      )}
                      {inq.customerEmail && (
                        <a
                          href={`mailto:${inq.customerEmail}`}
                          className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          <Mail className="w-3.5 h-3.5" /> {inq.customerEmail}
                        </a>
                      )}
                      {inq.customerPhone && (
                        <a
                          href={`https://wa.me/${inq.customerPhone.replace(/[^0-9]/g, "")}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                        >
                          <MessageSquare className="w-3.5 h-3.5" /> WhatsApp
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Stat tile (small) ────────────────────────────────────────────────────────
function StatTile({
  icon, label, value, accent,
}: { icon: React.ReactNode; label: string; value: number; accent?: "emerald" }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-3">
          <div className={cn(
            "w-9 h-9 rounded-lg flex items-center justify-center",
            accent === "emerald"
              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
              : "bg-brand/10 text-brand",
          )}>
            {icon}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="text-lg font-semibold leading-none mt-1">{value.toLocaleString("en-IN")}</div>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Empty state ──────────────────────────────────────────────────────────────
function EmptyState({
  icon, title, description, action,
}: { icon: React.ReactNode; title: string; description: string; action?: React.ReactNode }) {
  return (
    <div className="p-10 sm:p-16 flex flex-col items-center text-center">
      <div className="w-14 h-14 rounded-full bg-secondary/60 text-muted-foreground flex items-center justify-center mb-4">
        {icon}
      </div>
      <div className="text-base font-medium">{title}</div>
      <div className="text-sm text-muted-foreground mt-1 max-w-md">{description}</div>
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

// ─── Listing create/edit dialog ──────────────────────────────────────────────
function ListingDialog({
  mode, listing, open, onOpenChange, onSaved,
}: {
  mode: "create" | "edit"
  listing?: AssetListing | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({
    title: "",
    description: "",
    category: "",
    price: "",
    unit: "",
    images: "",
    tags: "",
    isPublished: false,
  })

  useEffect(() => {
    if (mode === "edit" && listing) {
      setForm({
        title: listing.title || "",
        description: listing.description || "",
        category: listing.category || "",
        price: String(listing.price ?? ""),
        unit: listing.unit || "",
        images: parseImageUrls(listing.images).join("\n"),
        tags: parseTags(listing.tags).join(", "),
        isPublished: listing.isPublished,
      })
    } else if (mode === "create" && open) {
      setForm({
        title: "", description: "", category: "", price: "", unit: "", images: "", tags: "",
        isPublished: false,
      })
    }
  }, [mode, listing, open])

  const handleSubmit = async () => {
    if (!form.title.trim()) {
      toast.error("Title is required")
      return
    }
    const priceVal = Number(form.price)
    if (Number.isNaN(priceVal) || priceVal < 0) {
      toast.error("Price must be a non-negative number")
      return
    }
    setSaving(true)
    try {
      const imagesArray = form.images
        .split(/\n|,/)
        .map((s) => s.trim())
        .filter(Boolean)
      const tagsArray = form.tags
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)

      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        category: form.category.trim() || null,
        price: priceVal,
        unit: form.unit.trim() || null,
        images: imagesArray.length ? JSON.stringify(imagesArray) : null,
        tags: tagsArray.length ? JSON.stringify(tagsArray) : null,
        isPublished: form.isPublished,
      }

      if (mode === "edit" && listing) {
        await api.patch(`/api/v1/asset/listings/${listing.id}`, payload)
        toast.success("Listing updated")
      } else {
        await api.post(`/api/v1/asset/listings`, payload)
        toast.success(form.isPublished ? "Listing created and published" : "Listing created as draft")
      }
      onSaved()
    } catch (err: any) {
      toast.error(err.message || "Failed to save listing")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {mode === "create" ? <><Plus className="w-4 h-4 text-brand" /> Create listing</> : <><Pencil className="w-4 h-4 text-brand" /> Edit listing</>}
          </DialogTitle>
          <DialogDescription>
            {mode === "create"
              ? "Add a product or service to your ASSET storefront. Fill in the details below."
              : "Update the listing details. Changes go live immediately if the listing is published."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="l-title">Title <span className="text-red-500">*</span></Label>
            <Input
              id="l-title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              maxLength={120}
              placeholder="Dolo 650 Strip of 15 Tablets"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="l-desc">Description</Label>
            <Textarea
              id="l-desc"
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={3}
              placeholder="Acetaminophen 650 mg. Used for fever and mild-to-moderate pain relief."
            />
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="l-cat">Category</Label>
              <Input
                id="l-cat"
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                placeholder="Pain Relief"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="l-price">Price (₹) <span className="text-red-500">*</span></Label>
              <Input
                id="l-price"
                type="number"
                step="0.01"
                min="0"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="35"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="l-unit">Unit</Label>
              <Input
                id="l-unit"
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
                placeholder="strip"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="l-images">Product Images</Label>
            <div className="flex gap-3">
              <div className="flex-1">
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/gif,image/webp"
                  onChange={async (e) => {
                    const f = e.target.files?.[0]
                    if (!f) return
                    // Upload the image via our API
                    const fd = new FormData()
                    fd.append("file", f)
                    try {
                      const res = await fetch("/api/v1/asset/upload-image", { method: "POST", body: fd, credentials: "include" })
                      const data = await res.json()
                      if (data.success && data.url) {
                        const current = form.images.trim()
                        const newImages = current ? `${current}\n${data.url}` : data.url
                        setForm({ ...form, images: newImages })
                        toast.success("Image uploaded")
                      } else {
                        toast.error(data.error || "Upload failed")
                      }
                    } catch (err: any) {
                      toast.error(err?.message || "Upload failed")
                    }
                  }}
                  className="cursor-pointer"
                />
                <div className="text-[11px] text-muted-foreground mt-1">
                  Upload an image (jpg/png/gif/webp, max 10 MB). The first image is the thumbnail.
                </div>
              </div>
            </div>
            {form.images.trim() && (
              <div className="flex flex-wrap gap-2 mt-2">
                {form.images.split(/[\n,]/).map((url, i) => url.trim()).filter(Boolean).map((url, i) => (
                  <div key={i} className="relative w-16 h-16 rounded-lg overflow-hidden border group">
                    <img src={url} alt={`Product ${i+1}`} className="w-full h-full object-cover" />
                    <button
                      onClick={() => {
                        const urls = form.images.split(/[\n,]/).map(u => u.trim()).filter(Boolean)
                        urls.splice(i, 1)
                        setForm({ ...form, images: urls.join("\n") })
                      }}
                      className="absolute top-0 right-0 bg-red-500 text-white w-5 h-5 rounded-bl-lg opacity-0 group-hover:opacity-100 transition flex items-center justify-center text-xs"
                    >×</button>
                  </div>
                ))}
              </div>
            )}
            <Textarea
              id="l-images"
              value={form.images}
              onChange={(e) => setForm({ ...form, images: e.target.value })}
              rows={2}
              placeholder={"Or paste image URLs here (one per line)"}
              className="text-xs"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="l-tags">Tags</Label>
            <Input
              id="l-tags"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
              placeholder="fever, pain-relief, otc"
            />
            <div className="text-[11px] text-muted-foreground">
              Comma-separated. Used for filtering + search.
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-md border p-3 bg-secondary/30">
            <Switch
              id="l-publish"
              checked={form.isPublished}
              onCheckedChange={(v) => setForm({ ...form, isPublished: v })}
            />
            <Label htmlFor="l-publish" className="cursor-pointer flex-1">
              <div className="text-sm font-medium">Publish immediately</div>
              <div className="text-xs text-muted-foreground">
                If on, this listing is visible on your public storefront. You can toggle this later.
              </div>
            </Label>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={handleSubmit}
            disabled={saving}
            className="bg-brand hover:bg-brand/90 text-brand-foreground"
          >
            {saving ? (
              <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Saving…</>
            ) : (
              <><Save className="w-4 h-4 mr-2" /> {mode === "create" ? "Create listing" : "Save changes"}</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Import dialog (from existing inventory) ────────────────────────────────
function ImportDialog({
  open, onOpenChange, me, onImported,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  me: MeResponse
  onImported: () => void
}) {
  const [loading, setLoading] = useState(false)
  const [importing, setImporting] = useState(false)
  const [sources, setSources] = useState<ImportSource[]>([])
  const [search, setSearch] = useState("")
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [publishOnImport, setPublishOnImport] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await api.get<{ sources: ImportSource[]; businessType: string }>(
        "/api/v1/asset/import-sources",
      )
      setSources(res.sources || [])
    } catch (err: any) {
      toast.error(err.message || "Failed to load inventory items")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      load()
      setSelectedIds(new Set())
    }
  }, [open, load])

  const filteredSources = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return sources
    return sources.filter((s) =>
      s.name.toLowerCase().includes(q) ||
      (s.description || "").toLowerCase().includes(q) ||
      (s.category || "").toLowerCase().includes(q),
    )
  }, [sources, search])

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleSelectAll = () => {
    if (selectedIds.size === filteredSources.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(filteredSources.map((s) => s.id)))
    }
  }

  const handleImport = async () => {
    if (selectedIds.size === 0) {
      toast.error("Select at least one item to import")
      return
    }
    setImporting(true)
    try {
      // Build import payloads (one per selected source)
      const items = sources.filter((s) => selectedIds.has(s.id))
      const results = await Promise.allSettled(
        items.map((it) =>
          api.post<{ listing: AssetListing }>(`/api/v1/asset/listings`, {
            title: it.name,
            description: it.description || null,
            category: it.category || null,
            price: it.price,
            unit: it.unit || null,
            images: it.image ? JSON.stringify([it.image]) : null,
            sourceType: it.sourceType,
            sourceId: it.id,
            isPublished: publishOnImport,
          }),
        ),
      )
      const ok = results.filter((r) => r.status === "fulfilled").length
      const failed = results.filter((r) => r.status === "rejected").length
      if (ok > 0) {
        toast.success(`Imported ${ok} item${ok === 1 ? "" : "s"} as ${publishOnImport ? "published" : "draft"} listings`)
      }
      if (failed > 0) {
        toast.error(`Failed to import ${failed} item${failed === 1 ? "" : "s"} — possibly already imported`)
      }
      onImported()
    } catch (err: any) {
      toast.error(err.message || "Failed to import listings")
    } finally {
      setImporting(false)
    }
  }

  const sourceLabelFor = (sourceType: string) =>
    SOURCE_LABELS[sourceType] || sourceType

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Package className="w-4 h-4 text-brand" /> Import from your inventory
          </DialogTitle>
          <DialogDescription>
            Select existing products or services to publish on your ASSET storefront. The listing
            stays linked to its source — edit the source record (in your industry tab) and your
            storefront listing reflects the same name and price.
          </DialogDescription>
        </DialogHeader>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search inventory…"
              className="pl-9"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={handleSelectAll}
            disabled={loading || filteredSources.length === 0}
          >
            {selectedIds.size === filteredSources.length && filteredSources.length > 0
              ? "Deselect all"
              : "Select all"}
          </Button>
        </div>

        {/* List */}
        <div className="flex-1 min-h-0 max-h-[50vh] overflow-y-auto scroll-thin border rounded-md">
          {loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-16 w-full" />
              ))}
            </div>
          ) : filteredSources.length === 0 ? (
            <EmptyState
              icon={<Package className="w-9 h-9" />}
              title="No inventory items found"
              description={
                sources.length === 0
                  ? "Add products in your industry tab first (Kirana Ops, Pharmacy Ops, Restaurant Ops, etc.) — then come back here to import them."
                  : "No items match your search."
              }
            />
          ) : (
            <ul className="divide-y">
              {filteredSources.map((src) => {
                const checked = selectedIds.has(src.id)
                return (
                  <li key={src.id}>
                    <label
                      className={cn(
                        "flex items-start gap-3 p-3 cursor-pointer hover:bg-accent/50 transition-colors",
                        checked && "bg-brand/5",
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelect(src.id)}
                        className="mt-1 h-4 w-4 accent-brand"
                        aria-label={`Select ${src.name}`}
                      />
                      <div className="w-10 h-10 rounded-md overflow-hidden bg-secondary shrink-0 flex items-center justify-center">
                        {src.image ? (
                          <img src={src.image} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <Package className="w-5 h-5 text-muted-foreground" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="font-medium text-sm truncate">{src.name}</div>
                          <Badge variant="secondary" className="font-normal text-[10px]">
                            {sourceLabelFor(src.sourceType)}
                          </Badge>
                          {!src.available && (
                            <Badge variant="outline" className="text-red-600 border-red-300 text-[10px]">
                              Unavailable
                            </Badge>
                          )}
                        </div>
                        {src.description && (
                          <div className="text-xs text-muted-foreground truncate mt-0.5">
                            {src.description}
                          </div>
                        )}
                        <div className="text-xs text-muted-foreground mt-1">
                          {src.category ? <span>{src.category} · </span> : null}
                          <span className="font-medium text-foreground">{formatPrice(src.price)}</span>
                          {src.unit && <span> /{src.unit}</span>}
                        </div>
                      </div>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between pt-3 border-t">
          <div className="flex items-center gap-3">
            <Switch
              id="imp-publish"
              checked={publishOnImport}
              onCheckedChange={setPublishOnImport}
            />
            <Label htmlFor="imp-publish" className="cursor-pointer text-sm">
              Publish immediately
            </Label>
          </div>
          <div className="flex gap-2">
            <div className="text-xs text-muted-foreground self-center mr-2">
              {selectedIds.size} selected
            </div>
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button
              onClick={handleImport}
              disabled={importing || selectedIds.size === 0}
              className="bg-brand hover:bg-brand/90 text-brand-foreground"
            >
              {importing ? (
                <><RefreshCw className="w-4 h-4 mr-2 animate-spin" /> Importing…</>
              ) : (
                <><Package className="w-4 h-4 mr-2" /> Import {selectedIds.size > 0 ? `(${selectedIds.size})` : ""}</>
              )}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ─── Publish All Card: auto-publish inventory items to ASSET storefront ────
function PublishAllCard({ onPublished }: { onPublished: () => void }) {
  const [publishing, setPublishing] = useState(false)
  const [result, setResult] = useState<{ published: number; skipped: number; total: number; storefrontSlug: string } | null>(null)

  const handlePublishAll = async () => {
    setPublishing(true)
    try {
      const res = await api.post<{ success: boolean; published: number; skipped: number; total: number; storefrontSlug: string }>("/api/v1/asset/publish-all")
      setResult({ published: res.published, skipped: res.skipped, total: res.total, storefrontSlug: res.storefrontSlug })
      toast.success(`Published ${res.published} products to your storefront!`)
      onPublished()
    } catch (err: any) {
      toast.error(err?.message || "Failed to publish")
    } finally {
      setPublishing(false)
    }
  }

  return (
    <Card className="border-brand/30 bg-brand/5">
      <CardContent className="p-4 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
            <Package className="w-5 h-5" />
          </div>
          <div>
            <div className="font-medium">Publish All Inventory to Storefront</div>
            <div className="text-sm text-muted-foreground">
              One-click publish: all your inventory items appear on your ASSET storefront instantly.
              {result && ` Last: ${result.published} published, ${result.skipped} already there.`}
            </div>
          </div>
        </div>
        <Button onClick={handlePublishAll} disabled={publishing} className="bg-brand hover:bg-brand/90">
          {publishing ? "Publishing..." : "Publish All Products"}
        </Button>
      </CardContent>
    </Card>
  )
}
