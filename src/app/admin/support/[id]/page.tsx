"use client"
import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { Loader2, ArrowLeft, Send, CheckCircle, AlertCircle, UserCheck } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"

export default function AdminTicketDetailPage() {
  const params = useParams(); const router = useRouter()
  const [ticket, setTicket] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState("")
  const [isInternal, setIsInternal] = useState(false)
  const id = params.id as string
  const token = typeof window !== "undefined" ? localStorage.getItem("admin_token") : null

  const load = () => {
    fetch(`/api/v1/admin/support/tickets/${id}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.json()).then(d => { setTicket(d.ticket); setLoading(false) })
      .catch(() => { toast.error("Failed to load ticket"); setLoading(false) })
  }
  useEffect(() => { load() }, [id])

  const doAction = async (action: string) => {
    const res = await fetch(`/api/v1/admin/support/tickets/${id}/${action}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) { toast.success(`${action} done`); load() } else toast.error(`Failed to ${action}`)
  }

  const sendMessage = async () => {
    if (!message.trim()) return
    const res = await fetch(`/api/v1/admin/support/tickets/${id}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ body: message, isInternal })
    })
    if (res.ok) { setMessage(""); toast.success("Message sent"); load() } else toast.error("Failed to send")
  }

  if (loading) return <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
  if (!ticket) return <div className="text-center text-muted-foreground p-8">Ticket not found</div>

  return (
    <div className="space-y-4">
      <Button variant="ghost" onClick={() => router.push("/admin/support")}><ArrowLeft className="w-4 h-4 mr-2" /> Back</Button>
      <div className="flex justify-between">
        <div><h1 className="text-xl font-bold">{ticket.subject}</h1>
          <div className="flex gap-2 mt-1">
            <Badge variant="outline">{ticket.category}</Badge>
            <Badge>{ticket.priority}</Badge>
            <Badge>{ticket.status}</Badge>
          </div></div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => doAction("assign")}><UserCheck className="w-4 h-4 mr-1" /> Assign</Button>
          <Button size="sm" variant="outline" onClick={() => doAction("escalate")}><AlertCircle className="w-4 h-4 mr-1" /> Escalate</Button>
          <Button size="sm" variant="default" onClick={() => doAction("resolve")}><CheckCircle className="w-4 h-4 mr-1" /> Resolve</Button>
        </div>
      </div>
      <Card><CardHeader><CardTitle className="text-sm">Conversation</CardTitle></CardHeader>
        <CardContent className="space-y-3 max-h-96 overflow-y-auto">
          <div className="p-3 bg-muted/30 rounded"><p className="text-sm">{ticket.body}</p><p className="text-xs text-muted-foreground mt-1">Tenant — {new Date(ticket.createdAt).toLocaleString("en-IN")}</p></div>
          {ticket.messages?.map((m: any) => (
            <div key={m.id} className={`p-3 rounded ${m.isInternal ? "bg-yellow-50 border border-yellow-200" : m.fromAdminId ? "bg-blue-50" : "bg-muted/30"}`}>
              <p className="text-sm">{m.body}</p>
              <p className="text-xs text-muted-foreground mt-1">{m.isInternal ? "Internal note" : m.fromAdminId ? "Admin" : "Tenant"} — {new Date(m.createdAt).toLocaleString("en-IN")}</p>
            </div>
          ))}
        </CardContent></Card>
      <Card><CardContent className="space-y-2">
        <Label>Reply</Label>
        <Input value={message} onChange={e => setMessage(e.target.value)} placeholder="Type your response..." />
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={isInternal} onChange={e => setIsInternal(e.target.checked)} /> Internal note</label>
          <Button onClick={sendMessage}><Send className="w-4 h-4 mr-1" /> Send</Button>
        </div>
      </CardContent></Card>
    </div>
  )
}
