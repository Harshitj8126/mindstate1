"use client"

import { useEffect, useMemo, useState } from "react"
import {
  Store, Phone, MessageSquare, MapPin, Clock, Eye, Search,
  Send, ImageIcon, ChevronRight, CheckCircle2,
  Sparkles, Tag,
  ChevronDown, ChevronUp, ShieldCheck, AlertTriangle, XCircle,
  Minus, Plus, Trash2, Truck, Loader2, ShoppingCart,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog"
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter,
} from "@/components/ui/sheet"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Separator } from "@/components/ui/separator"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { StorefrontAiChat } from "./storefront-ai-chat"

// ─── Public types (mirror of the server page types) ──────────────────────────
export interface PublicListing {
  id: string
  title: string
  description: string | null
  category: string | null
  price: number
  currency: string
  unit: string | null
  images: string | null
  tags: string | null
  viewCount: number
  inquiryCount: number
  // ─── Phase 1A — Commerce fields ────────────────────────────────────────────
  mrp?: number | null
  sellingPrice?: number | null
  discountPct?: number | null
  discountAmount?: number | null
  hsnCode?: string | null
  gstRate?: number | null
  quantityInStock?: number | null
  unitOfMeasure?: string | null
  countryOfOrigin?: string | null
  refundPolicyId?: string | null
}

export interface PublicStorefront {
  id: string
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
  viewCount: number
}

// ─── Phase 1A — Refund policy + grievance officer (public, no auth) ──────────
interface RefundPolicyPublic {
  policy?: {
    id: string
    name: string
    archetype: string // return_full | replacement_only | no_refund | return_partial | store_credit | non_refundable_service
    returnWindowDays: number
    restockingFeePct: number
    description: string | null
  }
  policyName?: string
  policyDescription?: string | null
  isReturnable?: boolean
  returnWindowDays?: number
  restockingFeePct?: number
}

