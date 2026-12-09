"use client"

import { Sparkles, Mail, Phone, MapPin } from "lucide-react"
import type { MarketingSection } from "@/lib/store"

export function Footer({ onNavSelect }: { onNavSelect: (s: MarketingSection) => void }) {
  return (
    <footer className="border-t bg-secondary/30 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-8">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2 mb-3">
              <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-brand text-brand-foreground">
                <Sparkles className="w-4 h-4" />
              </div>
              <span className="font-bold tracking-tight">MindStack<span className="text-brand"> AI</span></span>
            </div>
            <p className="text-sm text-muted-foreground mb-3">Powering India's Small Businesses with Personalized AI.</p>
            <div className="space-y-1 text-xs text-muted-foreground">
              <div className="flex items-center gap-2"><Mail className="w-3 h-3" /> support@mindstack.ai</div>
              <div className="flex items-center gap-2"><Phone className="w-3 h-3" /> +91 90000 00000</div>
              <div className="flex items-center gap-2"><MapPin className="w-3 h-3" /> Ahmedabad, Gujarat, India</div>
            </div>
          </div>

          <div>
            <div className="text-sm font-semibold mb-3">Product</div>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li><button onClick={() => onNavSelect("product-ai")} className="hover:text-foreground">MindStack AI</button></li>
              <li><button onClick={() => onNavSelect("product-live")} className="hover:text-foreground">MindStack Live</button></li>
              <li><button onClick={() => onNavSelect("pricing")} className="hover:text-foreground">Pricing</button></li>
              <li><button onClick={() => onNavSelect("integrations")} className="hover:text-foreground">Integrations</button></li>
            </ul>
          </div>

          <div>
            <div className="text-sm font-semibold mb-3">Use Cases</div>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li><button onClick={() => onNavSelect("use-case-restaurant")} className="hover:text-foreground">Restaurants</button></li>
              <li><button onClick={() => onNavSelect("use-case-medical")} className="hover:text-foreground">Medical Stores</button></li>
              <li><button onClick={() => onNavSelect("use-case-retail")} className="hover:text-foreground">Retail / Kirana</button></li>
              <li><button onClick={() => onNavSelect("use-case-coaching")} className="hover:text-foreground">Coaching</button></li>
            </ul>
          </div>

          <div>
            <div className="text-sm font-semibold mb-3">Company</div>
            <ul className="space-y-2 text-sm text-muted-foreground">
              <li><button onClick={() => onNavSelect("home")} className="hover:text-foreground">About</button></li>
              <li><button onClick={() => onNavSelect("home")} className="hover:text-foreground">Blog</button></li>
              <li><button onClick={() => onNavSelect("home")} className="hover:text-foreground">Privacy Policy</button></li>
              <li><button onClick={() => onNavSelect("home")} className="hover:text-foreground">Terms of Service</button></li>
            </ul>
          </div>
        </div>

        <div className="border-t pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-muted-foreground">
          <div>© 2025 MindStack AI / TRIPLE A. All Rights Reserved.</div>
          <div className="flex items-center gap-4">
            <span>GST HSN: 998314</span>
            <span>DPDP Act 2023 Compliant</span>
          </div>
        </div>
      </div>
    </footer>
  )
}
