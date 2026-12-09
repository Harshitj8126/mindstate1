"use client"

import { useState } from "react"
import { Loader2, QrCode } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { toast } from "sonner"

export default function Admin2faPage() {
  const [secret, setSecret] = useState("")
  const [qrCodeUrl, setQrCodeUrl] = useState("")
  const [token, setToken] = useState("")
  const [loading, setLoading] = useState(false)

  const handleSetup = async () => {
    setLoading(true)
    try {
      const token = localStorage.getItem("admin_token")
      const res = await fetch("/api/v1/admin/auth/2fa/setup", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = await res.json()
      if (!res.ok) { toast.error(data.error || "Setup failed"); return }
      setSecret(data.secret)
      setQrCodeUrl(data.qrCodeUrl)
      toast.success("Scan the QR code with Google Authenticator")
    } catch {
      toast.error("Setup failed")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <QrCode className="w-5 h-5" />
            2FA Setup
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Button onClick={handleSetup} disabled={loading}>
            {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : null}
            Generate 2FA Secret
          </Button>
          {secret && (
            <>
              <div>
                <Label>Secret (enter manually in Google Authenticator)</Label>
                <Input value={secret} readOnly className="font-mono text-xs" />
              </div>
              <div className="p-4 bg-white border rounded text-center">
                <p className="text-xs text-gray-500 mb-2">Scan this URL in Google Authenticator:</p>
                <p className="font-mono text-xs break-all">{qrCodeUrl}</p>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
