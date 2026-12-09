"use client"

import { Database, CheckCircle2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { INTEGRATIONS } from "../content"
import { Button } from "@/components/ui/button"

export function Integrations({ fullPage = false }: { fullPage?: boolean }) {
  return (
    <section id="integrations" className={fullPage ? "" : "py-16 md:py-24"}>
      <div className={fullPage ? "" : "max-w-7xl mx-auto px-4 sm:px-6"}>
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Integrations</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Works with the POS you already use</h2>
          <p className="text-lg text-muted-foreground">
            Tally is used by an estimated 2 million Indian businesses. We support Tally, Vyapar, Petpooja, Marg, Zoho, UrbanPiper — and a universal CSV fallback that works for 100% of businesses.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {INTEGRATIONS.map((pos) => (
            <Card key={pos.name} className={pos.available ? "" : "opacity-60"}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand/10 text-brand">
                    <Database className="w-5 h-5" />
                  </div>
                  {pos.available && (
                    <span className="flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full bg-brand/10 text-brand font-medium">
                      <CheckCircle2 className="w-3 h-3" /> Available
                    </span>
                  )}
                </div>
                <div className="font-semibold mb-1">{pos.name}</div>
                <div className="text-xs text-muted-foreground mb-3">{pos.businessType}</div>
                <div className="space-y-1 text-xs">
                  <div className="flex justify-between"><span className="text-muted-foreground">Method</span><span className="text-right">{pos.method}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Sync</span><span>{pos.syncMode}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Interval</span><span>{pos.interval}</span></div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {fullPage && (
          <div className="mt-12 text-center">
            <p className="text-sm text-muted-foreground mb-4">Don't see your POS? The universal CSV upload works with any system that can export a file.</p>
          </div>
        )}
      </div>
    </section>
  )
}
