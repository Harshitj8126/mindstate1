"use client"

import { HOW_IT_WORKS } from "../content"
import * as Icons from "lucide-react"

export function HowItWorks() {
  return (
    <section className="py-16 md:py-24 bg-secondary/20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">How it works</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">Live in 15 minutes. No developer needed.</h2>
          <p className="text-lg text-muted-foreground">Three steps. No coding. No technical setup. Your AI is talking to customers before lunch.</p>
        </div>

        <div className="grid md:grid-cols-3 gap-8 relative">
          {HOW_IT_WORKS.map((step, i) => {
            const Icon = (Icons as any)[step.icon] || Icons.Upload
            return (
              <div key={step.step} className="relative">
                {i < HOW_IT_WORKS.length - 1 && (
                  <div className="hidden md:block absolute top-8 left-[60%] w-full h-px border-t-2 border-dashed border-border" />
                )}
                <div className="relative bg-background rounded-2xl border p-6 h-full">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-brand text-brand-foreground font-bold text-lg">
                      {step.step}
                    </div>
                    <Icon className="w-6 h-6 text-brand" />
                  </div>
                  <h3 className="font-semibold text-lg mb-2">{step.title}</h3>
                  <p className="text-sm text-muted-foreground">{step.desc}</p>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </section>
  )
}
