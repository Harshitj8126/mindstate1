"use client"

// ─── P2.3: Inline source citation rendering ────────────────────────────────
//
// The chatbot's system prompt instructs the LLM to cite sources as [1], [2]
// etc. when answering from the KNOWLEDGE CONTEXT. This component takes the
// raw response text and renders the [N] markers as small superscript badges
// that, when tapped, show the source document name.
//
// Usage:
//   <CitationText text={m.content} sources={m.sources} brandColor={brandColor} />
//
// The `sources` prop is the `RAGResult.sources` array — `[{documentName,
// similarity}]` — ordered by the same index the LLM sees in the context
// (Source 1, Source 2, ...).
//
// Rendering: the text is split on the [N] pattern; each segment between
// markers is rendered as plain text, and each [N] marker is rendered as a
// <button> badge that toggles a popover with the source document name.
//
// Notes:
//   - Pure client component — no server state. The popover is local UI state.
//   - Touch-friendly: 24px badge size (a bit smaller than the 44px touch
//     target rule because it's inline, not a primary action). The badge has
//     `m-0.5` padding to expand the touch area.
//   - Accessible: button has aria-label="Source N: <document name>", the
//     popover has role="dialog" + aria-labelledby.
//   - Falls back to plain text if no sources are passed (e.g. for cached
//     responses from before the citation feature shipped).

import { useState, useRef, useEffect, useCallback } from "react"
import { FileText, X } from "lucide-react"

export interface CitationSource {
  documentName: string
  similarity?: number
}

interface CitationTextProps {
  text: string
  sources?: CitationSource[]
  brandColor: string
  /** Optional className for the outer container. */
  className?: string
}

// Match [1], [2], [12] etc. — but not [1, 2] or [text] (only digit-only).
// We construct a fresh RegExp per render to avoid mutating a shared
// module-level regex's lastIndex state across renders (React's
// react-hooks/immutability lint rule forbids that pattern).
function makeCitationPattern(): RegExp {
  return /\[(\d{1,3})\]/g
}

export function CitationText({ text, sources, brandColor, className }: CitationTextProps) {
  const [activePopover, setActivePopover] = useState<number | null>(null)
  const containerRef = useRef<HTMLSpanElement>(null)

  // Close the popover when clicking outside.
  useEffect(() => {
    if (activePopover === null) return
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setActivePopover(null)
      }
    }
    function handleEscape(e: KeyboardEvent) {
      if (e.key === "Escape") setActivePopover(null)
    }
    document.addEventListener("mousedown", handleClickOutside)
    document.addEventListener("keydown", handleEscape)
    return () => {
      document.removeEventListener("mousedown", handleClickOutside)
      document.removeEventListener("keydown", handleEscape)
    }
  }, [activePopover])

  const togglePopover = useCallback((n: number) => {
    setActivePopover((prev) => (prev === n ? null : n))
  }, [])

  // No sources → render the text as-is (plain text, no badges). This is the
  // graceful degradation path for cached responses from before citations.
  if (!sources || sources.length === 0) {
    return <span className={className}>{text}</span>
  }

  // Split the text on the [N] pattern. Each [N] is replaced by a <button>
  // badge; the segments between are rendered as plain text.
  const parts: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  const pattern = makeCitationPattern()  // fresh per render
  let key = 0
  while ((match = pattern.exec(text)) !== null) {
    // Text segment before the [N] marker.
    if (match.index > lastIndex) {
      parts.push(<span key={`t-${key++}`}>{text.slice(lastIndex, match.index)}</span>)
    }
    const n = parseInt(match[1], 10)
    const source = sources[n - 1]  // 1-indexed in the LLM context
    if (source) {
      parts.push(
        <CitationBadge
          key={`c-${key++}`}
          n={n}
          source={source}
          brandColor={brandColor}
          isOpen={activePopover === n}
          onToggle={() => togglePopover(n)}
        />,
      )
    } else {
      // Source index out of range — render as plain text (don't crash).
      parts.push(<span key={`c-${key++}`}>{match[0]}</span>)
    }
    lastIndex = match.index + match[0].length
  }
  // Trailing text segment after the last [N] marker.
  if (lastIndex < text.length) {
    parts.push(<span key={`t-${key++}`}>{text.slice(lastIndex)}</span>)
  }

  return (
    <span ref={containerRef} className={className}>
      {parts}
    </span>
  )
}

// ─── Citation badge + popover ────────────────────────────────────────────────
function CitationBadge({
  n,
  source,
  brandColor,
  isOpen,
  onToggle,
}: {
  n: number
  source: CitationSource
  brandColor: string
  isOpen: boolean
  onToggle: () => void
}) {
  const relevancePct = source.similarity ? Math.round(source.similarity * 100) : null
  return (
    <span className="relative inline-block align-super">
      <button
        type="button"
        onClick={onToggle}
        aria-label={`Source ${n}: ${source.documentName}${relevancePct ? `, ${relevancePct}% match` : ""}`}
        aria-expanded={isOpen}
        className="inline-flex items-center justify-center align-super text-[9px] font-semibold leading-none rounded-full min-w-[18px] h-[18px] px-1 mx-0.5 transition-all hover:scale-110 focus:outline-none focus:ring-2 focus:ring-offset-1"
        style={{
          backgroundColor: `${brandColor}15`,  // 8% alpha
          color: brandColor,
          border: `1px solid ${brandColor}30`,
        }}
      >
        {n}
      </button>
      {isOpen && (
        <span
          role="dialog"
          aria-label={`Source ${n} details`}
          className="absolute z-50 left-0 top-[calc(100%+4px)] inline-flex items-center gap-1.5 max-w-[240px] rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] text-gray-700 shadow-lg whitespace-normal text-left"
          onClick={(e) => e.stopPropagation()}
        >
          <FileText className="w-3 h-3 text-gray-400 shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="font-medium text-gray-900 truncate block">{source.documentName}</span>
            {relevancePct !== null && (
              <span className="text-gray-500 text-[10px]">Source {n} · {relevancePct}% match</span>
            )}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onToggle()
            }}
            aria-label="Close"
            className="ml-1 text-gray-400 hover:text-gray-600 shrink-0"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
    </span>
  )
}
