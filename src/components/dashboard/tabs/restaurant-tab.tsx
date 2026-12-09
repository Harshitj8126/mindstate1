"use client"

import { useEffect, useState } from "react"
import {
  UtensilsCrossed, Calendar, Plus, Trash2, Pencil, Flame, Leaf, Wheat, Soup,
  Users, Clock, Phone, IndianRupee, CheckCircle2, XCircle,
  Star, Coffee, CakeSlice, Drumstick, Ban
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StatCard } from "./stat-card"

// ─── Constants ───────────────────────────────────────────────────────────────
const MENU_CATEGORIES = ["Starters", "Main Course", "Breads", "Desserts", "Beverages"] as const
const ALLERGENS_LIST = ["Nuts", "Dairy", "Gluten", "Soy", "Eggs", "Fish", "Shellfish"]

const CATEGORY_META: Record<string, { icon: any; color: string }> = {
  "Starters": { icon: Soup, color: "bg-amber-100 text-amber-700" },
  "Main Course": { icon: Drumstick, color: "bg-orange-100 text-orange-700" },
  "Breads": { icon: Wheat, color: "bg-yellow-100 text-yellow-700" },
  "Desserts": { icon: CakeSlice, color: "bg-pink-100 text-pink-700" },
  "Beverages": { icon: Coffee, color: "bg-purple-100 text-purple-700" },
}

const RESERVATION_STATUS_COLORS: Record<string, string> = {
  "confirmed": "bg-blue-100 text-blue-700",
  "seated": "bg-green-100 text-green-700",
  "completed": "bg-gray-200 text-gray-700",
  "cancelled": "bg-red-100 text-red-700",
  "no-show": "bg-amber-100 text-amber-700",
}

const RESERVATION_STATUS_LABELS: Record<string, string> = {
  "confirmed": "Confirmed",
  "seated": "Seated",
  "completed": "Completed",
  "cancelled": "Cancelled",
  "no-show": "No-show",
}

const SOURCE_LABELS: Record<string, string> = {
  "ai": "AI Chat",
  "phone": "Phone",
  "walk-in": "Walk-in",
  "website": "Website",
}