interface GrievanceOfficerPublic {
  id: string
  name: string
  email: string
  phone: string
  designation: string | null
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function parseImages(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter((u) => typeof u === "string")
  } catch {}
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

function formatPrice(price: number, currency = "INR"): string {
  const symbol = currency === "INR" ? "₹" : currency === "USD" ? "$" : `${currency} `
  return `${symbol}${Number(price || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
}

function sanitizePhone(phone: string): string {
  return phone.replace(/[^0-9]/g, "")
}

// ─── Main client component ────────────────────────────────────────────────────
export function StorefrontPageClient({
  storefront,
  listings,
}: {
  storefront: PublicStorefront
  listings: PublicListing[]
}) {
  const [search, setSearch] = useState("")
  const [debouncedSearch, setDebouncedSearch] = useState("")
  const [selectedCategory, setSelectedCategory] = useState<string>("all")
  const [inquiryTarget, setInquiryTarget] = useState<PublicListing | null>(null)
  const [cart, setCart] = useState<Record<string, number>>({}) // listingId → quantity
  const [detailListing, setDetailListing] = useState<PublicListing | null>(null)
  const [imagesLoaded, setImagesLoaded] = useState<Record<string, boolean>>({})
  // ─── Phase 1A — Grievance officer (fetched once for the footer) ───────────
  const [grievanceOfficer, setGrievanceOfficer] = useState<GrievanceOfficerPublic | null>(null)

  // ─── Consumer identity (dev mode — persisted in localStorage) ─────────────
  // The marketplace APIs (cart, checkout, OTP) all gate on the `x-consumer-id`
  // header. In dev mode we generate a stable temp ID per browser so the cart +
  // orders survive refreshes. Replace with Firebase ID token in production.
  const [consumerId] = useState(() => {
    if (typeof window !== "undefined") {
      let id = localStorage.getItem("asset_consumer_id")
      if (!id) {
        id = "temp_" + Math.random().toString(36).substring(2, 15)
        localStorage.setItem("asset_consumer_id", id)
      }
      return id
    }
    return ""
  })

  // ─── Cart Drawer (slide-up sheet) + checkout flow state ───────────────────
  const [showCart, setShowCart] = useState(false)
  const [cartName, setCartName] = useState("")
  const [cartPhone, setCartPhone] = useState("")
  const [paymentMethod, setPaymentMethod] = useState<"upi" | "cod">("upi")
  const [deliveryMode, setDeliveryMode] = useState<"porter_delivery" | "click_collect">("porter_delivery")
  const [placingOrder, setPlacingOrder] = useState(false)
  // COD OTP step (only used for COD orders after /checkout returns orderId)
  const [otpStep, setOtpStep] = useState(false)
  const [otpValue, setOtpValue] = useState("")
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null)
  const [pendingOrderNumber, setPendingOrderNumber] = useState<string>("")
  // Final success state — show confirmation panel before the drawer closes
  const [orderSuccess, setOrderSuccess] = useState<{ orderNumber: string } | null>(null)

  // Debounced search (Phase 5)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  // Bump the storefront view counter once on first mount.
  useEffect(() => {
    fetch(`/api/v1/public/asset/storefront/${storefront.slug}`, {
      method: "GET",
    }).catch(() => {})
    // ─── Phase 1A — fetch the grievance officer for the storefront footer ──
    fetch(`/api/v1/grievance-officer/${storefront.slug}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.officer) setGrievanceOfficer(data.officer)
      })
      .catch(() => {})
  }, [])

  // Categories derived from listings (for the filter pills)
  const categories = useMemo(() => {
    const set = new Set<string>()
    listings.forEach((l) => {
      if (l.category) set.add(l.category)
    })
    return Array.from(set).sort()
  }, [listings])

  const filteredListings = useMemo(() => {
    let items = listings
    if (selectedCategory !== "all") {
      items = items.filter((l) => l.category === selectedCategory)
    }
    const q = debouncedSearch.trim().toLowerCase()
    if (q) {
      items = items.filter((l) =>
        l.title.toLowerCase().includes(q) ||
        (l.description || "").toLowerCase().includes(q) ||
        (l.category || "").toLowerCase().includes(q),
      )
    }
    return items
  }, [listings, debouncedSearch, selectedCategory])

  const phone = storefront.phone ? sanitizePhone(storefront.phone) : null

  const cartCount = Object.values(cart).reduce((sum, qty) => sum + qty, 0)

  const addToCart = (listingId: string) => {
    setCart((prev) => ({ ...prev, [listingId]: (prev[listingId] || 0) + 1 }))
  }
  const removeFromCart = (listingId: string) => {
    setCart((prev) => {
      const newCart = { ...prev }
      const current = newCart[listingId] || 0
      if (current <= 1) {
        delete newCart[listingId]
      } else {
        newCart[listingId] = current - 1
      }
      return newCart
    })
  }
  const deleteFromCart = (listingId: string) => {
    setCart((prev) => {
      const newCart = { ...prev }
      delete newCart[listingId]
      return newCart
    })
  }
  const setQtyInCart = (listingId: string, qty: number) => {
    setCart((prev) => {
      if (qty <= 0) {
        const newCart = { ...prev }
        delete newCart[listingId]
        return newCart
      }
      return { ...prev, [listingId]: qty }
    })
  }

  // ─── Cart line items (resolved with listing metadata) ──────────────────────
  // Uses sellingPrice (with fallback to legacy price) so the cart total reflects
  // the same effective price the consumer sees on the listing card + detail sheet.
  const cartItems = useMemo(() => {
    return Object.entries(cart)
      .map(([listingId, qty]) => {
        const listing = listings.find((l) => l.id === listingId)
        if (!listing) return null
        const effectiveSellingPrice =
          listing.sellingPrice && listing.sellingPrice > 0
            ? listing.sellingPrice
            : listing.price
        return {
          listing,
          quantity: qty,
          unitPrice: effectiveSellingPrice,
          lineTotal: effectiveSellingPrice * qty,
        }
      })
      .filter(
        (x): x is {
          listing: PublicListing
          quantity: number
          unitPrice: number
          lineTotal: number
        } => x !== null,
      )
  }, [cart, listings])

  const cartSubtotal = cartItems.reduce((sum, item) => sum + item.lineTotal, 0)
  // GST estimate (per-line, exclusive-of-tax estimate for UI display only).
  const cartGst = cartItems.reduce((sum, item) => {
    const rate = item.listing.gstRate ?? 0
    return sum + (item.lineTotal * rate) / 100
  }, 0)
  const hasGst = cartItems.some((item) => (item.listing.gstRate ?? 0) > 0)
  const deliveryFee = deliveryMode === "porter_delivery" ? 30 : 0
  const grandTotal = cartSubtotal + (hasGst ? cartGst : 0) + deliveryFee

  // ─── Cart Drawer open/close handler ────────────────────────────────────────
  // Resets transient checkout state (OTP step / success panel) when the drawer
  // is closed so reopening starts fresh.
  const handleCartOpenChange = (open: boolean) => {
    setShowCart(open)
    if (!open && (orderSuccess || otpStep)) {
      setOrderSuccess(null)
      setOtpStep(false)
      setOtpValue("")
      setPendingOrderId(null)
      setPendingOrderNumber("")
      setPlacingOrder(false)
    }
  }

  // ─── Place Order — initiates checkout + routes to Razorpay or COD OTP ─────
  const handlePlaceOrder = async () => {
    if (!cartName.trim()) {
      toast.error("Please enter your name")
      return
    }
    if (!cartPhone.trim()) {
      toast.error("Please enter your phone number")
      return
    }
    if (cartItems.length === 0) {
      toast.error("Your cart is empty")
      return
    }
    setPlacingOrder(true)
    try {
      // Build the items list (validation + sync to server-side cart).
      // We only push items that have a matching listing (defensive — guards
      // against stale localStorage cart entries that reference deleted listings).
      const items = cartItems.map((entry) => ({
        listingId: entry.listing.id,
        quantity: entry.quantity,
      }))

      // 1. Create a fresh server-side cart (POST /cart) so any prior stale cart
      //    for this consumer is expired — this guarantees the cart we add to
      //    matches the local UI exactly.
      const cartRes = await fetch("/api/v1/asset/consumer/cart", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-consumer-id": consumerId,
        },
        body: JSON.stringify({ storefrontId: storefront.id }),
      })
      if (!cartRes.ok) {
        const data = await cartRes.json().catch(() => ({}))
        throw new Error(data.error || `Failed to create cart (${cartRes.status})`)
      }

      // 2. Push every cart line into the server-side cart.
      for (const item of items) {
        const addRes = await fetch("/api/v1/asset/consumer/cart/items", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-consumer-id": consumerId,
          },
          body: JSON.stringify({
            listingId: item.listingId,
            quantity: item.quantity,
          }),
        })
        if (!addRes.ok) {
          const data = await addRes.json().catch(() => ({}))
          throw new Error(data.error || `Failed to add item to cart (${addRes.status})`)
        }
      }

      // 3. Initiate checkout — creates the MarketplaceOrder + (for UPI) a
      //    Razorpay order, or (for COD) flags codOtpRequired.
      const checkoutRes = await fetch("/api/v1/asset/consumer/cart/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-consumer-id": consumerId,
        },
        body: JSON.stringify({
          idempotencyKey: crypto.randomUUID(),
          deliveryMode,
          deliveryAddress: {
            name: cartName.trim(),
            phone: cartPhone.trim(),
            line1: "",
            city: storefront.city || "",
            state: "",
            pincode: "",
          },
          paymentMethod,
        }),
      })
      const result = await checkoutRes.json().catch(() => ({}))
      if (!checkoutRes.ok || result.error) {
        throw new Error(result.error || `Checkout failed (${checkoutRes.status})`)
      }

      // 4a. Razorpay flow — load the SDK, open the checkout modal, verify the
      //     signature server-side on success.
      if (result.razorpayOrderId) {
        const loadRazorpay = () =>
          new Promise<void>((resolve, reject) => {
            const w = window as { Razorpay?: unknown }
            if (w.Razorpay) return resolve()
            const script = document.createElement("script")
            script.src = "https://checkout.razorpay.com/v1/checkout.js"
            script.onload = () => resolve()
            script.onerror = () => reject(new Error("Failed to load Razorpay SDK"))
            document.body.appendChild(script)
          })
        await loadRazorpay()
        const w = window as { Razorpay?: any }
        if (!w.Razorpay) {
          throw new Error("Razorpay SDK not available")
        }
        const rzp = new w.Razorpay({
          key: result.razorpayKey,
          amount: result.razorpayAmount,
          currency: "INR",
          name: storefront.name,
          description: "ASSET Order",
          order_id: result.razorpayOrderId,
          prefill: { name: cartName.trim(), contact: cartPhone.trim() },
          handler: async (paymentResponse: any) => {
            try {
              const verifyRes = await fetch(
                `/api/v1/asset/consumer/orders/${result.orderId}/confirm-payment`,
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "x-consumer-id": consumerId,
                  },
                  body: JSON.stringify({
                    razorpayPaymentId: paymentResponse.razorpay_payment_id,
                    razorpaySignature: paymentResponse.razorpay_signature,
                  }),
                },
              )
              const verifyData = await verifyRes.json().catch(() => ({}))
              if (!verifyRes.ok || verifyData.error) {
                throw new Error(verifyData.error || "Payment verification failed")
              }
              toast.success("Order placed successfully!")
              setOrderSuccess({ orderNumber: result.orderNumber || verifyData.orderNumber || "" })
              setCart({})
              setOtpStep(false)
              setOtpValue("")
              setPendingOrderId(null)
              setPendingOrderNumber("")
              setPlacingOrder(false)
            } catch (err: any) {
              toast.error(err.message || "Payment verification failed")
              setPlacingOrder(false)
            }
          },
          modal: {
            ondismiss: () => {
              toast.info("Payment cancelled")
              setPlacingOrder(false)
            },
          },
        })
        rzp.on("payment.failed", (resp: any) => {
          toast.error(resp?.error?.description || "Payment failed")
          setPlacingOrder(false)
        })
        rzp.open()
        return
      }

      // 4b. COD flow — request OTP, then show the OTP input step inside the
      //     cart drawer. The consumer enters the OTP they received via SMS +
      //     we verify it via /cod-verify to confirm the order.
      if (paymentMethod === "cod" || result.codOtpRequired) {
        const otpRes = await fetch(
          `/api/v1/asset/consumer/orders/${result.orderId}/cod-otp`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-consumer-id": consumerId,
            },
          },
        )
        const otpData = await otpRes.json().catch(() => ({}))
        if (!otpRes.ok || otpData.error) {
          throw new Error(otpData.error || "Failed to send OTP")
        }
        setPendingOrderId(result.orderId)
        setPendingOrderNumber(result.orderNumber || "")
        setOtpStep(true)
        setPlacingOrder(false)
        toast.success("OTP sent to your phone. Please verify to confirm the order.")
        return
      }

      // 4c. Fallback — checkout returned a confirmed order without Razorpay or
      //     COD (e.g. zero-amount order or server-side dev mode).
      toast.success("Order placed successfully!")
      setOrderSuccess({ orderNumber: result.orderNumber || "" })
      setCart({})
      setPlacingOrder(false)
    } catch (err: any) {
      toast.error(err.message || "Checkout failed")
      setPlacingOrder(false)
    }
  }

  // ─── Verify COD OTP — confirms the pending order after the consumer enters
  //     the OTP they received via SMS.
  const handleVerifyOtp = async () => {
    if (!otpValue.trim()) {
      toast.error("Please enter the OTP")
      return
    }
    if (!pendingOrderId) {
      toast.error("No pending order. Please try again.")
      return
    }
    setPlacingOrder(true)
    try {
      const verifyRes = await fetch(
        `/api/v1/asset/consumer/orders/${pendingOrderId}/cod-verify`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-consumer-id": consumerId,
          },
          body: JSON.stringify({ otp: otpValue.trim() }),
        },
      )
      const verifyData = await verifyRes.json().catch(() => ({}))
      if (!verifyRes.ok || verifyData.error) {
        throw new Error(verifyData.error || "OTP verification failed")
      }
      toast.success("Order confirmed!")
      setOrderSuccess({ orderNumber: pendingOrderNumber })
      setCart({})
      setOtpStep(false)
      setOtpValue("")
      setPendingOrderId(null)
      setPendingOrderNumber("")
      setPlacingOrder(false)
    } catch (err: any) {
      toast.error(err.message || "OTP verification failed")
      setPlacingOrder(false)
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-background via-background to-brand/5">
      {/* ─── Hero / header ─────────────────────────────────────────────────── */}
      <header className="relative">
        {storefront.heroImage ? (
          <div className="relative h-48 sm:h-64 md:h-80 w-full overflow-hidden">
            <div
              className="absolute inset-0 bg-cover bg-center"
              style={{ backgroundImage: `url(${storefront.heroImage})` }}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-black/30 via-black/20 to-black/60" />
          </div>
        ) : (
          <div className="h-32 sm:h-40 bg-gradient-to-br from-brand/30 via-brand-muted/40 to-background" />
        )}

        {/* Header content (overlaid on top of hero) */}
        <div className="relative container mx-auto max-w-6xl px-4 -mt-16 sm:-mt-20">
          <div className="flex flex-col sm:flex-row gap-4 sm:items-end">
            <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-2xl overflow-hidden bg-white dark:bg-secondary border-4 border-background shadow-lg shrink-0 flex items-center justify-center -ml-1">
              {storefront.logo ? (
                <img
                  src={storefront.logo}
                  alt={`${storefront.name} logo`}
                  className="w-full h-full object-cover"
                />
              ) : (
                <Store className="w-10 h-10 sm:w-14 sm:h-14 text-brand" />
              )}
            </div>
            <div className="flex-1 min-w-0 pb-2">
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-foreground drop-shadow-sm">
                {storefront.name}
              </h1>
              {storefront.tagline && (
                <p className="text-sm sm:text-base text-muted-foreground mt-1 line-clamp-2">
                  {storefront.tagline}
                </p>
              )}
            </div>
            <div className="hidden sm:flex flex-col items-end gap-2 pb-2">
              <Badge className="bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700">
                <Sparkles className="w-3 h-3 mr-1" /> Verified
              </Badge>
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <Eye className="w-3.5 h-3.5" />
                {storefront.viewCount.toLocaleString("en-IN")} views
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* ─── Contact / info bar ────────────────────────────────────────────── */}
      <section className="container mx-auto max-w-6xl px-4 mt-6">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <InfoTile
            icon={<MapPin className="w-4 h-4" />}
            label="Address"
            value={
              [storefront.address, storefront.city].filter(Boolean).join(", ") || "—"
            }
          />
          <InfoTile
            icon={<Phone className="w-4 h-4" />}
            label="Phone"
            value={storefront.phone || "—"}
            href={phone ? `tel:${phone}` : undefined}
          />
          <InfoTile
            icon={<Clock className="w-4 h-4" />}
            label="Hours"
            value={storefront.hours || "—"}
          />
          <InfoTile
            icon={<MessageSquare className="w-4 h-4" />}
            label="WhatsApp"
            value={phone ? "Chat with us" : "—"}
            href={phone ? `https://wa.me/${phone}` : undefined}
            external
          />
        </div>

        {/* About */}
        {storefront.about && (
          <div className="mt-6 rounded-xl border bg-card p-4 sm:p-6">
            <h2 className="text-base sm:text-lg font-semibold mb-2 flex items-center gap-2">
              <Store className="w-4 h-4 text-brand" /> About {storefront.name}
            </h2>
            <p className="text-sm text-muted-foreground whitespace-pre-line leading-relaxed">
              {storefront.about}
            </p>
          </div>
        )}
      </section>

      {/* ─── Listings ──────────────────────────────────────────────────────── */}
      <main className="container mx-auto max-w-6xl px-4 mt-8 pb-20">
        <div className="flex flex-col gap-4 mb-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <h2 className="text-xl sm:text-2xl font-semibold flex items-center gap-2">
              <Tag className="w-5 h-5 text-brand" /> Products &amp; Services
              <span className="text-sm font-normal text-muted-foreground">
                ({listings.length})
              </span>
            </h2>
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search listings…"
                className="pl-9"
                aria-label="Search listings"
              />
            </div>
          </div>

          {/* Category filter pills */}
          {categories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <CategoryPill
                active={selectedCategory === "all"}
                onClick={() => setSelectedCategory("all")}
                label="All"
              />
              {categories.map((cat) => (
                <CategoryPill
                  key={cat}
                  active={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}
                  label={cat}
                />
              ))}
            </div>
          )}
        </div>

        {/* ─── Cart badge in header ─────────────────────────────────────────── */}
        {cartCount > 0 && (
          <div className="absolute top-3 right-3 z-20">
            <Badge className="bg-brand text-brand-foreground px-2.5 py-1 text-sm font-medium shadow-lg">
              🛒 {cartCount}
            </Badge>
          </div>
        )}

        {filteredListings.length === 0 ? (
          <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
            {listings.length === 0 ? (
              <>
                <Store className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p className="font-medium">No listings available yet</p>
                <p className="text-sm mt-1">Check back soon — {storefront.name} is adding new products.</p>
              </>
            ) : (
              <p className="text-sm">No listings match your search.</p>
            )}
          </div>
        ) : (
          // ─── Mobile-first product grid: 2 columns on mobile, 3-4 on desktop ──
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredListings.map((listing) => (
              <ListingCard
                key={listing.id}
                listing={listing}
                storefrontPhone={phone}
                onInquire={() => setInquiryTarget(listing)}
                onView={() => setDetailListing(listing)}
                inCart={!!cart[listing.id]}
                onAddToCart={() => addToCart(listing.id)}
              />
            ))}
          </div>
        )}
      </main>

      {/* ─── Sticky bottom bar: View Cart ─────────────────────────────────────── */}
      {cartCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 bg-background/95 backdrop-blur-md border-t shadow-lg">
          <div className="container mx-auto max-w-6xl px-4 py-3 flex items-center justify-between">
            <div className="text-sm font-medium flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-brand" />
              {cartCount} item{cartCount > 1 ? "s" : ""} in cart
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">
                {formatPrice(cartSubtotal, listings[0]?.currency || "INR")}
              </span>
            </div>
            <button
              onClick={() => setShowCart(true)}
              className="px-4 py-2 rounded-lg bg-brand text-brand-foreground text-sm font-medium hover:bg-brand/90 transition min-h-[44px] flex items-center gap-2"
            >
              <ShoppingCart className="w-4 h-4" />
              View Cart →
            </button>
          </div>
        </div>
      )}

      {/* ─── Product detail bottom sheet (mobile-first) ──────────────────────── */}
      {detailListing && (
        <ProductDetailSheet
          listing={detailListing}
          onClose={() => setDetailListing(null)}
          onAddToCart={() => {
            addToCart(detailListing.id)
            setDetailListing(null)
          }}
        />
      )}

      {/* ─── Footer ─────────────────────────────────────────────────────────── */}
      <footer className="border-t bg-card mt-10">
        <div className="container mx-auto max-w-6xl px-4 py-8">
          <div className="flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
            <div>
              <div className="font-semibold text-base">{storefront.name}</div>
              {storefront.address && (
                <p className="text-sm text-muted-foreground mt-1 max-w-md">
                  {storefront.address}
                  {storefront.city ? `, ${storefront.city}` : ""}
                </p>
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              Powered by{" "}
              <span className="font-medium text-foreground inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-brand" /> MindStack <span className="text-brand">AI</span>
              </span>
            </div>
          </div>
          {/* ─── Phase 1A — Grievance officer disclosure (Consumer Protection
              E-Commerce Rules 2020). Only shown if the tenant has configured
              a grievance officer via /api/v1/grievance-officer/[slug]. ────── */}
          {grievanceOfficer && (
            <div className="mt-6 pt-6 border-t text-xs text-muted-foreground">
              <div className="font-medium text-foreground mb-1">
                Grievance Officer
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{grievanceOfficer.name}</span>
                {grievanceOfficer.designation && (
                  <span className="text-muted-foreground">({grievanceOfficer.designation})</span>
                )}
                <a
                  href={`mailto:${grievanceOfficer.email}`}
                  className="inline-flex items-center gap-1 text-brand hover:underline"
                >
                  <MessageSquare className="w-3 h-3" /> {grievanceOfficer.email}
                </a>
                <a
                  href={`tel:${grievanceOfficer.phone}`}
                  className="inline-flex items-center gap-1 text-brand hover:underline"
                >
                  <Phone className="w-3 h-3" /> {grievanceOfficer.phone}
                </a>
              </div>
            </div>
          )}
        </div>
      </footer>

      {/* ─── Cart Drawer (slide-up sheet) + checkout flow ───────────────────────── */}
      <Sheet open={showCart} onOpenChange={handleCartOpenChange}>
        <SheetContent
          side="bottom"
          className="h-[90vh] max-h-[90vh] p-0 flex flex-col gap-0 sm:max-w-lg sm:mx-auto"
        >
          {orderSuccess ? (
            // ─── Order success panel ────────────────────────────────────────────
            <div className="flex flex-col h-full">
              <SheetHeader className="border-b p-4">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  Order Placed Successfully!
                </SheetTitle>
                <SheetDescription>
                  Your order has been confirmed.
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center text-center justify-center">
                <div className="w-16 h-16 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300 flex items-center justify-center mb-4">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <p className="text-sm text-muted-foreground mb-1">Order number</p>
                <p className="text-lg font-semibold mb-4">
                  {orderSuccess.orderNumber || "—"}
                </p>
                <p className="text-xs text-muted-foreground max-w-xs">
                  {paymentMethod === "cod"
                    ? "Pay cash on delivery. Please keep exact change ready for the delivery agent."
                    : "A confirmation has been sent to your phone. The seller will reach out shortly to arrange delivery."}
                </p>
              </div>
              <SheetFooter className="border-t p-4">
                <Button
                  onClick={() => handleCartOpenChange(false)}
                  className="w-full bg-brand hover:bg-brand/90 text-brand-foreground min-h-[44px]"
                >
                  Continue Shopping
                </Button>
              </SheetFooter>
            </div>
          ) : otpStep ? (
            // ─── COD OTP verification panel ────────────────────────────────────
            <div className="flex flex-col h-full">
              <SheetHeader className="border-b p-4">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <ShieldCheck className="w-5 h-5 text-brand" />
                  Verify Your Order
                </SheetTitle>
                <SheetDescription>
                  We sent a 4-digit OTP to your phone. Enter it below to confirm your COD order.
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {pendingOrderNumber && (
                  <div className="rounded-md border bg-secondary/30 p-3 text-sm">
                    <div className="text-muted-foreground text-xs">Order number</div>
                    <div className="font-medium">{pendingOrderNumber}</div>
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="cod-otp">Enter OTP <span className="text-red-500">*</span></Label>
                  <Input
                    id="cod-otp"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={otpValue}
                    onChange={(e) => setOtpValue(e.target.value.replace(/[^0-9]/g, "").slice(0, 6))}
                    placeholder="••••"
                    className="text-center text-lg tracking-widest"
                    maxLength={6}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    The OTP is valid for 5 minutes. If you don&apos;t receive it, check your phone signal or try a different number.
                  </p>
                </div>
              </div>
              <SheetFooter className="border-t p-4">
                <Button
                  onClick={handleVerifyOtp}
                  disabled={placingOrder || otpValue.length < 4}
                  className="w-full bg-brand hover:bg-brand/90 text-brand-foreground min-h-[44px]"
                >
                  {placingOrder ? (
                    <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Verifying…</>
                  ) : (
                    <>Confirm Order</>
                  )}
                </Button>
              </SheetFooter>
            </div>
          ) : (
            // ─── Cart contents + checkout panel ────────────────────────────────
            <>
              <SheetHeader className="border-b p-4">
                <SheetTitle className="flex items-center gap-2 text-base">
                  <ShoppingCart className="w-5 h-5 text-brand" />
                  Your Cart
                  <span className="text-sm font-normal text-muted-foreground">
                    ({cartCount} item{cartCount === 1 ? "" : "s"})
                  </span>
                </SheetTitle>
                <SheetDescription>
                  Review your items + checkout.
                </SheetDescription>
              </SheetHeader>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* ─── Cart items list ─────────────────────────────────────────── */}
                {cartItems.length === 0 ? (
                  <div className="rounded-xl border border-dashed p-10 text-center text-muted-foreground">
                    <ShoppingCart className="w-10 h-10 mx-auto mb-3 opacity-30" />
                    <p className="font-medium">Your cart is empty</p>
                    <p className="text-sm mt-1">
                      Add items from the listings above to get started.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {cartItems.map(({ listing, quantity, unitPrice, lineTotal }) => {
                      const images = parseImages(listing.images)
                      const mainImage = (listing as any).imageUrl || images[0]
                      return (
                        <div
                          key={listing.id}
                          className="flex gap-3 rounded-lg border bg-card p-3"
                        >
                          <div className="w-16 h-16 rounded-md bg-secondary overflow-hidden shrink-0">
                            {mainImage ? (
                              <img
                                src={mainImage}
                                alt={listing.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-secondary to-brand/10">
                                <span className="text-lg font-bold text-muted-foreground/30">
                                  {listing.title.charAt(0).toUpperCase()}
                                </span>
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className="text-sm font-medium leading-snug line-clamp-2">
                                {listing.title}
                              </h4>
                              <button
                                onClick={() => deleteFromCart(listing.id)}
                                aria-label={`Remove ${listing.title} from cart`}
                                className="text-muted-foreground hover:text-red-600 transition shrink-0 p-1 -m-1"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {formatPrice(unitPrice, listing.currency)}
                              {listing.unit ? ` / ${listing.unit}` : ""}
                            </div>
                            <div className="flex items-center justify-between mt-2 gap-2">
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => removeFromCart(listing.id)}
                                  aria-label={`Decrease quantity of ${listing.title}`}
                                  className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-accent transition min-h-[28px]"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <Input
                                  type="number"
                                  value={quantity}
                                  onChange={(e) => {
                                    const v = parseInt(e.target.value, 10)
                                    if (!Number.isNaN(v)) setQtyInCart(listing.id, v)
                                  }}
                                  className="w-12 h-7 text-center px-1 py-0 text-sm [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  min={0}
                                  aria-label={`Quantity of ${listing.title}`}
                                />
                                <button
                                  onClick={() => addToCart(listing.id)}
                                  aria-label={`Increase quantity of ${listing.title}`}
                                  className="w-7 h-7 rounded-md border flex items-center justify-center hover:bg-accent transition min-h-[28px]"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="text-sm font-semibold">
                                {formatPrice(lineTotal, listing.currency)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* ─── Delivery mode selector ─────────────────────────────────── */}
                {cartItems.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                      Delivery mode
                    </Label>
                    <RadioGroup
                      value={deliveryMode}
                      onValueChange={(v) => setDeliveryMode(v as "porter_delivery" | "click_collect")}
                      className="grid gap-2"
                    >
                      <label
                        htmlFor="dm-porter"
                        className={cn(
                          "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition min-h-[44px]",
                          deliveryMode === "porter_delivery"
                            ? "border-brand bg-brand/5"
                            : "hover:bg-accent",
                        )}
                      >
                        <RadioGroupItem id="dm-porter" value="porter_delivery" className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Truck className="w-4 h-4 text-brand" />
                            Porter Delivery
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            Delivered to your doorstep · ₹30 delivery fee
                          </div>
                        </div>
                      </label>
                      <label
                        htmlFor="dm-collect"
                        className={cn(
                          "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition min-h-[44px]",
                          deliveryMode === "click_collect"
                            ? "border-brand bg-brand/5"
                            : "hover:bg-accent",
                        )}
                      >
                        <RadioGroupItem id="dm-collect" value="click_collect" className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <Store className="w-4 h-4 text-brand" />
                            Click &amp; Collect
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            Pick up from the store · Free
                          </div>
                        </div>
                      </label>
                    </RadioGroup>
                  </div>
                )}

                {/* ─── Order totals ───────────────────────────────────────────── */}
                {cartItems.length > 0 && (
                  <div className="rounded-lg border bg-secondary/30 p-3 space-y-1.5 text-sm">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Subtotal</span>
                      <span className="font-medium">
                        {formatPrice(cartSubtotal, listings[0]?.currency || "INR")}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">GST</span>
                      <span className="font-medium">
                        {hasGst
                          ? formatPrice(cartGst, listings[0]?.currency || "INR")
                          : "Included"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Delivery</span>
                      <span className="font-medium">
                        {deliveryMode === "porter_delivery"
                          ? formatPrice(30, listings[0]?.currency || "INR")
                          : "Free"}
                      </span>
                    </div>
                    <Separator className="my-1.5" />
                    <div className="flex items-center justify-between text-base font-semibold">
                      <span>Grand Total</span>
                      <span>
                        {formatPrice(grandTotal, listings[0]?.currency || "INR")}
                      </span>
                    </div>
                  </div>
                )}

                {/* ─── Customer info ─────────────────────────────────────────── */}
                {cartItems.length > 0 && (
                  <div className="space-y-3">
                    <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                      Customer details
                    </Label>
                    <div className="space-y-1.5">
                      <Label htmlFor="cart-name" className="text-sm">Name <span className="text-red-500">*</span></Label>
                      <Input
                        id="cart-name"
                        value={cartName}
                        onChange={(e) => setCartName(e.target.value)}
                        placeholder="Your name"
                        maxLength={120}
                        autoComplete="name"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cart-phone" className="text-sm">Phone <span className="text-red-500">*</span></Label>
                      <Input
                        id="cart-phone"
                        type="tel"
                        value={cartPhone}
                        onChange={(e) => setCartPhone(e.target.value)}
                        placeholder="+91 90000 00000"
                        maxLength={20}
                        autoComplete="tel"
                      />
                    </div>
                  </div>
                )}

                {/* ─── Payment method ────────────────────────────────────────── */}
                {cartItems.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-xs uppercase tracking-wide text-muted-foreground">
                      Payment method
                    </Label>
                    <RadioGroup
                      value={paymentMethod}
                      onValueChange={(v) => setPaymentMethod(v as "upi" | "cod")}
                      className="grid gap-2"
                    >
                      <label
                        htmlFor="pm-upi"
                        className={cn(
                          "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition min-h-[44px]",
                          paymentMethod === "upi"
                            ? "border-brand bg-brand/5"
                            : "hover:bg-accent",
                        )}
                      >
                        <RadioGroupItem id="pm-upi" value="upi" className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">UPI / Card / Netbanking</div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            Pay securely via Razorpay. Instant order confirmation.
                          </div>
                        </div>
                      </label>
                      <label
                        htmlFor="pm-cod"
                        className={cn(
                          "flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition min-h-[44px]",
                          paymentMethod === "cod"
                            ? "border-brand bg-brand/5"
                            : "hover:bg-accent",
                        )}
                      >
                        <RadioGroupItem id="pm-cod" value="cod" className="mt-0.5" />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium">Cash on Delivery</div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            Pay with cash when your order arrives. OTP verification required.
                          </div>
                        </div>
                      </label>
                    </RadioGroup>
                  </div>
                )}
              </div>

              {/* ─── Footer: Place Order ───────────────────────────────────────── */}
              {cartItems.length > 0 && (
                <SheetFooter className="border-t p-4">
                  <Button
                    onClick={handlePlaceOrder}
                    disabled={placingOrder}
                    className="w-full bg-brand hover:bg-brand/90 text-brand-foreground min-h-[44px] text-base"
                  >
                    {placingOrder ? (
                      <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Placing Order…</>
                    ) : (
                      <>
                        Place Order · {formatPrice(grandTotal, listings[0]?.currency || "INR")}
                      </>
                    )}
                  </Button>
                </SheetFooter>
              )}
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* ─── Inquiry dialog ─────────────────────────────────────────────────── */}
      <InquiryDialog
        listing={inquiryTarget}
        storefrontName={storefront.name}
        open={!!inquiryTarget}
        onOpenChange={(o) => { if (!o) setInquiryTarget(null) }}
      />

      {/* ─── ASSET Consumer AI Chat Widget (Phase D Gap Fix — Feature 1 + 7) ── */}
      <StorefrontAiChat
        storefrontName={storefront.name}
        storefrontSlug={storefront.slug}
      />
    </div>
  )
}

// ─── InfoTile ──────────────────────────────────────────────────────────────────
function InfoTile({
  icon, label, value, href, external,
}: {
  icon: React.ReactNode
  label: string
  value: string
  href?: string
  external?: boolean
}) {
  const content = (
    <div className="flex items-start gap-2.5 p-3 rounded-lg border bg-card">
      <div className="w-8 h-8 rounded-md bg-brand/10 text-brand flex items-center justify-center shrink-0">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="text-sm font-medium truncate">{value}</div>
      </div>
      {href && (
        <ChevronRight className="w-3.5 h-3.5 text-muted-foreground shrink-0 self-center" />
      )}
    </div>
  )
  if (!href) return content
  return (
    <a
      href={href}
      target={external ? "_blank" : undefined}
      rel={external ? "noopener noreferrer" : undefined}
      className="block hover:border-brand/50 transition-colors"
    >
      {content}
    </a>
  )
}

// ─── CategoryPill ──────────────────────────────────────────────────────────────
function CategoryPill({
  active, onClick, label,
}: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "px-3 py-1.5 rounded-full text-xs font-medium border transition-colors min-h-[32px]",
        active
          ? "bg-brand text-brand-foreground border-brand"
          : "bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground",
      )}
    >
      {label}
    </button>
  )
}

// ─── ListingCard (mobile-first) ──────────────────────────────────────────────
function ListingCard({
  listing, storefrontPhone, onInquire, onView, inCart, onAddToCart,
}: {
  listing: PublicListing
  storefrontPhone: string | null
  onInquire: () => void
  onView: () => void
  inCart: boolean
  onAddToCart: () => void
}) {
  // Use the resolved imageUrl from the API (falls back to images array)
  const images = parseImages(listing.images)
  const mainImage = (listing as any).imageUrl || images[0]
  const tags = parseTags(listing.tags)

  return (
    <article
      className="flex flex-col rounded-xl border bg-card overflow-hidden hover:shadow-md transition-shadow group cursor-pointer"
      onClick={onView}
    >
      {/* Image — aspect-square on mobile (2-col grid), 4/3 on desktop */}
      <div className="relative aspect-square sm:aspect-[4/3] bg-secondary overflow-hidden">
        {mainImage ? (
          <img
            src={mainImage}
            alt={listing.title}
            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-secondary to-brand/10">
            <span className="text-3xl font-bold text-muted-foreground/30">
              {listing.title.charAt(0).toUpperCase()}
            </span>
          </div>
        )}
        {listing.category && (
          <Badge
            variant="outline"
            className="absolute top-1.5 left-1.5 bg-background/90 backdrop-blur-sm font-normal text-[10px] px-1.5 py-0.5"
          >
            {listing.category}
          </Badge>
        )}
        {inCart && (
          <Badge className="absolute top-1.5 right-1.5 bg-brand text-brand-foreground text-[10px] px-1.5 py-0.5">
            ✓ In Cart
          </Badge>
        )}
      </div>

      {/* Body — compact on mobile */}
      <div className="flex flex-col flex-1 p-2.5 sm:p-4 gap-1.5">
        <h3 className="font-medium text-xs sm:text-sm leading-snug line-clamp-2">
          {listing.title}
        </h3>
        {listing.description && (
          <p className="text-[10px] sm:text-xs text-muted-foreground line-clamp-1 hidden sm:block">
            {listing.description}
          </p>
        )}

        {/* ─── Price block — uses sellingPrice (with fallback to legacy price),
              MRP strikethrough + discount badge when a discount is active ─── */}
        {(() => {
          const effectiveSellingPrice =
            listing.sellingPrice && listing.sellingPrice > 0
              ? listing.sellingPrice
              : listing.price
          const showDiscount =
            listing.mrp != null &&
            listing.mrp > effectiveSellingPrice &&
            (listing.discountPct ?? 0) > 0
          return (
            <div className="flex flex-col gap-0.5 mt-0.5">
              <div className="flex items-baseline gap-1.5 flex-wrap">
                <span className="text-base sm:text-lg font-semibold text-foreground">
                  {formatPrice(effectiveSellingPrice, listing.currency)}
                </span>
                {showDiscount && listing.mrp != null && (
                  <span className="text-[10px] sm:text-xs text-muted-foreground line-through">
                    {formatPrice(listing.mrp, listing.currency)}
                  </span>
                )}
                {listing.unit && (
                  <span className="text-[10px] sm:text-xs text-muted-foreground">
                    /{listing.unit}
                  </span>
                )}
              </div>
              {showDiscount && (listing.discountPct ?? 0) > 0 && (
                <Badge className="bg-red-600 text-white text-[10px] font-semibold px-1.5 py-0 self-start">
                  {Math.round(listing.discountPct ?? 0)}% OFF
                </Badge>
              )}
            </div>
          )
        })()}

        {/* Actions — mobile: compact buttons; desktop: side by side */}
        <div className="flex gap-1.5 mt-1.5">
          <button
            onClick={(e) => { e.stopPropagation(); onAddToCart() }}
            className="flex-1 px-2 py-2 rounded-lg bg-brand text-brand-foreground text-xs font-medium hover:bg-brand/90 transition min-h-[36px] flex items-center justify-center gap-1"
          >
            {inCart ? "+1" : "Add to Cart"}
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onView() }}
            className="px-2 py-2 rounded-lg border text-xs font-medium hover:bg-accent transition min-h-[36px] min-w-[44px] flex items-center justify-center"
          >
            View
          </button>
        </div>
      </div>
    </article>
  )
}

// ─── ProductDetailSheet (mobile bottom sheet) ────────────────────────────────
function ProductDetailSheet({
  listing, onClose, onAddToCart,
}: {
  listing: PublicListing
  onClose: () => void
  onAddToCart: () => void
}) {
  const images = parseImages(listing.images)
  const mainImage = (listing as any).imageUrl || images[0]
  const tags = parseTags(listing.tags)
  // ─── Phase 1A — fetch refund policy for this listing (public, no auth) ──
  const [refundPolicy, setRefundPolicy] = useState<RefundPolicyPublic | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(false)

  useEffect(() => {
    setRefundPolicy(null)
    if (!listing.id) return
    fetch(`/api/v1/refund-policies/listing/${listing.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.policy || data?.policyName) setRefundPolicy(data)
      })
      .catch(() => {})
  }, [listing.id])

  // ─── Resolve the effective display price ──────────────────────────────
  // Use sellingPrice if non-zero, else fall back to the legacy price field.
  const effectiveSellingPrice =
    listing.sellingPrice && listing.sellingPrice > 0
      ? listing.sellingPrice
      : listing.price
  const showDiscount =
    listing.mrp != null &&
    listing.mrp > effectiveSellingPrice &&
    (listing.discountPct ?? 0) > 0
  const discountPct = showDiscount ? (listing.discountPct ?? 0) : 0
  const discountAmount = showDiscount ? (listing.discountAmount ?? ((listing.mrp ?? 0) - effectiveSellingPrice)) : 0

  // Stock indicator
  const stockEl = (() => {
    if (listing.quantityInStock == null) return null
    if (listing.quantityInStock > 0) {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5" /> In stock: {listing.quantityInStock} {listing.unitOfMeasure || "units"}
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600">
        <XCircle className="w-3.5 h-3.5" /> Out of stock
      </span>
    )
  })()

  // Refund policy box (color by archetype)
  const refundBox = (() => {
    if (!refundPolicy) return null
    const archetype = refundPolicy.policy?.archetype
    const name = refundPolicy.policyName || refundPolicy.policy?.name || "Refund policy"
    const desc = refundPolicy.policyDescription || refundPolicy.policy?.description || null
    const window = refundPolicy.returnWindowDays ?? refundPolicy.policy?.returnWindowDays ?? 0
    const fee = refundPolicy.restockingFeePct ?? refundPolicy.policy?.restockingFeePct ?? 0
    const tone =
      archetype === "return_full" || archetype === "store_credit" || archetype === "return_partial"
        ? "emerald"
        : archetype === "replacement_only"
          ? "amber"
          : "red"
    const toneClasses =
      tone === "emerald"
        ? "border-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300"
        : tone === "amber"
          ? "border-amber-300 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
          : "border-red-300 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300"
    const toneIcon =
      tone === "emerald" ? <ShieldCheck className="w-4 h-4" /> :
      tone === "amber" ? <AlertTriangle className="w-4 h-4" /> :
      <XCircle className="w-4 h-4" />
    return (
      <div className={cn("rounded-md border p-2.5 text-xs flex items-start gap-2", toneClasses)}>
        <div className="mt-0.5 shrink-0">{toneIcon}</div>
        <div className="min-w-0">
          <div className="font-medium">{name}</div>
          <div className="text-[11px] opacity-80 mt-0.5">
            {desc || (window > 0 ? `${window}-day return window` : "No returns")} · {fee > 0 ? `${fee}% restocking fee` : "no restocking fee"}
          </div>
        </div>
      </div>
    )
  })()

  // Compliance info (collapsible)
  const hasCompliance =
    !!listing.countryOfOrigin || !!listing.hsnCode || listing.gstRate != null
  const complianceEl = hasCompliance ? (
    <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="rounded-md border">
      <CollapsibleTrigger asChild>
        <button type="button" className="w-full flex items-center justify-between gap-2 p-2.5 text-left text-xs font-medium hover:bg-secondary/40">
          <span>Product details</span>
          {detailsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="px-2.5 pb-2.5 pt-0.5 space-y-1 text-xs">
        {listing.countryOfOrigin && (
          <div><span className="text-muted-foreground">Country of origin:</span> {listing.countryOfOrigin}</div>
        )}
        {listing.hsnCode && (
          <div><span className="text-muted-foreground">HSN:</span> {listing.hsnCode}</div>
        )}
        {listing.gstRate != null && (
          <div><span className="text-muted-foreground">GST:</span> {listing.gstRate}%</div>
        )}
      </CollapsibleContent>
    </Collapsible>
  ) : null

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" onClick={onClose}>
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" />
      {/* Sheet — bottom on mobile, centered on desktop */}
      <div
        className="relative bg-background rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md max-h-[85vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle (mobile) */}
        <div className="sm:hidden flex justify-center pt-2 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-muted" />
        </div>

        {/* Image */}
        <div className="relative w-full aspect-square bg-secondary overflow-hidden rounded-t-2xl sm:rounded-t-2xl">
          {mainImage ? (
            <img src={mainImage} alt={listing.title} className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-secondary to-brand/10">
              <span className="text-5xl font-bold text-muted-foreground/30">
                {listing.title.charAt(0).toUpperCase()}
              </span>
            </div>
          )}
          <button
            onClick={onClose}
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-background/80 backdrop-blur flex items-center justify-center text-lg font-bold"
          >×</button>
          {/* Discount badge on image */}
          {showDiscount && (
            <Badge className="absolute top-3 left-3 bg-red-600 text-white text-xs font-semibold shadow">
              {Math.round(discountPct)}% OFF
            </Badge>
          )}
        </div>

        {/* Details */}
        <div className="p-4 space-y-3">
          <div>
            {listing.category && (
              <Badge variant="outline" className="mb-2 text-xs">{listing.category}</Badge>
            )}
            <h2 className="text-xl font-bold">{listing.title}</h2>
            {listing.description && (
              <p className="text-sm text-muted-foreground mt-1">{listing.description}</p>
            )}
          </div>

          {/* ─── Phase 1A — Price block (MRP strikethrough + selling price + savings) ─── */}
          <div className="space-y-1">
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-2xl font-bold text-foreground">
                {formatPrice(effectiveSellingPrice, listing.currency)}
              </span>
              {showDiscount && listing.mrp != null && (
                <span className="text-sm text-muted-foreground line-through">
                  {formatPrice(listing.mrp, listing.currency)}
                </span>
              )}
              {listing.unit && (
                <span className="text-sm text-muted-foreground">/ {listing.unit}</span>
              )}
            </div>
            {showDiscount && discountAmount > 0 && (
              <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                You save {formatPrice(discountAmount, listing.currency)}
              </div>
            )}
            {stockEl && <div className="mt-0.5">{stockEl}</div>}
          </div>

          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {tags.map((t) => (
                <span key={t} className="text-xs px-2 py-1 rounded bg-secondary text-secondary-foreground">
                  {t}
                </span>
              ))}
            </div>
          )}

          {refundBox}

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1"><Eye className="w-3 h-3" /> {listing.viewCount} views</span>
            <span className="flex items-center gap-1"><MessageSquare className="w-3 h-3" /> {listing.inquiryCount} inquiries</span>
          </div>

          {complianceEl}

          {/* Add to Cart button — 44px touch target */}
          <button
            onClick={onAddToCart}
            disabled={listing.quantityInStock === 0}
            className="w-full py-3 rounded-xl bg-brand text-brand-foreground font-medium hover:bg-brand/90 transition min-h-[44px] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            🛒 Add to Cart
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── InquiryDialog ─────────────────────────────────────────────────────────────
function InquiryDialog({
  listing, storefrontName, open, onOpenChange,
}: {
  listing: PublicListing | null
  storefrontName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [form, setForm] = useState({
    customerName: "", customerPhone: "", customerEmail: "", message: "",
  })
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  useEffect(() => {
    if (open) {
      setForm({ customerName: "", customerPhone: "", customerEmail: "", message: "" })
      setSubmitted(false)
    }
  }, [open])

  const handleSubmit = async () => {
    if (!listing) return
    if (!form.customerName.trim()) {
      toast.error("Please enter your name")
      return
    }
    if (!form.customerPhone.trim() && !form.customerEmail.trim()) {
      toast.error("Please provide your phone or email so we can respond")
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch("/api/v1/public/asset/inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId: listing.id,
          customerName: form.customerName.trim(),
          customerPhone: form.customerPhone.trim() || null,
          customerEmail: form.customerEmail.trim() || null,
          message: form.message.trim() || null,
          inquiryType: "message",
        }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || `Server returned ${res.status}`)
      }
      setSubmitted(true)
      toast.success("Inquiry sent! The business will get back to you shortly.")
    } catch (err: any) {
      toast.error(err.message || "Failed to send inquiry")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {submitted ? (
              <><CheckCircle2 className="w-5 h-5 text-emerald-600" /> Inquiry sent!</>
            ) : (
              <><Send className="w-4 h-4 text-brand" /> Inquire about this listing</>
            )}
          </DialogTitle>
          <DialogDescription>
            {submitted
              ? `${storefrontName} will reach out to you shortly. Thank you for your interest.`
              : <>Send a message to <span className="font-medium text-foreground">{storefrontName}</span> about <span className="font-medium text-foreground">{listing?.title}</span>.</>
            }
          </DialogDescription>
        </DialogHeader>

        {submitted ? (
          <div className="py-6 flex flex-col items-center text-center">
            <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300 flex items-center justify-center mb-3">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <p className="text-sm text-muted-foreground">
              Your inquiry has been recorded. The business owner will be notified.
            </p>
          </div>
        ) : (
          <div className="space-y-3 py-2">
            {listing && (
              <div className="rounded-md border bg-secondary/30 p-3 text-sm">
                <div className="font-medium">{listing.title}</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  {formatPrice(listing.price, listing.currency)}
                  {listing.unit ? ` / ${listing.unit}` : ""}
                  {listing.category ? ` · ${listing.category}` : ""}
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="inq-name">Your name <span className="text-red-500">*</span></Label>
              <Input
                id="inq-name"
                value={form.customerName}
                onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                placeholder="Aman Verma"
                maxLength={120}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="inq-phone">Phone</Label>
                <Input
                  id="inq-phone"
                  type="tel"
                  value={form.customerPhone}
                  onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                  placeholder="+91 90000 00000"
                  maxLength={40}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inq-email">Email</Label>
                <Input
                  id="inq-email"
                  type="email"
                  value={form.customerEmail}
                  onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                  placeholder="you@example.com"
                  maxLength={160}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inq-msg">Message</Label>
              <Textarea
                id="inq-msg"
                rows={3}
                value={form.message}
                onChange={(e) => setForm({ ...form, message: e.target.value })}
                placeholder={`Hi, I'm interested in "${listing?.title || ""}". Please share more details.`}
                maxLength={5000}
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Your details are shared directly with {storefrontName}. We don&apos;t store or sell your data.
            </p>
          </div>
        )}

        <DialogFooter className="gap-2">
          {!submitted && (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
              <Button
                onClick={handleSubmit}
                disabled={submitting}
                className="bg-brand hover:bg-brand/90 text-brand-foreground"
              >
                {submitting ? (
                  <>Sending…</>
                ) : (
                  <><Send className="w-3.5 h-3.5 mr-1" /> Send inquiry</>
                )}
              </Button>
            </>
          )}
          {submitted && (
            <Button onClick={() => onOpenChange(false)}>Close</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
