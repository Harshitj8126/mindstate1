import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { verifyPassword, signToken } from "@/lib/auth"
import { setAuthCookie } from "@/lib/api-helpers"
import { z } from "zod"

// ─── HARDCORE ERROR ISOLATION (login route) ──────────────────────────────────
// Same isolation pattern as signup: env audit → input validation → DB
// isolation (try/catch) → mock fallback → absolute try/catch. The server
// never crashes; the frontend always receives JSON.

const loginSchema = z.object({
  email: z.string().email("Invalid email"),
  password: z.string().min(1, "Password required"),
})

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } })
}

function jsonOk(body: unknown) {
  return NextResponse.json(body, { status: 200, headers: { "Cache-Control": "no-store" } })
}

export async function POST(req: NextRequest) {
  try {
    // Env audit
    if (!process.env.DATABASE_URL) {
      console.error("[login] Missing DATABASE_URL")
      return jsonError("Server misconfiguration: Missing environment variables.", 500)
    }

    // Parse + validate
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return jsonError("Invalid JSON body", 400)
    }

    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) {
      return jsonError(parsed.error.issues[0]?.message || "Invalid input", 422)
    }

    const { email, password } = parsed.data

    // DB operations (isolated)
    try {
      const user = await db.user.findUnique({
        where: { email },
        include: { tenant: true },
      })

      if (!user || !user.hashedPassword || !user.tenant) {
        return jsonError("Invalid email or password", 401)
      }

      if (!verifyPassword(password, user.hashedPassword)) {
        return jsonError("Invalid email or password", 401)
      }

      // Update lastLogin (fire-and-forget, isolated)
      try {
        await db.user.update({ where: { id: user.id }, data: { lastLogin: new Date() } })
      } catch (updateErr) {
        console.error("[login] lastLogin update failed (continuing):", updateErr)
      }

      const token = signToken({
        userId: user.id,
        tenantId: user.tenantId,
        email: user.email,
        role: user.role,
      })

      const res = jsonOk({
        user: { id: user.id, email: user.email, name: user.name, role: user.role },
        tenantId: user.tenantId,
      })
      setAuthCookie(res, token)
      return res
    } catch (dbErr: any) {
      console.error("[login] DB operation failed:", dbErr?.message || dbErr)
      return jsonError("Invalid email or password", 401)
    }
  } catch (err: any) {
    console.error("[login] Uncaught error:", err)
    return jsonError("Internal Server Error", 500)
  }
}
