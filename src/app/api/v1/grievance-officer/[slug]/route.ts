// Public grievance officer by storefront slug (no auth — for ASSET storefront footer)
import { NextRequest } from "next/server"
import { json, errorResponse } from "@/lib/api-helpers"
import { getGrievanceOfficerBySlug } from "@/lib/grievance-officer-service"

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const officer = await getGrievanceOfficerBySlug(slug)
  if (!officer) return errorResponse("Grievance officer not configured", 404)
  return json({ officer })
}
