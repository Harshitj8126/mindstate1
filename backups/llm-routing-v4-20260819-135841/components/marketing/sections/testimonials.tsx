"use client"

import { Quote, Star } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { TESTIMONIALS } from "../content"

export function Testimonials() {
  return (
    <section className="py-16 md:py-24 bg-secondary/20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Customer stories</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Built with real Indian small business owners</h2>
          <p className="text-lg text-muted-foreground">Rahul, Priya, and Arjun are the three customers we built this for. Their problems are real. Their solutions are working.</p>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {TESTIMONIALS.map((t) => (
            <Card key={t.name}>
              <CardContent className="p-6">
                <div className="flex items-center gap-1 mb-3">
                  {[...Array(5)].map((_, i) => <Star key={i} className="w-4 h-4 fill-amber-400 text-amber-400" />)}
                </div>
                <Quote className="w-6 h-6 text-brand/30 mb-2" />
                <p className="text-sm mb-4 italic leading-relaxed">"{t.quote}"</p>
                <div className="border-t pt-3">
                  <div className="font-semibold text-sm">{t.name}</div>
                  <div className="text-xs text-muted-foreground">{t.role}</div>
                  <div className="text-[11px] text-muted-foreground mt-1">{t.business}</div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </section>
  )
}
