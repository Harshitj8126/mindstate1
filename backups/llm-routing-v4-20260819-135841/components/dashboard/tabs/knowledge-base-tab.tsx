"use client"

import { useEffect, useState, useRef } from "react"
import { Upload, FileText, Trash2, Loader2, CheckCircle2, AlertCircle, Search, File, Bot } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { api, type MeResponse } from "@/lib/api-client"
import { toast } from "sonner"

interface Doc {
  id: string
  originalName: string
  fileType: string
  status: string
  chunkCount: number
  pageCount: number
  errorMessage: string | null
  createdAt: string
  chatbotId: string
}

interface Agent {
  id: string
  name: string
  brandColor: string
  _count?: { documents: number; conversations: number }
}

export function KnowledgeBaseTab({ me, onRefresh }: { me: MeResponse; onRefresh: () => void }) {
  const [docs, setDocs] = useState<Doc[]>([])
  const [agents, setAgents] = useState<Agent[]>([])
  const [selectedAgentId, setSelectedAgentId] = useState<string | undefined>(me.chatbot?.id)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [search, setSearch] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)

  const loadAgents = () => {
    api.get<{ chatbots: Agent[] }>("/api/v1/chatbots").then((d) => {
      setAgents(d.chatbots)
      if (!selectedAgentId && d.chatbots.length > 0) {
        const current = d.chatbots.find((b) => b.id === me.chatbot?.id) || d.chatbots[0]
        setSelectedAgentId(current.id)
      }
    }).catch(() => {})
  }

  const load = () => {
    api.get<{ documents: Doc[] }>("/api/v1/documents").then((d) => setDocs(d.documents)).catch(() => {}).finally(() => setLoading(false))
  }

  useEffect(() => { loadAgents(); load() }, [])

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file || !selectedAgentId) return
    setUploading(true)
    try {
      const formData = new FormData()
      formData.append("file", file)
      formData.append("chatbotId", selectedAgentId)
      const res = await api.upload<{ document: { method?: string; warnings?: string[]; pageCount: number; chunkCount: number } }>("/api/v1/documents/upload", formData)
      const methodLabel: Record<string, string> = {
        "pdf-text": "PDF text extracted",
        "pdf-raw": "PDF raw text extracted",
        "docx": "DOCX extracted",
        "xlsx": "XLSX extracted",
        "csv": "CSV extracted",
        "txt": "Text file",
      }
      const method = res.document?.method ? methodLabel[res.document.method] || res.document.method : ""
      const warningMsg = res.document?.warnings?.length ? ` (${res.document.warnings.length} warnings)` : ""
      toast.success(`"${file.name}" uploaded! ${method} · ${res.document?.pageCount || 0} pages · ${res.document?.chunkCount || 0} chunks${warningMsg}`)
      if (res.document?.warnings?.length) {
        res.document.warnings.forEach((w) => toast.warning(w))
      }
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ""
    }
  }

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"? This removes all indexed content. Your AI will no longer be able to answer questions from this document.`)) return
    try {
      await api.delete(`/api/v1/documents/${id}`)
      toast.success("Document deleted")
      load()
      onRefresh()
    } catch (err: any) {
      toast.error(err.message)
    }
  }

  // Filter docs by selected agent
  const agentDocs = selectedAgentId ? docs.filter((d) => d.chatbotId === selectedAgentId) : docs
  const filtered = agentDocs.filter((d) => d.originalName.toLowerCase().includes(search.toLowerCase()))
  const totalChunks = agentDocs.reduce((s, d) => s + d.chunkCount, 0)
  const totalPages = agentDocs.reduce((s, d) => s + d.pageCount, 0)

  return (
    <div className="space-y-6">
      {/* Agent selector */}
      {agents.length > 1 && (
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-brand" />
                <span className="text-sm font-medium">Managing knowledge base for:</span>
              </div>
              <Select value={selectedAgentId} onValueChange={setSelectedAgentId}>
                <SelectTrigger className="w-64"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <span className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full inline-block" style={{ backgroundColor: a.brandColor }} />
                        {a.name} ({a._count?.documents || 0} docs)
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-3 gap-4">
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Total Documents</div><div className="text-2xl font-bold">{agentDocs.length}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Total Chunks</div><div className="text-2xl font-bold">{totalChunks}</div></CardContent></Card>
        <Card><CardContent className="p-4"><div className="text-xs text-muted-foreground">Total Pages</div><div className="text-2xl font-bold">{totalPages}</div></CardContent></Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upload Document</CardTitle>
        </CardHeader>
        <CardContent>
          <label className="cursor-pointer block">
            <div className="flex flex-col items-center justify-center gap-2 border-2 border-dashed border-border hover:border-brand/40 hover:bg-brand/5 rounded-lg p-8 transition-colors">
              {uploading ? <Loader2 className="w-8 h-8 animate-spin text-brand" /> : <Upload className="w-8 h-8 text-muted-foreground" />}
              <div className="text-sm font-medium">{uploading ? "Uploading & indexing…" : "Click to upload or drag & drop"}</div>
              <div className="text-xs text-muted-foreground">PDF, DOCX, XLSX, CSV, TXT · max 25 MB</div>
              <div className="text-[11px] text-muted-foreground mt-1">Document will be indexed for: <span className="font-medium text-brand">{agents.find((a) => a.id === selectedAgentId)?.name || "your AI"}</span></div>
            </div>
            <input ref={fileRef} type="file" className="hidden" accept=".pdf,.docx,.xlsx,.csv,.txt" onChange={handleUpload} disabled={uploading} />
          </label>
          <div className="mt-3 p-3 rounded-lg bg-secondary/50 text-xs text-muted-foreground">
            <strong>How it works:</strong> When you upload a document, our system extracts the text, splits it into searchable chunks, and builds a TF-IDF index. Your AI agent then retrieves the most relevant chunks to answer customer questions accurately. The index syncs instantly — new documents are queryable within seconds.
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">Documents ({agentDocs.length})</CardTitle>
            <div className="relative w-64">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input placeholder="Search documents…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9 h-8 text-sm" />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-sm text-muted-foreground animate-pulse">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-10">
              <FileText className="w-10 h-10 mx-auto text-muted-foreground/50 mb-3" />
              <div className="text-sm text-muted-foreground">{agentDocs.length === 0 ? "No documents for this agent yet. Upload your first one above." : "No documents match your search."}</div>
            </div>
          ) : (
            <div className="space-y-2">
              {filtered.map((doc) => (
                <div key={doc.id} className="flex items-center gap-3 p-3 rounded-lg border hover:bg-accent/30 transition-colors">
                  <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-secondary">
                    <File className="w-5 h-5 text-muted-foreground" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{doc.originalName}</div>
                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                      <span className="uppercase">{doc.fileType}</span>
                      <span>·</span>
                      <span>{doc.chunkCount} chunks</span>
                      <span>·</span>
                      <span>{doc.pageCount} pages</span>
                      <span>·</span>
                      <span>{new Date(doc.createdAt).toLocaleDateString()}</span>
                    </div>
                    {doc.errorMessage && <div className="text-xs text-red-500 mt-1">{doc.errorMessage}</div>}
                  </div>
                  <div className="flex items-center gap-2">
                    {doc.status === "active" && <Badge className="bg-green-100 text-green-700 hover:bg-green-100"><CheckCircle2 className="w-3 h-3 mr-1" />Active</Badge>}
                    {doc.status === "processing" && <Badge variant="secondary"><Loader2 className="w-3 h-3 mr-1 animate-spin" />Processing</Badge>}
                    {doc.status === "error" && <Badge variant="destructive"><AlertCircle className="w-3 h-3 mr-1" />Error</Badge>}
                    {doc.status === "queued" && <Badge variant="secondary">Queued</Badge>}
                    <Button variant="ghost" size="sm" onClick={() => handleDelete(doc.id, doc.originalName)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
