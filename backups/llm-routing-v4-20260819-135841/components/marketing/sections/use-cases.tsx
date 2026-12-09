"use client"

import { ArrowRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { useCaseGrid } from "../content"
import * as Icons from "lucide-react"
import type { MarketingSection } from "@/lib/store"

export function UseCases({ onNavSelect }: { onNavSelect: (s: MarketingSection) => void }) {
  return (
    <section id="use-cases" className="py-16 md:py-24 bg-secondary/20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Use cases</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Built for your business type</h2>
          <p className="text-lg text-muted-foreground">
            From a kirana store in Surat to a medical store in Jaipur — every Indian small business can have its own AI. Click your business type to see a worked example.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {useCaseGrid.map((uc) => {
            const Icon = (Icons as any)[uc.icon] || Icons.Store
            return (
              <button key={uc.id} onClick={() => onNavSelect(uc.id as MarketingSection)} className="text-left">
                <Card className="h-full hover:border-brand/40 hover:shadow-md transition-all cursor-pointer">
                  <CardContent className="p-5">
                    <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand/10 text-brand mb-3">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="font-semibold mb-1">{uc.title}</div>
                    <div className="text-xs text-muted-foreground mb-3 line-clamp-2">{uc.desc}</div>
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground">{uc.botName}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-muted-foreground" />
                    </div>
                  </CardContent>
                </Card>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