// ─── Main Tab Component ──────────────────────────────────────────────────────
export function RestaurantTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [dashboard, setDashboard] = useState<any>(null)
  const [menuItems, setMenuItems] = useState<any[]>([])
  const [reservations, setReservations] = useState<any[]>([])
  const [specials, setSpecials] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  const [menuFilter, setMenuFilter] = useState<string>("all")
  const [menuSearch, setMenuSearch] = useState<string>("")

  const loadAll = () => {
    setLoading(true)
    // Load each independently so one failure doesn't block others
    api.get<any>("/api/v1/restaurant/dashboard").then(setDashboard).catch(() => {})
    api.get<{ items: any[] }>("/api/v1/restaurant/menu").then((m) => {
      setMenuItems(m.items || [])
    }).catch(() => {})
    api.get<{ reservations: any[] }>("/api/v1/restaurant/reservations?upcoming=true").then((r) => {
      setReservations(r.reservations || [])
    }).catch(() => {})
    api.get<{ specials: any[] }>("/api/v1/restaurant/specials").then((s) => {
      setSpecials(s.specials || [])
    }).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAll() }, [])

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading restaurant dashboard…</div>

  const s = dashboard?.summary || {}

  // Filtered menu items
  const filteredMenu = menuItems.filter((it) => {
    if (menuFilter !== "all" && it.category !== menuFilter) return false
    if (menuSearch && !it.name.toLowerCase().includes(menuSearch.toLowerCase())) return false
    return true
  })
  const groupedMenu = MENU_CATEGORIES
    .map((cat) => ({ category: cat, items: filteredMenu.filter((i) => i.category === cat) }))
    .filter((g) => g.items.length > 0)

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-center gap-3">
          <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand text-brand-foreground">
            <UtensilsCrossed className="w-5 h-5" />
          </div>
          <div>
            <div className="font-medium">Restaurant Operations</div>
            <div className="text-sm text-muted-foreground">Manage your menu, track reservations and feature today's specials. The AI chatbot recommends dishes and books tables from WhatsApp chats.</div>
          </div>
        </CardContent>
      </Card>

      {/* Summary cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard label="Menu Items" value={s.totalMenuItems || 0} icon={UtensilsCrossed} accent />
        <StatCard label="Today's Reservations" value={s.todaysReservations || 0} icon={Calendar} />
        <StatCard label="Guests Today" value={s.totalGuestsToday || 0} icon={Users} />
        <StatCard label="Active Specials" value={s.activeSpecials || 0} icon={Star} />
      </div>

      {/* Low stock alert */}
      {s.lowStockAlerts > 0 && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-4 flex items-center gap-3">
            <Ban className="w-5 h-5 text-red-600" />
            <div className="text-sm">
              <span className="font-medium text-red-800">{s.lowStockAlerts} item(s) unavailable</span>
              <span className="text-red-700"> — tap an item in the Menu tab to mark it back as available.</span>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="menu">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="menu"><UtensilsCrossed className="w-4 h-4 mr-2" /> Menu ({menuItems.length})</TabsTrigger>
          <TabsTrigger value="reservations"><Calendar className="w-4 h-4 mr-2" /> Reservations ({reservations.length})</TabsTrigger>
          <TabsTrigger value="specials"><Star className="w-4 h-4 mr-2" /> Daily Specials ({specials.length})</TabsTrigger>
        </TabsList>

        {/* ─── Menu tab ───────────────────────────────────────────────────── */}
        <TabsContent value="menu" className="space-y-4">
          {/* Filter bar */}
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={menuFilter} onValueChange={setMenuFilter}>
              <SelectTrigger className="w-44"><SelectValue placeholder="All categories" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All categories</SelectItem>
                {MENU_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input
              value={menuSearch}
              onChange={(e) => setMenuSearch(e.target.value)}
              placeholder="Search dishes…"
              className="flex-1 max-w-xs"
            />
            <div className="ml-auto">
              <MenuItemDialog onSaved={loadAll} trigger={
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Dish</Button>
              } />
            </div>
          </div>

          {menuItems.length === 0 ? (
            <EmptyState icon={UtensilsCrossed} title="No menu items yet" desc="Add dishes like Paneer Tikka, Butter Chicken, Veg Biryani to your menu so the AI chatbot can recommend them to customers." />
          ) : groupedMenu.length === 0 ? (
            <EmptyState icon={Soup} title="No dishes match your filters" desc="Try a different category or search term." />
          ) : (
            <div className="space-y-6">
              {groupedMenu.map(({ category, items }) => {
                const meta = CATEGORY_META[category] || CATEGORY_META["Main Course"]
                const Icon = meta.icon
                return (
                  <div key={category} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <div className={cn("flex items-center justify-center w-7 h-7 rounded-lg", meta.color)}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <h3 className="font-semibold text-sm">{category}</h3>
                      <Badge variant="secondary" className="text-[10px]">{items.length}</Badge>
                    </div>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {items.map((item) => (
                        <MenuItemCard key={item.id} item={item} onSaved={loadAll} />
                      ))}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>

        {/* ─── Reservations tab ──────────────────────────────────────────── */}
        <TabsContent value="reservations" className="space-y-4">
          <div className="flex justify-end">
            <ReservationDialog onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> New Reservation</Button>
            } />
          </div>
          {reservations.length === 0 ? (
            <EmptyState icon={Calendar} title="No upcoming reservations" desc="Reservations booked via WhatsApp chatbot appear here automatically. Add one manually to get started." />
          ) : (
            <div className="space-y-2">
              {reservations.map((r) => (
                <ReservationCard key={r.id} reservation={r} onSaved={loadAll} />
              ))}
            </div>
          )}
        </TabsContent>

        {/* ─── Daily Specials tab ────────────────────────────────────────── */}
        <TabsContent value="specials" className="space-y-4">
          <div className="flex justify-end">
            <SpecialDialog menuItems={menuItems} onSaved={loadAll} trigger={
              <Button className="bg-brand hover:bg-brand/90 text-brand-foreground"><Plus className="w-4 h-4 mr-2" /> Add Special</Button>
            } />
          </div>
          {specials.length === 0 ? (
            <EmptyState icon={Star} title="No specials today" desc="Highlight signature dishes like 'Chef's Special Paneer Tikka Masala' to drive customer interest today." />
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {specials.map((sp) => (
                <SpecialCard key={sp.id} special={sp} menuItems={menuItems} onSaved={loadAll} />
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}

// ─── Menu Item Card ───────────────────────────────────────────────────────────
function MenuItemCard({ item, onSaved }: { item: any; onSaved: () => void }) {
  const [open, setOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/restaurant/menu/${item.id}`)
      toast.success(`${item.name} removed from menu`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const handleToggleAvailable = async () => {
    try {
      await api.patch(`/api/v1/restaurant/menu/${item.id}`, { isAvailable: !item.isAvailable })
      toast.success(`${item.name} ${!item.isAvailable ? "marked available" : "marked unavailable"}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleToggleSpecial = async () => {
    try {
      await api.patch(`/api/v1/restaurant/menu/${item.id}`, { isSpecial: !item.isSpecial })
      toast.success(`${item.name} ${!item.isSpecial ? "set as today's special" : "removed from specials"}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  return (
    <Card className={cn("hover:border-brand/40 transition-colors", !item.isAvailable && "opacity-60")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Veg / Non-veg marker */}
            <span
              className={cn(
                "inline-flex items-center justify-center w-4 h-4 rounded-sm border-2",
                item.isVeg ? "border-green-600" : "border-red-600"
              )}
              title={item.isVeg ? "Vegetarian" : "Non-vegetarian"}
            >
              {item.isVeg ? <Leaf className="w-2.5 h-2.5 text-green-600" /> : <Drumstick className="w-2.5 h-2.5 text-red-600" />}
            </span>
            <span className="font-medium text-sm">{item.name}</span>
          </div>
          <div className="text-right shrink-0">
            <div className="text-base font-bold flex items-center"><IndianRupee className="w-3 h-3" />{item.price}</div>
          </div>
        </div>

        {item.description && (
          <p className="text-xs text-muted-foreground mb-2 line-clamp-2">{item.description}</p>
        )}

        <div className="flex flex-wrap gap-1 mb-2">
          {item.isJain && <Badge variant="outline" className="text-[9px] text-green-700 border-green-300">Jain</Badge>}
          {item.isVegan && <Badge variant="outline" className="text-[9px] text-green-700 border-green-300">Vegan</Badge>}
          {item.isSpicy && <Badge variant="outline" className="text-[9px] text-red-700 border-red-300"><Flame className="w-2.5 h-2.5 mr-0.5" />Spicy</Badge>}
          {item.isSpecial && <Badge variant="outline" className="text-[9px] text-amber-700 border-amber-300"><Star className="w-2.5 h-2.5 mr-0.5" />Special</Badge>}
          {!item.isAvailable && <Badge variant="outline" className="text-[9px] text-red-700 border-red-300">Unavailable</Badge>}
        </div>

        <div className="flex items-center justify-between gap-1 pt-2 border-t">
          <div className="flex items-center gap-1 text-xs text-muted-foreground">
            <Clock className="w-3 h-3" />
            <span>{item.prepTime || 15} min</span>
          </div>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={handleToggleAvailable} title="Toggle availability">
              {item.isAvailable ? <CheckCircle2 className="w-3.5 h-3.5 text-green-600" /> : <XCircle className="w-3.5 h-3.5 text-red-600" />}
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={handleToggleSpecial} title="Toggle today's special">
              <Star className={cn("w-3.5 h-3.5", item.isSpecial ? "text-amber-500 fill-amber-500" : "text-muted-foreground")} />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setOpen(true)} title="Edit dish">
              <Pencil className="w-3.5 h-3.5" />
            </Button>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600" onClick={handleDelete} disabled={deleting} title="Delete dish">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>

      <MenuItemDialog
        open={open}
        onOpenChange={setOpen}
        item={item}
        onSaved={() => { setOpen(false); onSaved() }}
      />
    </Card>
  )
}

// ─── Menu Item Dialog (add/edit) ─────────────────────────────────────────────
function MenuItemDialog({
  open, onOpenChange, item, onSaved, trigger,
}: {
  open?: boolean
  onOpenChange?: (o: boolean) => void
  item?: any
  onSaved: () => void
  trigger?: React.ReactNode
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = open !== undefined
  const isOpen = isControlled ? open : internalOpen
  const setOpen = (v: boolean) => isControlled ? onOpenChange?.(v) : setInternalOpen(v)

  const [form, setForm] = useState({
    name: "", category: "Main Course", description: "", price: 0,
    isVeg: true, isJain: false, isVegan: false, isSpicy: false,
    isAvailable: true, isSpecial: false, allergens: "", prepTime: 15,
  })
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (item) {
      setForm({
        name: item.name || "",
        category: item.category || "Main Course",
        description: item.description || "",
        price: item.price || 0,
        isVeg: item.isVeg ?? true,
        isJain: item.isJain ?? false,
        isVegan: item.isVegan ?? false,
        isSpicy: item.isSpicy ?? false,
        isAvailable: item.isAvailable ?? true,
        isSpecial: item.isSpecial ?? false,
        allergens: item.allergens || "",
        prepTime: item.prepTime || 15,
      })
      try {
        setSelectedAllergens(item.allergens ? JSON.parse(item.allergens) : [])
      } catch {
        setSelectedAllergens([])
      }
    } else {
      setForm({
        name: "", category: "Main Course", description: "", price: 0,
        isVeg: true, isJain: false, isVegan: false, isSpicy: false,
        isAvailable: true, isSpecial: false, allergens: "", prepTime: 15,
      })
      setSelectedAllergens([])
    }
  }, [item, isOpen])

  const handleSave = async () => {
    if (!form.name || !form.price) {
      toast.error("Name and price are required")
      return
    }
    setSaving(true)
    const payload = { ...form, allergens: JSON.stringify(selectedAllergens) }
    try {
      if (item) {
        await api.patch(`/api/v1/restaurant/menu/${item.id}`, payload)
        toast.success(`${form.name} updated!`)
      } else {
        await api.post("/api/v1/restaurant/menu", payload)
        toast.success(`${form.name} added to menu!`)
      }
      setOpen(false)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{item ? "Edit Dish" : "Add Dish to Menu"}</DialogTitle>
          <DialogDescription>{item ? "Update details for this menu item." : "Add a dish like Paneer Tikka, Butter Chicken, or Veg Biryani to your menu."}</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Dish Name *</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Paneer Tikka Masala" />
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {MENU_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Price (₹) *</Label>
            <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} placeholder="280" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="Marinated paneer cubes grilled in tandoor and tossed in creamy tomato gravy." />
          </div>
          <div className="space-y-1.5">
            <Label>Prep Time (min)</Label>
            <Input type="number" value={form.prepTime} onChange={(e) => setForm({ ...form, prepTime: parseInt(e.target.value) || 15 })} placeholder="20" />
          </div>
          <div className="space-y-1.5">
            <Label>Dietary</Label>
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isVeg} onCheckedChange={(v) => setForm({ ...form, isVeg: v })} />
                <span className="flex items-center gap-1"><Leaf className="w-3 h-3 text-green-600" /> Vegetarian</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isJain} onCheckedChange={(v) => setForm({ ...form, isJain: v })} />
                <span>Jain (no onion-garlic)</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isVegan} onCheckedChange={(v) => setForm({ ...form, isVegan: v })} />
                <span>Vegan</span>
              </label>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Availability & Features</Label>
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isSpicy} onCheckedChange={(v) => setForm({ ...form, isSpicy: v })} />
                <span className="flex items-center gap-1"><Flame className="w-3 h-3 text-red-600" /> Spicy</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isAvailable} onCheckedChange={(v) => setForm({ ...form, isAvailable: v })} />
                <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-green-600" /> Available</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isSpecial} onCheckedChange={(v) => setForm({ ...form, isSpecial: v })} />
                <span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" /> Today's Special</span>
              </label>
            </div>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Allergens</Label>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS_LIST.map((a) => {
                const selected = selectedAllergens.includes(a)
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => setSelectedAllergens(selected ? selectedAllergens.filter((x) => x !== a) : [...selectedAllergens, a])}
                    className={cn("px-2.5 py-1 rounded-full text-xs border", selected ? "bg-brand text-brand-foreground border-brand" : "bg-background border-border")}
                  >
                    {a}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : item ? "Update Dish" : "Add to Menu"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Reservation Card ────────────────────────────────────────────────────────
function ReservationCard({ reservation, onSaved }: { reservation: any; onSaved: () => void }) {
  const [updating, setUpdating] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const schedDate = new Date(reservation.scheduledAt)
  const isToday = schedDate.toDateString() === new Date().toDateString()
  const isPast = schedDate < new Date()

  const updateStatus = async (status: string) => {
    setUpdating(true)
    try {
      await api.patch(`/api/v1/restaurant/reservations/${reservation.id}`, { status })
      toast.success(`Reservation ${status}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUpdating(false)
    }
  }

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/restaurant/reservations/${reservation.id}`)
      toast.success("Reservation deleted")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <Card className="hover:border-brand/40 transition-colors">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className={cn(
              "flex items-center justify-center w-10 h-10 rounded-full shrink-0",
              reservation.status === "seated" ? "bg-green-100 text-green-700" :
              reservation.status === "cancelled" ? "bg-red-100 text-red-700" :
              reservation.status === "completed" ? "bg-gray-200 text-gray-700" :
              reservation.status === "no-show" ? "bg-amber-100 text-amber-700" :
              "bg-brand/10 text-brand"
            )}>
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-medium text-sm">{reservation.customerName}</span>
                <Badge className={cn(RESERVATION_STATUS_COLORS[reservation.status] || "bg-gray-100", "text-[10px]")}>
                  {RESERVATION_STATUS_LABELS[reservation.status] || reservation.status}
                </Badge>
                <Badge variant="outline" className="text-[10px]">{reservation.partySize} pax</Badge>
                {reservation.tableNumber && <Badge variant="outline" className="text-[10px]">Table {reservation.tableNumber}</Badge>}
                {reservation.source && <Badge variant="secondary" className="text-[10px]">{SOURCE_LABELS[reservation.source] || reservation.source}</Badge>}
                {isToday && <Badge className="bg-brand/10 text-brand text-[10px]">Today</Badge>}
              </div>
              <div className="text-xs text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                <span className="flex items-center gap-1"><Phone className="w-3 h-3" />{reservation.customerPhone}</span>
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{schedDate.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span>
                <span>· {reservation.duration} min</span>
              </div>
              {reservation.notes && (
                <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1.5">
                  <span className="font-medium">Note:</span> {reservation.notes}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {reservation.status === "confirmed" && !isPast && (
              <Button size="sm" variant="outline" className="h-7" disabled={updating} onClick={() => updateStatus("seated")}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Seat
              </Button>
            )}
            {reservation.status === "seated" && (
              <Button size="sm" variant="outline" className="h-7" disabled={updating} onClick={() => updateStatus("completed")}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Complete
              </Button>
            )}
            {reservation.status !== "cancelled" && reservation.status !== "completed" && (
              <Button size="sm" variant="outline" className="h-7 text-red-600" disabled={updating} onClick={() => updateStatus("cancelled")}>
                <XCircle className="w-3.5 h-3.5" />
              </Button>
            )}
            <Button size="sm" variant="ghost" className="h-7 text-red-600" disabled={deleting} onClick={handleDelete} title="Delete reservation">
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Reservation Dialog (create) ─────────────────────────────────────────────
function ReservationDialog({ onSaved, trigger }: { onSaved: () => void; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({
    customerName: "", customerPhone: "", partySize: 2, tableNumber: "",
    scheduledAt: "", duration: 90, notes: "", source: "phone",
  })
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!form.customerName || !form.customerPhone || !form.scheduledAt) {
      toast.error("Name, phone and scheduled time are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/restaurant/reservations", form)
      toast.success("Reservation booked!")
      setOpen(false)
      setForm({ customerName: "", customerPhone: "", partySize: 2, tableNumber: "", scheduledAt: "", duration: 90, notes: "", source: "phone" })
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  // Default scheduledAt = tonight 7:30 PM
  useEffect(() => {
    if (open && !form.scheduledAt) {
      const d = new Date()
      d.setDate(d.getDate() + (d.getHours() >= 19 ? 1 : 0))
      d.setHours(19, 30, 0, 0)
      // Format as local input value
      const pad = (n: number) => String(n).padStart(2, "0")
      const local = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
      setForm((f) => ({ ...f, scheduledAt: local }))
    }
  }, [open])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New Reservation</DialogTitle>
          <DialogDescription>Manually add a table booking. Reservations can also be auto-captured from WhatsApp chats.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5">
            <Label>Customer Name *</Label>
            <Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} placeholder="Rahul Sharma" />
          </div>
          <div className="space-y-1.5">
            <Label>Phone *</Label>
            <Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} placeholder="+91 9876543210" />
          </div>
          <div className="space-y-1.5">
            <Label>Party Size *</Label>
            <Input type="number" min={1} value={form.partySize} onChange={(e) => setForm({ ...form, partySize: parseInt(e.target.value) || 1 })} placeholder="4" />
          </div>
          <div className="space-y-1.5">
            <Label>Table Number</Label>
            <Input value={form.tableNumber} onChange={(e) => setForm({ ...form, tableNumber: e.target.value })} placeholder="T-7" />
          </div>
          <div className="space-y-1.5">
            <Label>Scheduled At *</Label>
            <Input type="datetime-local" value={form.scheduledAt} onChange={(e) => setForm({ ...form, scheduledAt: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Duration (min)</Label>
            <Input type="number" min={15} step={15} value={form.duration} onChange={(e) => setForm({ ...form, duration: parseInt(e.target.value) || 90 })} placeholder="90" />
          </div>
          <div className="space-y-1.5">
            <Label>Source</Label>
            <Select value={form.source} onValueChange={(v) => setForm({ ...form, source: v })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="phone">Phone</SelectItem>
                <SelectItem value="walk-in">Walk-in</SelectItem>
                <SelectItem value="ai">AI Chat</SelectItem>
                <SelectItem value="website">Website</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Special Requests</Label>
            <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} placeholder="Birthday celebration — need cake & candle. Window-side preferred. High chair required." />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Booking…" : "Book Reservation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Special Card ────────────────────────────────────────────────────────────
function SpecialCard({ special, menuItems, onSaved }: { special: any; menuItems: any[]; onSaved: () => void }) {
  const [deleting, setDeleting] = useState(false)
  const [toggling, setToggling] = useState(false)

  const menuItem = special.menuItemId ? menuItems.find((m) => m.id === special.menuItemId) : null

  const handleDelete = async () => {
    setDeleting(true)
    try {
      await api.delete(`/api/v1/restaurant/specials/${special.id}`)
      toast.success("Special removed")
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setDeleting(false)
    }
  }

  const handleToggle = async () => {
    setToggling(true)
    try {
      await api.patch(`/api/v1/restaurant/specials/${special.id}`, { isActive: !special.isActive })
      toast.success(`${special.specialName} ${!special.isActive ? "activated" : "deactivated"}`)
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setToggling(false)
    }
  }

  const dateStr = new Date(special.availableDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" })

  return (
    <Card className={cn("hover:border-brand/40 transition-colors", !special.isActive && "opacity-60")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-2 mb-2">
          <Badge variant="outline" className="text-[9px] text-amber-700 border-amber-300">
            <Star className="w-2.5 h-2.5 mr-0.5 fill-amber-500 text-amber-500" /> Special
          </Badge>
          <div className="text-right shrink-0">
            <div className="text-base font-bold flex items-center justify-end"><IndianRupee className="w-3 h-3" />{special.price}</div>
          </div>
        </div>
        <div className="font-medium text-sm mb-1">{special.specialName}</div>
        {special.description && (
          <p className="text-xs text-muted-foreground mb-2 line-clamp-2">{special.description}</p>
        )}
        <div className="flex flex-wrap gap-1 mb-2">
          {special.isLunch && <Badge variant="secondary" className="text-[9px]"><Coffee className="w-2.5 h-2.5 mr-0.5" />Lunch</Badge>}
          {special.isDinner && <Badge variant="secondary" className="text-[9px]"><UtensilsCrossed className="w-2.5 h-2.5 mr-0.5" />Dinner</Badge>}
          <Badge variant="outline" className="text-[9px]"><Calendar className="w-2.5 h-2.5 mr-0.5" />{dateStr}</Badge>
          {menuItem && (
            <Badge variant="outline" className="text-[9px]">
              {menuItem.isVeg ? <Leaf className="w-2.5 h-2.5 mr-0.5 text-green-600" /> : <Drumstick className="w-2.5 h-2.5 mr-0.5 text-red-600" />}
              {menuItem.name}
            </Badge>
          )}
        </div>
        <div className="flex items-center justify-between gap-1 pt-2 border-t">
          <div className="flex items-center gap-2">
            <Switch checked={special.isActive} onCheckedChange={handleToggle} disabled={toggling} />
            <span className="text-xs text-muted-foreground">{special.isActive ? "Active" : "Inactive"}</span>
          </div>
          <Button size="sm" variant="ghost" className="h-7 px-2 text-red-600" onClick={handleDelete} disabled={deleting} title="Remove special">
            <Trash2 className="w-3.5 h-3.5" />
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ─── Special Dialog (create) ─────────────────────────────────────────────────
function SpecialDialog({ menuItems, onSaved, trigger }: { menuItems: any[]; onSaved: () => void; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  const todayLocal = (() => {
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  })()
  const [form, setForm] = useState({
    menuItemId: "", specialName: "", description: "", price: 0,
    availableDate: todayLocal, isLunch: false, isDinner: true, isActive: true,
  })
  const [saving, setSaving] = useState(false)

  // When user picks a menu item, autofill name & price
  const handleSelectMenu = (id: string) => {
    if (!id) {
      setForm({ ...form, menuItemId: "" })
      return
    }
    const mi = menuItems.find((m) => m.id === id)
    setForm({
      ...form,
      menuItemId: id,
      specialName: mi ? `Chef's Special — ${mi.name}` : form.specialName,
      price: mi ? mi.price : form.price,
    })
  }

  const handleSave = async () => {
    if (!form.specialName || !form.price) {
      toast.error("Name and price are required")
      return
    }
    setSaving(true)
    try {
      await api.post("/api/v1/restaurant/specials", {
        ...form,
        menuItemId: form.menuItemId || null,
      })
      toast.success("Special added!")
      setOpen(false)
      setForm({
        menuItemId: "", specialName: "", description: "", price: 0,
        availableDate: todayLocal, isLunch: false, isDinner: true, isActive: true,
      })
      onSaved()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add Daily Special</DialogTitle>
          <DialogDescription>Highlight signature dishes or limited-time offers for today's menu.</DialogDescription>
        </DialogHeader>
        <div className="grid sm:grid-cols-2 gap-3 py-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Link to Menu Item (optional)</Label>
            <Select value={form.menuItemId} onValueChange={handleSelectMenu}>
              <SelectTrigger><SelectValue placeholder="None — create standalone special" /></SelectTrigger>
              <SelectContent>
                {menuItems.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name} · {m.category} · ₹{m.price}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Special Name *</Label>
            <Input value={form.specialName} onChange={(e) => setForm({ ...form, specialName: e.target.value })} placeholder="Chef's Special — Paneer Lababdar" />
          </div>
          <div className="space-y-1.5">
            <Label>Price (₹) *</Label>
            <Input type="number" value={form.price} onChange={(e) => setForm({ ...form, price: parseFloat(e.target.value) || 0 })} placeholder="320" />
          </div>
          <div className="space-y-1.5">
            <Label>Available Date</Label>
            <Input type="date" value={form.availableDate} onChange={(e) => setForm({ ...form, availableDate: e.target.value })} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Description</Label>
            <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} placeholder="Soft paneer cubes in a rich creamy gravy with cashew and saffron. Served with butter naan." />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Meal Slot</Label>
            <div className="flex items-center gap-6 pt-1">
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isLunch} onCheckedChange={(v) => setForm({ ...form, isLunch: v })} />
                <span className="flex items-center gap-1"><Coffee className="w-3.5 h-3.5" /> Lunch</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isDinner} onCheckedChange={(v) => setForm({ ...form, isDinner: v })} />
                <span className="flex items-center gap-1"><UtensilsCrossed className="w-3.5 h-3.5" /> Dinner</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} />
                <span className="flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-green-600" /> Active</span>
              </label>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Add Special"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Empty State ─────────────────────────────────────────────────────────────
function EmptyState({ icon: Icon, title, desc }: { icon: any; title: string; desc: string }) {
  return (
    <div className="text-center py-12">
      <Icon className="w-12 h-12 mx-auto text-muted-foreground/50 mb-3" />
      <div className="font-medium text-sm mb-1">{title}</div>
      <div className="text-sm text-muted-foreground max-w-md mx-auto">{desc}</div>
    </div>
  )
}
