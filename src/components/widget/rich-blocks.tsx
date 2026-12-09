"use client"

// ──────────────────────────────────────────────────────────────────────────────
// Rich content renderers for the chat widget.
//
// Each block type below is rendered as an isolated React component so the
// chat-window.tsx parent just does `<RichBlocks blocks={m.rich} onAction={...} />`.
//
// Block types mirror src/lib/rich-response.ts:
//   carousel · product_card · image · buttons · list · offer
//
// All components are mobile-first: 44px touch targets, swipeable carousel,
// no overflow that breaks on 375px viewports.
// ──────────────────────────────────────────────────────────────────────────────

import {
  ExternalLink,
  ChevronRight,
  Tag,
  Clock,
  CheckCircle2,
  XCircle,
  ImageIcon,
  FileText,
} from "lucide-react"
import type {
  RichBlock,
  CarouselItem,
} from "@/lib/rich-response"

// ─── Action resolver ──────────────────────────────────────────────────────────
// The rich-response schema stores `action` as a plain string. We resolve:
//   - URL-looking strings (http://, https://, mailto:, tel:) → open in new tab
//   - everything else → send the string as a fresh user message
function runAction(action: string, onAction: (a: string) => void) {
  if (/^(https?:|mailto:|tel:)/i.test(action)) {
    if (typeof window !== "undefined") {
      window.open(action, "_blank", "noopener,noreferrer")
    }
    return
  }
  onAction(action)
}

