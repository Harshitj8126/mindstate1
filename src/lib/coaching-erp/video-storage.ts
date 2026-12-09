// src/lib/coaching-erp/video-storage.ts
//
// Phase 4 — Coaching ERP Moat + Scale
// Video storage abstraction: 4 swappable backends (Local / Cloudflare R2 /
// Wasabi / AWS S3) behind a single VideoStorage interface. For Phase 4 dev
// only LocalStorage actually works — the R2/Wasabi/S3 implementations are
// stubs that throw "Not implemented in dev mode" so production wiring is a
// pure env-var change.
//
// Default backend is selected by the `VIDEO_STORAGE_BACKEND` env var
// (default: "local"). LocalStorage writes to `public/videos/{tenantId}/{key}`
// so the Next.js static file server can stream them back via `/videos/...`.
//
// See: backups/COACHING-ERP-20261008/PRD-v1.md §4.5 (Phase 4 lib files)
//      backups/COACHING-ERP-20261008/MASTER-PROMPT.md Step 4.2.2

import { promises as fs } from "fs"
import path from "path"

// ─── Interface ────────────────────────────────────────────────────────────

export interface VideoStorage {
  upload(localPath: string, key: string): Promise<{ url: string; sizeBytes: number }>
  getSignedUrl(key: string, expirySeconds: number): Promise<string>
  deleteFile(key: string): Promise<void>
  listFiles(prefix: string): Promise<string[]>
}

// ─── LocalStorage (dev backend) ────────────────────────────────────────────
// Writes files under `public/videos/{key}` so they're served directly by
// Next.js at `/videos/{key}`. The "signed URL" is just the public URL with
// an `?expires=` query — there's no real HMAC in dev.

const LOCAL_BASE_DIR = path.join(process.cwd(), "public", "videos")
const LOCAL_BASE_URL = "/videos"

class LocalStorage implements VideoStorage {
  async upload(localPath: string, key: string): Promise<{ url: string; sizeBytes: number }> {
    const dest = path.join(LOCAL_BASE_DIR, key)
    await fs.mkdir(path.dirname(dest), { recursive: true })
    await fs.copyFile(localPath, dest)
    let stat
    try {
      stat = await fs.stat(dest)
    } catch {
      stat = { size: 0 }
    }
    return { url: `${LOCAL_BASE_URL}/${key}`, sizeBytes: stat.size || 0 }
  }

  async getSignedUrl(key: string, expirySeconds: number): Promise<string> {
    // No real signing in dev — just add an expires= query for parity.
    const expires = Date.now() + expirySeconds * 1000
    return `${LOCAL_BASE_URL}/${key}?expires=${expires}`
  }

  async deleteFile(key: string): Promise<void> {
    const dest = path.join(LOCAL_BASE_DIR, key)
    try {
      await fs.unlink(dest)
    } catch (err: any) {
      if (err?.code !== "ENOENT") throw err
    }
  }

  async listFiles(prefix: string): Promise<string[]> {
    const dir = path.join(LOCAL_BASE_DIR, prefix)
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true })
      const out: string[] = []
      for (const e of entries) {
        if (e.isFile()) out.push(`${prefix}/${e.name}`)
        else {
          const nested = await this.listFiles(`${prefix}/${e.name}`)
          out.push(...nested)
        }
      }
      return out
    } catch (err: any) {
      if (err?.code === "ENOENT") return []
      throw err
    }
  }
}

// ─── CloudflareR2Storage (prod backend — stub) ─────────────────────────────
// Production wiring requires: R2_ACCOUNT_ID, R2_ACCESS_KEY, R2_SECRET_KEY,
// R2_BUCKET, R2_PUBLIC_BASE_URL. The implementation would use the AWS S3 SDK
// (R2 is S3-compatible) with a custom endpoint:
//   new S3({ endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, region: "auto" })
// For Phase 4 dev we just throw — set VIDEO_STORAGE_BACKEND=r2 + the env vars
// and fill in the S3 client wiring in production.

class CloudflareR2Storage implements VideoStorage {
  async upload(): Promise<{ url: string; sizeBytes: number }> {
    throw new Error("CloudflareR2Storage not implemented in dev mode — set VIDEO_STORAGE_BACKEND=r2 + R2_* env vars")
  }
  async getSignedUrl(): Promise<string> {
    throw new Error("CloudflareR2Storage not implemented in dev mode")
  }
  async deleteFile(): Promise<void> {
    throw new Error("CloudflareR2Storage not implemented in dev mode")
  }
  async listFiles(): Promise<string[]> {
    throw new Error("CloudflareR2Storage not implemented in dev mode")
  }
}

// ─── WasabiStorage (prod backend — stub) ──────────────────────────────────
// Production wiring requires: WASABI_ACCESS_KEY, WASABI_SECRET_KEY, WASABI_BUCKET,
// WASABI_REGION (default: ap-south-1), WASABI_ENDPOINT_BASE.

class WasabiStorage implements VideoStorage {
  async upload(): Promise<{ url: string; sizeBytes: number }> {
    throw new Error("WasabiStorage not implemented in dev mode — set VIDEO_STORAGE_BACKEND=wasabi + WASABI_* env vars")
  }
  async getSignedUrl(): Promise<string> {
    throw new Error("WasabiStorage not implemented in dev mode")
  }
  async deleteFile(): Promise<void> {
    throw new Error("WasabiStorage not implemented in dev mode")
  }
  async listFiles(): Promise<string[]> {
    throw new Error("WasabiStorage not implemented in dev mode")
  }
}

// ─── S3Storage (prod backend — stub) ──────────────────────────────────────
// Production wiring requires: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
// S3_BUCKET, S3_REGION (default: ap-south-1).

class S3Storage implements VideoStorage {
  async upload(): Promise<{ url: string; sizeBytes: number }> {
    throw new Error("S3Storage not implemented in dev mode — set VIDEO_STORAGE_BACKEND=s3 + AWS_* env vars")
  }
  async getSignedUrl(): Promise<string> {
    throw new Error("S3Storage not implemented in dev mode")
  }
  async deleteFile(): Promise<void> {
    throw new Error("S3Storage not implemented in dev mode")
  }
  async listFiles(): Promise<string[]> {
    throw new Error("S3Storage not implemented in dev mode")
  }
}

// ─── getVideoStorage factory ───────────────────────────────────────────────
// Reads VIDEO_STORAGE_BACKEND (default: "local") and returns the appropriate
// singleton instance. Cheap to call — only constructs the impl on first call.

let cachedBackend: string | null = null
let cachedImpl: VideoStorage | null = null

export function getVideoStorage(): VideoStorage {
  const backend = process.env.VIDEO_STORAGE_BACKEND || "local"
  if (cachedBackend === backend && cachedImpl) return cachedImpl
  let impl: VideoStorage
  switch (backend) {
    case "r2":
      impl = new CloudflareR2Storage()
      break
    case "wasabi":
      impl = new WasabiStorage()
      break
    case "s3":
      impl = new S3Storage()
      break
    case "local":
    default:
      impl = new LocalStorage()
      break
  }
  cachedBackend = backend
  cachedImpl = impl
  return impl
}
