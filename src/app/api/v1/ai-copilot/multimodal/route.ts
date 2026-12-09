import { NextRequest } from "next/server"
import { json, errorResponse, getAuthContext } from "@/lib/api-helpers"
import { processOwnerCommand } from "@/lib/ai-agent"
import { runAgentLoop } from "@/lib/copilot/agent-loop"
import { validateImageFile, saveUploadedImage } from "@/lib/ai-vlm-service"
export const runtime = "nodejs"
export const maxDuration = 120

// ─── POST /api/v1/ai-copilot/multimodal ────────────────────────────────────
// AI Copilot with image input. Multipart/form-data. Owner auth required.
// Fields: image (File, required), command (string, optional), sessionId (string, optional)
export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  try {
    const formData = await req.formData()
    const file = formData.get("image") as File | null
    const command = (formData.get("command") as string) || "What's in this image?"
    const sessionId = (formData.get("sessionId") as string) || undefined

    if (!file || !(file instanceof File)) {
      return errorResponse("Image file is required", 422)
    }
    const validation = validateImageFile(file)
    if (!validation.ok) return errorResponse(validation.error!, 422)

    const imageUrl = await saveUploadedImage(ctx.tenant.id, file)
    const userRole = (ctx.user as any)?.role || "owner"

    try {
      const result = await runAgentLoop({
        tenantId: ctx.tenant.id,
        userId: ctx.user.id,
        userRole,
        command: `${command}\n[Attached image: ${imageUrl}]`,
        imageUrl,
        sessionId,
        modality: "image",
      })
      return json(result)
    } catch (newLoopErr: any) {
      console.warn("[ai-copilot/multimodal] Agent loop failed, falling back to legacy:", newLoopErr?.message)
    }

    const result = await processOwnerCommand({
      tenantId: ctx.tenant.id,
      userId: ctx.user.id,
      command,
      imageUrl,
      sessionId,
      modality: "image",
    })
    return json(result)
  } catch (err: any) {
    console.error("[ai-copilot/multimodal] Failed:", err?.message || err)
    return errorResponse(err?.message || "Multimodal processing failed", 500)
  }
}
