"use client"

import { useEffect, useState } from "react"
import { Bot, Plus, Trash2, Check, AlertCircle, Copy } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter, DialogDescription } from "@/components/ui/dialog"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

interface Agent {
  id: string
  name: string
  brandColor: string
  tone: string
  isActive: boolean
  createdAt: string
  _count?: { documents: number; conversations: number }
}

export function AgentManager({ me, onRefresh, onSelectAgent }: { me: MeResponse; onRefresh: () => void; onSelectAgent?: (id: string) => void }) {
  const [agents, setAgents] = useState<Agent[]>([])
  const [loading, setLoading] = useState(true)
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState("")
  const [creating, setCreating] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Agent | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const load = () => {
    api.get<{ chatbots: Agent[] }>("/api/v1/chatbots").then((d) => {
      setAgents(d.chatbots)
      // Default-select the first chatbot (the one currently configured in `me`)
      if (d.chatbots.length > 0) {
        const current = d.chatbots.find((b) => b.id === me.chatbot?.id) || d.chatbots[0]
        setSelectedId(current.id)
      }
    }).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [])

  const handleCreate = async () => {
    if (!newName.trim()) return
    setCreating(true)
    try {
      await api.post("/api/v1/chatbots", { name: newName.trim() })
      toast.success(`Agent "${newName.trim()}" created!`)
      setNewName("")
      setCreateOpen(false)
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (agent: Agent) => {
    try {
      await api.delete(`/api/v1/chatbots/${agent.id}`)
      toast.success(`Agent "${agent.name}" deleted`)
      setDeleteTarget(null)
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  const handleSelect = (id: string) => {
    setSelectedId(id)
    onSelectAgent?.(id)
  }

  const maxAgents = me.plan?.maxChatbots || 1
  const canCreateMore = maxAgents === 0 || agents.length < maxAgents

  if (loading) return <div className="text-sm text-muted-foreground animate-pulse">Loading agents…</div>

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle className="text-base flex items-center gap-2">
            <Bot className="w-4 h-4" /> Your AI Agents ({agents.length}{maxAgents > 0 ? `/${maxAgents}` : ""})
          </CardTitle>
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogTrigger asChild>
              <Button size="sm" className="bg-brand hover:bg-brand/90 text-brand-foreground" disabled={!canCreateMore}>
                <Plus className="w-4 h-4 mr-1" /> New Agent
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Create a new AI agent</DialogTitle>
                <DialogDescription>Each agent has its own knowledge base, persona, and embed code. Useful for different product lines, branches, or departments.</DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-2">
                <div className="space-y-1.5">
                  <Label htmlFor="agentName">Agent name</Label>
                  <Input id="agentName" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Sharma AI, Support Bot, Orders AI" maxLength={40} onKeyDown={(e) => e.key === "Enter" && handleCreate()} />
                  <div className="text-xs text-muted-foreground">Customers see this name in the chat widget and WhatsApp.</div>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
                <Button onClick={handleCreate} disabled={creating || !newName.trim()} className="bg-brand hover:bg-brand/90 text-brand-foreground">
                  {creating ? "Creating…" : "Create agent"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>
      <CardContent>
        {!canCreateMore && (
          <div className="mb-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>You've reached the {maxAgents} agent limit on your {me.plan?.name} plan. Upgrade to create more agents.</span>
          </div>
        )}
        {agents.length === 0 ? (
          <div className="text-center py-6 text-sm text-muted-foreground">No agents yet. Create your first one.</div>
        ) : (
          <div className="space-y-2">
            {agents.map((agent) => (
              <div
                key={agent.id}
                className={cn(
                  "flex items-center gap-3 p-3 rounded-lg border transition-colors cursor-pointer",
                  selectedId === agent.id ? "border-brand border-2 bg-brand/5" : "hover:bg-accent/30"
                )}
                onClick={() => handleSelect(agent.id)}
              >
                <div className="flex items-center justify-center w-10 h-10 rounded-full text-white text-sm font-medium shrink-0" style={{ backgroundColor: agent.brandColor }}>
                  {agent.name.charAt(0).toUpperCase()}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm truncate">{agent.name}</span>
                    {agent.isActive && <Badge className="bg-green-100 text-green-700 hover:bg-green-100 text-[10px]">Active</Badge>}
                    {agent.id === me.chatbot?.id && <Badge variant="secondary" className="text-[10px]">Default</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-2">
                    <span className="capitalize">{agent.tone}</span>
                    <span>·</span>
                    <span>{agent._count?.documents || 0} docs</span>
                    <span>·</span>
                    <span>{agent._count?.conversations || 0} convos</span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation()
                      const code = `<script src="${typeof window !== "undefined" ? window.location.origin : ""}/widget/embed.js?chatbot_id=${agent.id}"></script>`
                      navigator.clipboard.writeText(code)
                      toast.success("Embed code copied!")
                    }}
                    title="Copy embed code"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                  {agents.length > 1 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={(e) => { e.stopPropagation(); setDeleteTarget(agent) }}
                      className="text-red-500 hover:text-red-600"
                      title="Delete agent"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete "{deleteTarget?.name}"?</DialogTitle>
            <DialogDescription>
              This will permanently delete the agent, all its documents, indexed content, and conversations. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={() => deleteTarget && handleDelete(deleteTarget)}>
              <Trash2 className="w-4 h-4 mr-1" /> Delete agent
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
