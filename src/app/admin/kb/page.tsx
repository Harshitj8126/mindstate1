"use client"
import { useEffect, useState } from "react"
import { Loader2, Search, BookOpen, Plus } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "sonner"

export default function AdminKbPage() {
  const [articles, setArticles] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState("")
  const [body, setBody] = useState("")
  const [category, setCategory] = useState("common_support_answers")
  const [creating, setCreating] = useState(false)

  const load = (searchVal?: string) => {
    setLoading(true)
    const token = localStorage.getItem("admin_token")
    const qs = new URLSearchParams({ limit: "50" })
    if (searchVal) qs.set("search", searchVal)
    fetch(`/api/v1/admin/kb?${qs.toString()}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setArticles(d.rows || []); setLoading(false) })
      .catch(() => { toast.error("Failed to load"); setLoading(false) })
  }
  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    if (!title.trim() || !body.trim()) return
    setCreating(true)
    const token = localStorage.getItem("admin_token")
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + "-" + Date.now().toString(36)
    try {
      const res = await fetch("/api/v1/admin/kb", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, category, slug }),
      })
      if (res.ok) { toast.success("Article created"); setShowCreate(false); setTitle(""); setBody(""); load() }
      else { const d = await res.json(); toast.error(d.error || "Failed") }
    } catch { toast.error("Failed") } finally { setCreating(false) }
  }

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold flex items-center gap-2"><BookOpen className="w-5 h-5" /> Internal KB ({articles.length})</h1>
        <Button onClick={() => setShowCreate(!showCreate)}><Plus className="w-4 h-4 mr-2" /> New Article</Button>
      </div>
      {showCreate && (
        <Card className="p-4 space-y-3">
          <div><Label>Title</Label><Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Article title..." /></div>
          <div><Label>Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="onboarding_playbooks">Onboarding Playbooks</SelectItem>
                <SelectItem value="common_support_answers">Common Support Answers</SelectItem>
                <SelectItem value="integration_setup_guides">Integration Setup Guides</SelectItem>
                <SelectItem value="billing_policies">Billing Policies</SelectItem>
                <SelectItem value="compliance_procedures">Compliance Procedures</SelectItem>
                <SelectItem value="incident_response_runbooks">Incident Response Runbooks</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div><Label>Body (Markdown)</Label><textarea className="w-full min-h-[200px] p-2 border rounded text-sm" value={body} onChange={e => setBody(e.target.value)} placeholder="Article body in markdown..." /></div>
          <Button onClick={handleCreate} disabled={creating}>{creating ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null} Create Article</Button>
        </Card>
      )}
      <div className="relative"><Search className="w-4 h-4 absolute left-2.5 top-2.5 text-muted-foreground" />
        <Input value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => e.key === "Enter" && load(search)} placeholder="Search articles..." className="pl-8 w-64" /></div>
      <Card><CardContent className="p-0"><table className="w-full text-sm">
        <thead className="bg-muted/50"><tr><th className="text-left p-3">Title</th><th className="text-left p-3">Category</th><th className="text-left p-3">Version</th><th className="text-left p-3">Updated</th></tr></thead>
        <tbody>{articles.map(a => (
          <tr key={a.id} className="border-b hover:bg-muted/30">
            <td className="p-3 font-medium">{a.title}</td><td className="p-3"><Badge variant="outline">{a.category}</Badge></td>
            <td className="p-3">v{a.version}</td><td className="p-3 text-xs">{new Date(a.updatedAt).toLocaleString("en-IN")}</td>
          </tr>))}</tbody>
      </table></CardContent></Card>
    </div>
  )
}
