import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaClientFreshKey: string | undefined
}

// Detect when the generated Prisma client has been regenerated (e.g. after a
// `prisma generate` adds new models like SearchLog). The cached singleton is
// discarded so the next import creates a fresh client that includes the new
// model delegates.
//
// Cheap fingerprint: the constructor's `name` + a check on a known-new model
// delegate if a cached instance exists. We do NOT instantiate PrismaClient
// here (instantiation is expensive — opens a connection pool).
const PRISMA_FINGERPRINT = `${PrismaClient.name}:${(PrismaClient as any).version || 'v1'}`

const cachedMissingSearchLog = !!globalForPrisma.prisma &&
  (typeof (globalForPrisma.prisma as unknown as { searchLog?: unknown }).searchLog === "undefined" ||
   typeof (globalForPrisma.prisma as unknown as { warehouse?: unknown }).warehouse === "undefined")

if (globalForPrisma.prismaClientFreshKey !== PRISMA_FINGERPRINT || cachedMissingSearchLog) {
  if (globalForPrisma.prisma) {
    try { void globalForPrisma.prisma.$disconnect() } catch {}
  }
  globalForPrisma.prisma = undefined
  globalForPrisma.prismaClientFreshKey = PRISMA_FINGERPRINT
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Only log errors + warnings in dev (NOT every SQL query). The previous
    // `log: ['query']` was logging every SQL statement to stdout, which:
    //   - filled the `tee dev.log` pipe buffer with hundreds of KB per request
    //   - caused I/O churn that compounded the memory pressure on a 4GB
    //     no-swap container and helped push next-server over the OOM limit.
    // Production keeps `['error']` only.
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['error', 'warn'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db
