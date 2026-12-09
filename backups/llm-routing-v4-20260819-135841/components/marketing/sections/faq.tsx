"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { FAQ_ITEMS } from "../content"
import { cn } from "@/lib/utils"

export function FAQ() {
  const [open, setOpen] = useState<number | null>(0)

  return (
    <section className="py-16 md:py-24">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <div className="text-center mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">FAQ</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Questions, answered</h2>
          <p className="text-lg text-muted-foreground">Everything you need to know before signing up.</p>
        </div>

        <div className="space-y-2">
          {FAQ_ITEMS.map((item, i) => (
            <div key={i} className="border rounded-lg overflow-hidden">
              <button
                onClick={() => setOpen(open === i ? null : i)}
                className="flex items-center justify-between w-full p-4 text-left hover:bg-accent/50 transition-colors"
              >
                <span className="font-medium text-sm pr-4">{item.q}</span>
                <ChevronDown className={cn("w-4 h-4 shrink-0 transition-transform", open === i && "rotate-180")} />
              </button>
              {open === i && (
                <div className="px-4 pb-4 text-sm text-muted-foreground leading-relaxed">{item.a}</div>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