// ─── Button chip ──────────────────────────────────────────────────────────────
function ButtonChip({
  label,
  action,
  brandColor,
  onAction,
  primary = true,
}: {
  label: string
  action: string
  brandColor: string
  onAction: (a: string) => void
  primary?: boolean
}) {
  return (
    <button
      type="button"
      onClick={() => runAction(action, onAction)}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium min-h-[36px] transition-all active:scale-95 ${
        primary ? "text-white shadow-sm hover:opacity-90" : "bg-gray-100 text-gray-800 hover:bg-gray-200"
      }`}
      style={primary ? { backgroundColor: brandColor } : undefined}
    >
      {label}
      {/^(https?:|mailto:|tel:)/i.test(action) && <ExternalLink className="w-3 h-3" />}
    </button>
  )
}

// ─── Stock badge ──────────────────────────────────────────────────────────────
function StockBadge({ inStock }: { inStock: boolean }) {
  if (inStock) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium text-green-700">
        <CheckCircle2 className="w-3 h-3" /> In stock
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-medium text-red-700">
      <XCircle className="w-3 h-3" /> Out of stock
    </span>
  )
}

// ─── Single product card (used in carousels AND as a standalone product_card) ─
function Card({
  title,
  image,
  subtitle,
  price,
  description,
  inStock,
  button,
  brandColor,
  onAction,
  fullSize = false,
}: {
  title: string
  image?: string
  subtitle?: string
  price?: string
  description?: string
  inStock?: boolean
  button?: { label: string; action: string }
  brandColor: string
  onAction: (a: string) => void
  fullSize?: boolean
}) {
  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white ${
        fullSize ? "w-full" : "w-[200px] shrink-0"
      }`}
    >
      {image ? (
         
        <img src={image} alt={title} className="h-28 w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-28 w-full items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 text-gray-400">
          <ImageIcon className="w-8 h-8" />
        </div>
      )}
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <div className="flex items-start justify-between gap-2">
          <h4 className="line-clamp-2 text-xs font-semibold text-gray-900 leading-snug">{title}</h4>
        </div>
        {subtitle && <p className="line-clamp-1 text-[11px] text-gray-500">{subtitle}</p>}
        {description && <p className="line-clamp-2 text-[11px] text-gray-500">{description}</p>}
        {price && (
          <div className="text-sm font-bold" style={{ color: brandColor }}>
            {price}
          </div>
        )}
        {inStock !== undefined && <StockBadge inStock={inStock} />}
        {button && (
          <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
            <ButtonChip
              label={button.label}
              action={button.action}
              brandColor={brandColor}
              onAction={onAction}
            />
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Carousel (horizontal swipe, scroll-snap mandatory) ──────────────────────
function Carousel({
  title,
  items,
  brandColor,
  onAction,
}: {
  title: string
  items: CarouselItem[]
  brandColor: string
  onAction: (a: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold text-gray-700">{title}</p>
      <div className="-mx-1">
        <div className="flex gap-2 overflow-x-auto px-1 pb-2 snap-x snap-mandatory scroll-thin">
          {items.map((card, i) => (
            <div key={i} className="snap-start shrink-0" style={{ scrollMarginLeft: "0.25rem" }}>
              <Card
                title={card.title}
                image={card.image}
                subtitle={card.subtitle}
                price={card.price}
                description={card.description}
                button={card.button}
                brandColor={brandColor}
                onAction={onAction}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ─── Image block ──────────────────────────────────────────────────────────────
function ImageBlock({ url, caption }: { url: string; caption?: string }) {
  return (
    <figure className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      { }
      <img src={url} alt={caption || ""} className="max-h-72 w-full object-contain bg-gray-50" loading="lazy" />
      {caption && (
        <figcaption className="px-3 py-2 text-xs text-gray-600 border-t border-gray-100">{caption}</figcaption>
      )}
    </figure>
  )
}

// ─── Buttons block ────────────────────────────────────────────────────────────
function ButtonsBlock({
  title,
  buttons,
  brandColor,
  onAction,
}: {
  title: string
  buttons: { label: string; action: string }[]
  brandColor: string
  onAction: (a: string) => void
}) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-gray-700">{title}</p>
      <div className="flex flex-wrap gap-2">
        {buttons.map((b, i) => (
          <ButtonChip key={i} label={b.label} action={b.action} brandColor={brandColor} onAction={onAction} />
        ))}
      </div>
    </div>
  )
}

// ─── List block ───────────────────────────────────────────────────────────────
function ListBlock({
  title,
  options,
  brandColor,
  onAction,
}: {
  title: string
  options: { label: string; description?: string }[]
  brandColor: string
  onAction: (a: string) => void
}) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-gray-700">{title}</p>
      <ul className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        {options.map((it, i) => (
          <li
            key={i}
            className={`flex items-center gap-2.5 p-2.5 min-h-[44px] cursor-pointer hover:bg-gray-50 active:bg-gray-100 ${
              i > 0 ? "border-t border-gray-100" : ""
            }`}
            onClick={() => runAction(it.label, onAction)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                runAction(it.label, onAction)
              }
            }}
          >
            <div
              className="flex h-9 w-9 items-center justify-center rounded-lg text-white shrink-0"
              style={{ backgroundColor: brandColor }}
            >
              <span className="text-xs font-semibold">{i + 1}</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-900 truncate">{it.label}</div>
              {it.description && <div className="text-[11px] text-gray-500 truncate">{it.description}</div>}
            </div>
            <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Offer block ──────────────────────────────────────────────────────────────
function OfferBlock({
  title,
  description,
  discount,
  validUntil,
  brandColor,
}: {
  title: string
  description: string
  discount?: string
  validUntil?: string
  brandColor: string
}) {
  return (
    <div
      className="relative overflow-hidden rounded-xl border bg-white"
      style={{ borderColor: `${brandColor}40` }}
    >
      <div
        className="absolute right-0 top-0 h-20 w-20 -translate-y-8 translate-x-8 rounded-full opacity-10"
        style={{ backgroundColor: brandColor }}
      />
      {discount && (
        <div
          className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-bold text-white shadow-sm"
          style={{ backgroundColor: brandColor }}
        >
          <Tag className="w-3 h-3" /> {discount}
        </div>
      )}
      <div className="p-3 pr-8">
        <h4 className="text-sm font-bold" style={{ color: brandColor }}>
          {title}
        </h4>
        <p className="mt-1 text-xs text-gray-600">{description}</p>
        {validUntil && (
          <div className="mt-2 inline-flex items-center gap-1 text-[11px] text-gray-500">
            <Clock className="w-3 h-3" /> Valid until {validUntil}
          </div>
        )}
      </div>
    </div>
  )
}

// ─── Dispatch: render a single block ──────────────────────────────────────────
function SingleBlock({
  block,
  brandColor,
  onAction,
}: {
  block: RichBlock
  brandColor: string
  onAction: (a: string) => void
}) {
  switch (block.type) {
    case "carousel":
      return (
        <Carousel title={block.title} items={block.items} brandColor={brandColor} onAction={onAction} />
      )
    case "product_card":
      return (
        <Card
          fullSize
          title={block.name}
          image={block.image}
          description={block.description}
          price={block.price}
          inStock={block.inStock}
          brandColor={brandColor}
          onAction={onAction}
        />
      )
    case "image":
      return <ImageBlock url={block.url} caption={block.caption} />
    case "buttons":
      return (
        <ButtonsBlock title={block.title} buttons={block.buttons} brandColor={brandColor} onAction={onAction} />
      )
    case "list":
      return <ListBlock title={block.title} options={block.options} brandColor={brandColor} onAction={onAction} />
    case "offer":
      return (
        <OfferBlock
          title={block.title}
          description={block.description}
          discount={block.discount}
          validUntil={block.validUntil}
          brandColor={brandColor}
        />
      )
    default:
      // Unknown block type — render nothing rather than crashing
      return null
  }
}

// ─── Public wrapper ───────────────────────────────────────────────────────────
export function RichBlocks({
  blocks,
  brandColor,
  onAction,
}: {
  blocks?: RichBlock[]
  brandColor: string
  onAction: (a: string) => void
}) {
  if (!blocks || blocks.length === 0) return null
  return (
    <div className="mt-2.5 space-y-2.5">
      {blocks.map((block, i) => (
        <SingleBlock key={i} block={block} brandColor={brandColor} onAction={onAction} />
      ))}
    </div>
  )
}

// ─── Attachment preview chip (used in the input bar) ─────────────────────────
export function AttachmentPreview({
  attachment,
  onRemove,
}: {
  attachment: { id: string; name: string; type: "image" | "file"; url?: string; size?: number }
  onRemove?: (id: string) => void
}) {
  const sizeKb = attachment.size ? Math.round(attachment.size / 1024) : null
  return (
    <div className="group flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs">
      {attachment.type === "image" && attachment.url ? (
         
        <img src={attachment.url} alt="" className="h-7 w-7 rounded object-cover" />
      ) : (
        <FileText className="h-4 w-4 text-gray-500" />
      )}
      <div className="flex flex-col min-w-0">
        <span className="truncate max-w-[120px] text-gray-700">{attachment.name}</span>
        {sizeKb && <span className="text-[10px] text-gray-400">{sizeKb} KB</span>}
      </div>
      {onRemove && (
        <button
          type="button"
          onClick={() => onRemove(attachment.id)}
          className="ml-1 rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
          aria-label="Remove attachment"
        >
          <XCircle className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}
