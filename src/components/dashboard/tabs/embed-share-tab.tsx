"use client"

import { useEffect, useState } from "react"
import { Code2, Copy, QrCode, MessageSquare, Share2, Check, Bot, ExternalLink } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"

interface Agent {
  id: string
  name: string
  brandColor: string
  _count?: { documents: number; conversations: number }
}

export function EmbedShareTab({ me }: { me: MeResponse }) {
  const [agents, setAgents] = useState<Agent[]>([])
  const [selectedAgentId, setSelectedAgentId] = useState<string | undefined>(me.chatbot?.id)
  const [copied, setCopied] = useState(false)
  const [testWindow, setTestWindow] = useState(false)

  useEffect(() => {
    api.get<{ chatbots: Agent[] }>("/api/v1/chatbots").then((d) => {
      setAgents(d.chatbots)
      if (!selectedAgentId && d.chatbots.length > 0) {
        const current = d.chatbots.find((b) => b.id === me.chatbot?.id) || d.chatbots[0]
        setSelectedAgentId(current.id)
      }
    }).catch(() => {})
  }, [])

  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-domain.com"
  const chatbotId = selectedAgentId || me.chatbot?.id || "YOUR_BOT_ID"
  const widgetCode = `<script src="${origin}/widget/embed.js?chatbot_id=${chatbotId}"></script>`
  const whatsappLink = me.tenant.whatsappNumber ? `https://wa.me/${me.tenant.whatsappNumber.replace(/[^0-9]/g, "")}` : "https://wa.me/919000000000"
  const demoLink = `${origin}/widget-test.html`
  const selectedAgent = agents.find((a) => a.id === selectedAgentId)

  const copy = (text: string, label: string) => {
    navigator.clipboard.writeText(text)
    setCopied(true)
    toast.success(`${label} copied to clipboard`)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="space-y-6">
      {/* Agent selector */}
      {agents.length > 1 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-brand" />
                <span className="text-sm font-medium">Embed code for:</span>
              </div>
              <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
                <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: a.brandColor }} />
                        {a.name}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="widget">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="widget"><Code2 className="w-4 h-4 mr-2" /> Website Widget</TabsTrigger>
          <TabsTrigger value="whatsapp"><MessageSquare className="w-4 h-4 mr-2" /> WhatsApp</TabsTrigger>
          <TabsTrigger value="demo"><Share2 className="w-4 h-4 mr-2" /> Test & Demo</TabsTrigger>
        </TabsList>

        <TabsContent value="widget" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Embed on your website — single line of code</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Paste this single line of code into your website's HTML, just before the closing <code>&lt;/body&gt;</code> tag. The widget loads asynchronously in a Shadow DOM (won't conflict with your site's CSS) and won't slow down your page.
              </p>
              <div className="relative">
                <pre className="bg-secondary rounded-lg p-4 pr-12 text-xs overflow-x-auto font-mono"><code>{widgetCode}</code></pre>
                <Button size="sm" variant="ghost" className="absolute top-2 right-2" onClick={() => copy(widgetCode, "Widget code")}>
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </Button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3 pt-2">
                <div className="p-3 rounded-lg border bg-secondary/30">
                  <div className="text-xs font-medium mb-1">✓ Shadow DOM isolated</div>
                  <div className="text-[11px] text-muted-foreground">No CSS conflicts with your site</div>
                </div>
                <div className="p-3 rounded-lg border bg-secondary/30">
                  <div className="text-xs font-medium mb-1">✓ Async loaded (~8KB)</div>
                  <div className="text-[11px] text-muted-foreground">Won't slow your page</div>
                </div>
                <div className="p-3 rounded-lg border bg-secondary/30">
                  <div className="text-xs font-medium mb-1">✓ Mobile responsive</div>
                  <div className="text-[11px] text-muted-foreground">Works on all screen sizes</div>
                </div>
                <div className="p-3 rounded-lg border bg-secondary/30">
                  <div className="text-xs font-medium mb-1">✓ Session persistence</div>
                  <div className="text-[11px] text-muted-foreground">Conversations survive page reloads</div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Installation guides</CardTitle></CardHeader>
            <CardContent className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { platform: "WordPress", steps: "Add a 'Custom HTML' block in any page or post, paste the code." },
                { platform: "Wix", steps: "Add → Embed → Custom Widget, paste the code." },
                { platform: "Shopify", steps: "Online Store → Themes → Edit code → theme.liquid, paste before </body>." },
                { platform: "Squarespace", steps: "Settings → Advanced → Code Injection → Footer, paste the code." },
                { platform: "Raw HTML", steps: "Paste before the closing </body> tag of any HTML page." },
                { platform: "Blogger", steps: "Theme → Edit HTML, paste before </body>." },
              ].map((g) => (
                <div key={g.platform} className="p-3 rounded-lg border">
                  <div className="font-medium text-sm mb-1">{g.platform}</div>
                  <div className="text-xs text-muted-foreground">{g.steps}</div>
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="whatsapp" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">WhatsApp Business Integration</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Connect your WhatsApp Business number so customers can chat with your AI directly on WhatsApp. The AI uses the same knowledge base as your website widget. Meta WhatsApp Cloud API integration requires a Meta Business Manager account.
              </p>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label>Your WhatsApp Business number</Label>
                  <Input defaultValue={me.tenant.whatsappNumber || ""} placeholder="+91 90000 00000" />
                </div>
                <div className="space-y-1.5">
                  <Label>Direct WhatsApp link (wa.me)</Label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input value={whatsappLink} readOnly />
                    <Button variant="outline" onClick={() => copy(whatsappLink, "WhatsApp link")} className="shrink-0"><Copy className="w-4 h-4" /></Button>
                  </div>
                </div>
                <Button className="bg-brand hover:bg-brand/90 text-brand-foreground">Connect WhatsApp Business API</Button>
              </div>
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                <strong>Note:</strong> WhatsApp Business API setup requires Meta verification (1-3 days). Your website widget works immediately — no waiting. We recommend deploying the website widget first, then connecting WhatsApp.
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="demo" className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="text-base">Test your widget live</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">
                Open this test page in a new tab to see exactly how your embedded widget will look and behave on a customer's website. The widget is fully functional — you can chat with your AI in real-time.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <Button onClick={() => window.open(demoLink, "_blank")} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  <ExternalLink className="w-4 h-4 mr-2" /> Open live test page
                </Button>
                <Button variant="outline" onClick={() => copy(demoLink, "Test page link")}>
                  <Copy className="w-4 h-4 mr-2" /> Copy test link
                </Button>
              </div>
              <div className="p-4 rounded-lg border bg-secondary/30">
                <div className="text-sm font-medium mb-2">Currently embedding:</div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full text-white text-xs font-medium" style={{ backgroundColor: selectedAgent?.brandColor || me.chatbot?.brandColor || "#145A32" }}>
                    {(selectedAgent?.name || me.chatbot?.name || "A").charAt(0)}
                  </div>
                  <div>
                    <div className="text-sm font-medium">{selectedAgent?.name || me.chatbot?.name || "AI Assistant"}</div>
                    <div className="text-[11px] text-muted-foreground">{selectedAgent?._count?.documents || 0} documents indexed</div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Shareable demo link</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">Share this link on WhatsApp, Instagram, or anywhere — customers can try your AI without visiting your website.</p>
              <div className="flex gap-2">
                <Input value={demoLink} readOnly />
                <Button variant="outline" onClick={() => copy(demoLink, "Demo link")}><Copy className="w-4 h-4" /></Button>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg border text-center">
                  <QrCode className="w-16 h-16 mx-auto mb-2 text-muted-foreground" />
                  <div className="text-xs text-muted-foreground">QR Code for printing</div>
                  <Button variant="outline" size="sm" className="mt-2">Download QR</Button>
                </div>
                <div className="p-4 rounded-lg border text-center flex flex-col justify-center">
                  <Share2 className="w-8 h-8 mx-auto mb-2 text-brand" />
                  <div className="text-sm font-medium">Share on social</div>
                  <div className="flex gap-2 justify-center mt-2">
                    <Button variant="outline" size="sm">WhatsApp</Button>
                    <Button variant="outline" size="sm">Instagram</Button>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  )
}
