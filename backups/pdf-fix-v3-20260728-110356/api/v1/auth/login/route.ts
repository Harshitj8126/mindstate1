import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { verifyPassword, signToken } from "@/lib/auth"
import { json, errorResponse, setAuthCookie } from "@/lib/api-helpers"
import { z } from "zod"

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const parsed = loginSchema.safeParse(body)
    if (!parsed.success) return errorResponse("Invalid email or password", 422)

    const { email, password } = parsed.data
    const user = await db.user.findUnique({
      where: { email },
      include: { tenant: true },
    })
    if (!user || !user.hashedPassword || !user.tenant) {
      return errorResponse("Invalid email or password", 401)
    }
    if (!verifyPassword(password, user.hashedPassword)) {
      return errorResponse("Invalid email or password", 401)
    }

    await db.user.update({ where: { id: user.id }, data: { lastLogin: new Date() } })

    const token = signToken({
      userId: user.id,
      tenantId: user.tenantId,
      email: user.email,
      role: user.role,
    })

    const res = json({
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
      tenantId: user.tenantId,
    })
    return setAuthCookie(res, token)
  } catch (err: any) {
    console.error("[login] error:", err)
    return errorResponse("Login failed", 500)
  }
}
