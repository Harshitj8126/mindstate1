"use client"

import { Bot, Database, MessageCircle, CheckCircle2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"

export function ProductOverview() {
  return (
    <section className="py-16 md:py-24">
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-wider text-brand mb-3">Two products. One platform.</div>
          <h2 className="text-3xl md:text-4xl font-bold tracking-tight mb-4">
            MindStack AI + MindStack Live = MindStack Complete
          </h2>
          <p className="text-lg text-muted-foreground">
            A white-label AI chatbot that knows your business, plus live inventory sync from your POS. Together, your AI never says "in stock" when it isn't.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6 mb-8">
          <Card className="border-2 hover:border-brand/40 transition-colors">
            <CardContent className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand/10 text-brand">
                  <Bot className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-semibold text-lg">MindStack AI</div>
                  <div className="text-xs text-muted-foreground">White-Label Chatbot</div>
                </div>
              </div>
              <p className="text-sm text-muted-foreground mb-4">
                Your business gets its own branded AI — grounded in your documents, speaking Hindi + English, available 24/7 on WhatsApp and your website.
              </p>
              <ul className="space-y-2 text-sm">
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> RAG-powered: answers ONLY from your documents</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> White-label: customers see your brand, never "MindStack"</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> Hindi + English + Hinglish native</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> From ₹499/month</li>
              </ul>
            </CardContent>
          </Card>

          <Card className="border-2 hover:border-brand/40 transition-colors">
            <CardContent className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="flex items-center justify-center w-10 h-10 rounded-xl bg-brand/10 text-brand">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-semibold text-lg">MindStack Live</div>
                  <div className="text-xs text-muted-foreground">Inventory Sync</div>
                </div>
              </div>
              <p className="text-sm text-muted-foreground mb-4">
                Live stock and pricing from Tally, Vyapar, Petpooja, Marg, Zoho, UrbanPiper, or CSV — synced automatically to WhatsApp catalogue and your website widget.
              </p>
              <ul className="space-y-2 text-sm">
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> Tally desktop agent (Windows .exe, 15-min sync)</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> WhatsApp Catalogue auto-sync</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> Low-stock alerts to your phone</li>
                <li className="flex items-start gap-2"><CheckCircle2 className="w-4 h-4 text-brand shrink-0 mt-0.5" /> From ₹299/month</li>
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="rounded-xl border-2 border-dashed border-brand/40 bg-brand/5 p-6 text-center">
          <div className="flex items-center justify-center gap-2 mb-2">
            <MessageCircle className="w-5 h-5 text-brand" />
            <span className="font-semibold text-lg">MindStack Complete (Bundle)</span>
          </div>
          <p className="text-sm text-muted-foreground max-w-2xl mx-auto">
            Both products together — the AI's answers are always accurate because they pull from live synced inventory. Default pricing shown to new customers. From ₹699/month.
          </p>
        </div>
      </div>
    </section>
  )
}
