"use client"

// src/components/dashboard/tabs/coach-video-tab.tsx
//
// Phase 4 — Coaching ERP Moat + Scale
// Sub-tabs: Video Library | Live Classes
// Video Library: list with thumbnails + title + subject/chapter + view count
//   + restricted-by-batch badge + upload dialog (drag-and-drop + form)
// Live Classes: list with title + batch + faculty + scheduled start + status
//   badge + schedule dialog + "Join Live Class" button (opens Jitsi link)

import { useEffect, useRef, useState } from "react"
import {
  Video as VideoIcon, Radio, Upload, Plus, Loader2, Play, Eye, Lock,
  Calendar, Clock, Users as UsersIcon, X,
} from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select"
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { api } from "@/lib/api-client"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

const SUBJECTS = ["Physics", "Chemistry", "Maths", "Biology", "English", "GK"]

export function CoachVideoTab() {
  return (
    <Tabs defaultValue="videos">
      <TabsList className="flex-wrap h-auto">
        <TabsTrigger value="videos"><VideoIcon className="w-4 h-4 mr-2" /> Video Library</TabsTrigger>
        <TabsTrigger value="live"><Radio className="w-4 h-4 mr-2" /> Live Classes</TabsTrigger>
      </TabsList>
      <TabsContent value="videos" className="mt-4"><VideoLibraryPanel /></TabsContent>
      <TabsContent value="live" className="mt-4"><LiveClassesPanel /></TabsContent>
    </Tabs>
  )
}

