"use client"

import { BUSINESS_TYPES_SOCIAL } from "../content"
import * as Icons from "lucide-react"

export function SocialProof() {
  return (
    <section className="border-y bg-secondary/30">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8">
        <p className="text-center text-xs uppercase tracking-wider text-muted-foreground mb-6">
          Built for every kind of Indian small business
        </p>
        <div className="grid grid-cols-3 md:grid-cols-6 gap-6">
          {BUSINESS_TYPES_SOCIAL.map((b) => {
            const Icon = (Icons as any)[b.icon] || Icons.Store
            return (
              <div key={b.label} className="flex flex-col items-center gap-2 text-center">
                <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-background border">
                  <Icon className="w-5 h-5 text-brand" />
                </div>
                <span className="text-xs font-medium text-muted-foreground">{b.label}</span>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