// ─── Video Library Panel ────────────────────────────────────────────────────
function VideoLibraryPanel() {
  const [videos, setVideos] = useState<any[]>([])
  const [batches, setBatches] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [detailVideo, setDetailVideo] = useState<any | null>(null)
  const [filterBatch, setFilterBatch] = useState<string>("")
  const [form, setForm] = useState<any>({
    title: "", subject: "Physics", chapter: "", topic: "", description: "",
    batchIds: [] as string[],
  })
  const fileRef = useRef<HTMLInputElement>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const handleFileSelect = (f: File | null | undefined) => {
    if (f) setSelectedFile(f)
  }

  const load = () => {
    setLoading(true)
    const params = new URLSearchParams()
    if (filterBatch) params.set("batchId", filterBatch)
    api.get<{ rows: any[] }>(`/api/v1/coaching/videos?${params.toString()}`)
      .then((r) => setVideos(r.rows || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [filterBatch])
  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/batches?limit=100").then((r) => setBatches(r.rows || [])).catch(() => {})
  }, [])

  const handleUpload = async () => {
    if (!form.title.trim()) { toast.error("Title is required"); return }
    if (!selectedFile) { toast.error("Please select a video file"); return }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append("file", selectedFile)
      fd.append("title", form.title)
      fd.append("subject", form.subject)
      fd.append("chapter", form.chapter)
      fd.append("topic", form.topic)
      fd.append("description", form.description)
      fd.append("batchIds", JSON.stringify(form.batchIds))
      await api.upload("/api/v1/coaching/videos", fd)
      toast.success("Video uploaded")
      setUploadOpen(false)
      setForm({ title: "", subject: "Physics", chapter: "", topic: "", description: "", batchIds: [] })
      setSelectedFile(null)
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setUploading(false)
    }
  }

  const handleDelete = async (v: any) => {
    if (!confirm(`Delete video "${v.title}"?`)) return
    try {
      await api.delete(`/api/v1/coaching/videos/${v.id}`)
      toast.success("Video deleted")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const openDetail = (v: any) => setDetailVideo(v)

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <Select value={filterBatch || "all"} onValueChange={(v) => setFilterBatch(v === "all" ? "" : v)}>
            <SelectTrigger className="w-56"><SelectValue placeholder="All batches" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All batches</SelectItem>
              {batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <h3 className="text-lg font-semibold">{videos.length} videos</h3>
        </div>
        <Button onClick={() => setUploadOpen(true)}><Plus className="w-4 h-4 mr-2" /> Upload Video</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : videos.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No videos yet. Click "Upload Video" to add one.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 max-h-[700px] overflow-y-auto pr-1">
          {videos.map((v) => {
            let batchIds: string[] = []
            try { batchIds = JSON.parse(v.batchIdsJson || "[]") } catch {}
            return (
              <Card key={v.id} className="overflow-hidden">
                <div
                  className="aspect-video bg-muted flex items-center justify-center cursor-pointer hover:bg-muted/80 transition-colors relative"
                  onClick={() => openDetail(v)}
                >
                  {v.thumbnailUrl
                    ? <img src={v.thumbnailUrl} alt={v.title} className="w-full h-full object-cover" />
                    : <VideoIcon className="w-12 h-12 text-muted-foreground" />
                  }
                  <Badge className="absolute top-2 right-2 bg-black/70 text-white">{Math.floor(v.durationSeconds / 60)}:{String(v.durationSeconds % 60).padStart(2, "0")}</Badge>
                </div>
                <CardContent className="p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-sm line-clamp-2">{v.title}</p>
                    <Badge variant="outline" className="text-xs">{v.status}</Badge>
                  </div>
                  <div className="flex items-center gap-1 text-xs text-muted-foreground flex-wrap">
                    {v.subject && <Badge variant="secondary" className="text-xs">{v.subject}</Badge>}
                    {v.chapter && <span>· {v.chapter}</span>}
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1 text-muted-foreground"><Eye className="w-3 h-3" /> {v.viewCount}</span>
                    <div className="flex items-center gap-1">
                      {batchIds.length === 0
                        ? <Badge className="bg-emerald-100 text-emerald-700 text-xs">All batches</Badge>
                        : <Badge className="bg-amber-100 text-amber-700 text-xs"><Lock className="w-3 h-3 mr-0.5" />{batchIds.length} batch(es)</Badge>
                      }
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="outline" className="w-full" onClick={() => openDetail(v)}><Play className="w-3 h-3 mr-1" /> Watch</Button>
                    <Button size="sm" variant="outline" onClick={() => handleDelete(v)}><X className="w-3 h-3" /></Button>
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Upload dialog */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Upload Video</DialogTitle>
            <DialogDescription>Upload a recorded lecture or demo class.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Video File *</Label>
              <div
                className={cn(
                  "mt-1 border-2 border-dashed rounded-lg p-4 text-center cursor-pointer hover:border-brand/50 transition-colors",
                  dragOver ? "border-primary bg-primary/5" : "border-muted-foreground/30",
                )}
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setDragOver(false)
                  const f = e.dataTransfer.files[0]
                  if (f) handleFileSelect(f)
                }}
              >
                {selectedFile
                  ? <p className="text-sm font-medium">{selectedFile.name} ({(selectedFile.size / 1024 / 1024).toFixed(2)} MB)</p>
                  : <p className="text-sm text-muted-foreground">Drag & drop a video file here, or click to select (MP4 recommended)</p>
                }
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={(e) => handleFileSelect(e.target.files?.[0])}
              />
            </div>
            <div><Label>Title *</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Laws of Motion — Lecture 1" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Subject</Label>
                <Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Chapter</Label><Input value={form.chapter} onChange={(e) => setForm({ ...form, chapter: e.target.value })} placeholder="e.g. Mechanics" /></div>
            </div>
            <div><Label>Topic</Label><Input value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} placeholder="e.g. Newton's 3 Laws" /></div>
            <div>
              <Label>Batches (leave empty for all)</Label>
              <div className="border rounded-md p-2 max-h-32 overflow-y-auto mt-1 space-y-1">
                {batches.length === 0 && <p className="text-xs text-muted-foreground">No batches available</p>}
                {batches.map((b) => {
                  const checked = form.batchIds.includes(b.id)
                  return (
                    <label key={b.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          if (e.target.checked) setForm({ ...form, batchIds: [...form.batchIds, b.id] })
                          else setForm({ ...form, batchIds: form.batchIds.filter((x: string) => x !== b.id) })
                        }}
                      />
                      {b.name} ({b.course})
                    </label>
                  )
                })}
              </div>
            </div>
            <div><Label>Description</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadOpen(false)}>Cancel</Button>
            <Button onClick={handleUpload} disabled={uploading}>
              {uploading ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Uploading...</> : <><Upload className="w-4 h-4 mr-2" /> Upload</>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      {detailVideo && (
        <Dialog open={!!detailVideo} onOpenChange={(o) => !o && setDetailVideo(null)}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>{detailVideo.title}</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="aspect-video bg-muted rounded-lg flex items-center justify-center">
                <a
                  href={`/api/v1/coaching/videos/${detailVideo.id}/stream`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 text-brand hover:underline"
                >
                  <Play className="w-6 h-6" /> Open stream URL
                </a>
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div><span className="text-muted-foreground">Subject:</span> {detailVideo.subject || "—"}</div>
                <div><span className="text-muted-foreground">Chapter:</span> {detailVideo.chapter || "—"}</div>
                <div><span className="text-muted-foreground">Topic:</span> {detailVideo.topic || "—"}</div>
                <div><span className="text-muted-foreground">Views:</span> {detailVideo.viewCount}</div>
                <div><span className="text-muted-foreground">Duration:</span> {detailVideo.durationSeconds}s</div>
                <div><span className="text-muted-foreground">Size:</span> {(detailVideo.fileSizeBytes / 1024 / 1024).toFixed(2)} MB</div>
              </div>
              {detailVideo.description && <p className="text-sm text-muted-foreground">{detailVideo.description}</p>}
              {detailVideo.transcodedJson && (
                <div>
                  <Label className="text-xs">Available resolutions:</Label>
                  <div className="flex gap-2 mt-1 flex-wrap">
                    {(() => {
                      try {
                        const tr = JSON.parse(detailVideo.transcodedJson)
                        return Array.isArray(tr) ? tr.map((t: any, i: number) => (
                          <Badge key={i} variant="secondary">{t.resolution}</Badge>
                        )) : null
                      } catch { return null }
                    })()}
                  </div>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDetailVideo(null)}>Close</Button>
              <a href={`/api/v1/coaching/videos/${detailVideo.id}/stream`} target="_blank" rel="noreferrer">
                <Button><Play className="w-4 h-4 mr-2" /> Open Stream</Button>
              </a>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

// ─── Live Classes Panel ─────────────────────────────────────────────────────
function LiveClassesPanel() {
  const [classes, setClasses] = useState<any[]>([])
  const [batches, setBatches] = useState<any[]>([])
  const [faculties, setFaculties] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [detailClass, setDetailClass] = useState<any | null>(null)
  const [form, setForm] = useState<any>({
    title: "", batchId: "", facultyId: "", subject: "Physics",
    scheduledStartAt: "", scheduledEndAt: "", recordingEnabled: true,
  })
  const [scheduling, setScheduling] = useState(false)

  const load = () => {
    setLoading(true)
    api.get<{ rows: any[] }>("/api/v1/coaching/live-classes?limit=100")
      .then((r) => setClasses(r.rows || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }
  useEffect(() => { load() }, [])
  useEffect(() => {
    api.get<{ rows: any[] }>("/api/v1/coaching/batches?limit=100").then((r) => setBatches(r.rows || [])).catch(() => {})
    api.get<{ rows: any[] }>("/api/v1/coaching/faculties?limit=100").then((r) => setFaculties(r.rows || [])).catch(() => {})
  }, [])

  const handleSchedule = async () => {
    if (!form.title.trim()) { toast.error("Title is required"); return }
    if (!form.batchId) { toast.error("Batch is required"); return }
    if (!form.scheduledStartAt || !form.scheduledEndAt) { toast.error("Start + end times are required"); return }
    setScheduling(true)
    try {
      await api.post("/api/v1/coaching/live-classes", {
        batchId: form.batchId,
        facultyId: form.facultyId || null,
        title: form.title,
        subject: form.subject,
        scheduledStartAt: new Date(form.scheduledStartAt).toISOString(),
        scheduledEndAt: new Date(form.scheduledEndAt).toISOString(),
        recordingEnabled: form.recordingEnabled,
      })
      toast.success("Live class scheduled")
      setScheduleOpen(false)
      setForm({ title: "", batchId: "", facultyId: "", subject: "Physics", scheduledStartAt: "", scheduledEndAt: "", recordingEnabled: true })
      load()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      setScheduling(false)
    }
  }

  const handleStart = async (c: any) => {
    try {
      await api.post(`/api/v1/coaching/live-classes/${c.id}/start`, {})
      toast.success("Live class started")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const handleEnd = async (c: any) => {
    if (!confirm(`End "${c.title}"? This will mark it completed.`)) return
    try {
      await api.post(`/api/v1/coaching/live-classes/${c.id}/end`, {})
      toast.success("Live class ended")
      load()
    } catch (e: any) { toast.error(e.message) }
  }

  const openDetail = async (c: any) => {
    try {
      const r = await api.get<{ liveClass: any }>(`/api/v1/coaching/live-classes/${c.id}`)
      setDetailClass(r.liveClass)
    } catch (e: any) { toast.error(e.message) }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold">{classes.length} live classes</h3>
        <Button onClick={() => setScheduleOpen(true)}><Plus className="w-4 h-4 mr-2" /> Schedule Class</Button>
      </div>

      {loading ? (
        <div className="flex justify-center p-8"><Loader2 className="w-6 h-6 animate-spin" /></div>
      ) : classes.length === 0 ? (
        <Card><CardContent className="text-center text-muted-foreground p-8">No live classes yet. Click "Schedule Class" to create one.</CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {classes.map((c) => (
            <Card key={c.id}>
              <CardContent className="p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium text-sm line-clamp-1">{c.title}</p>
                  <Badge className={
                    c.status === "live" ? "bg-red-100 text-red-700" :
                    c.status === "scheduled" ? "bg-amber-100 text-amber-700" :
                    c.status === "completed" ? "bg-emerald-100 text-emerald-700" :
                    "bg-gray-100 text-gray-700"
                  }>
                    {c.status === "live" && <Radio className="w-3 h-3 mr-1 animate-pulse" />}
                    {c.status}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground space-y-0.5">
                  <p><Calendar className="w-3 h-3 inline mr-1" /> {new Date(c.scheduledStartAt).toLocaleString("en-IN")}</p>
                  <p><Clock className="w-3 h-3 inline mr-1" /> {Math.round((new Date(c.scheduledEndAt).getTime() - new Date(c.scheduledStartAt).getTime()) / 60000)} min</p>
                  <p><UsersIcon className="w-3 h-3 inline mr-1" /> {c.batch?.name || "—"}</p>
                  {c.faculty && <p>Faculty: {c.faculty?.name}</p>}
                  <p>Subject: {c.subject}</p>
                </div>
                <div className="flex gap-1 pt-1">
                  <Button size="sm" variant="outline" className="flex-1" onClick={() => openDetail(c)}>View</Button>
                  {c.status === "scheduled" && <Button size="sm" onClick={() => handleStart(c)}>Start</Button>}
                  {c.status === "live" && <Button size="sm" variant="destructive" onClick={() => handleEnd(c)}>End</Button>}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Schedule dialog */}
      <Dialog open={scheduleOpen} onOpenChange={setScheduleOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Schedule Live Class</DialogTitle>
            <DialogDescription>Schedule a Jitsi virtual class. Max duration: 90 minutes.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>Title *</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Laws of Motion — Doubt Session" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Batch *</Label>
                <Select value={form.batchId} onValueChange={(v) => setForm({ ...form, batchId: v })}>
                  <SelectTrigger><SelectValue placeholder="Select batch" /></SelectTrigger>
                  <SelectContent>{batches.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Faculty</Label>
                <Select value={form.facultyId || "none"} onValueChange={(v) => setForm({ ...form, facultyId: v === "none" ? "" : v })}>
                  <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No faculty</SelectItem>
                    {faculties.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div><Label>Subject</Label>
              <Select value={form.subject} onValueChange={(v) => setForm({ ...form, subject: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{SUBJECTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div><Label>Start Time *</Label>
                <Input
                  type="datetime-local"
                  value={form.scheduledStartAt}
                  onChange={(e) => setForm({ ...form, scheduledStartAt: e.target.value })}
                />
              </div>
              <div><Label>End Time *</Label>
                <Input
                  type="datetime-local"
                  value={form.scheduledEndAt}
                  onChange={(e) => setForm({ ...form, scheduledEndAt: e.target.value })}
                />
              </div>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.recordingEnabled}
                onChange={(e) => setForm({ ...form, recordingEnabled: e.target.checked })}
              />
              <Label>Recording enabled (auto-saved as video after class ends)</Label>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setScheduleOpen(false)}>Cancel</Button>
            <Button onClick={handleSchedule} disabled={scheduling}>
              {scheduling ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Scheduling...</> : "Schedule"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail dialog */}
      {detailClass && (
        <Dialog open={!!detailClass} onOpenChange={(o) => !o && setDetailClass(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader><DialogTitle>{detailClass.title}</DialogTitle></DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div><span className="text-muted-foreground">Batch:</span> {detailClass.batch?.name || "—"}</div>
                <div><span className="text-muted-foreground">Faculty:</span> {detailClass.faculty?.name || "—"}</div>
                <div><span className="text-muted-foreground">Subject:</span> {detailClass.subject}</div>
                <div><span className="text-muted-foreground">Status:</span> {detailClass.status}</div>
                <div><span className="text-muted-foreground">Start:</span> {new Date(detailClass.scheduledStartAt).toLocaleString("en-IN")}</div>
                <div><span className="text-muted-foreground">End:</span> {new Date(detailClass.scheduledEndAt).toLocaleString("en-IN")}</div>
              </div>
              <div><span className="text-muted-foreground">Jitsi Room:</span> <code className="text-xs">{detailClass.jitsiRoomName}</code></div>
              {detailClass.joinLinks && (
                <div className="space-y-2">
                  {detailClass.joinLinks.moderator && (
                    <div>
                      <Label className="text-xs">Moderator link (faculty)</Label>
                      <a
                        href={detailClass.joinLinks.moderator}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-xs text-brand hover:underline truncate"
                      >
                        {detailClass.joinLinks.moderator}
                      </a>
                    </div>
                  )}
                  {detailClass.joinLinks.student && (
                    <div>
                      <Label className="text-xs">Student link (audience)</Label>
                      <a
                        href={detailClass.joinLinks.student}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-xs text-brand hover:underline truncate"
                      >
                        {detailClass.joinLinks.student}
                      </a>
                    </div>
                  )}
                </div>
              )}
              {detailClass.recordingUrl && (
                <div>
                  <Label className="text-xs">Recording:</Label>
                  <a href={detailClass.recordingUrl} target="_blank" rel="noreferrer" className="block text-xs text-brand hover:underline truncate">
                    {detailClass.recordingUrl}
                  </a>
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDetailClass(null)}>Close</Button>
              {detailClass.joinLinks?.moderator && (
                <a href={detailClass.joinLinks.moderator} target="_blank" rel="noreferrer">
                  <Button><Play className="w-4 h-4 mr-2" /> Join Live Class</Button>
                </a>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
