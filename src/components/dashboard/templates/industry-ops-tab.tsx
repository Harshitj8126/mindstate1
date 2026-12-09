"use client"

import { getErpTemplateForBusinessType } from "@/lib/plans"
import { Template1RetailOps } from "./template-1-retail-ops"
import { Template2FoodOps } from "./template-2-food-ops"
import { Template3AppointmentOps } from "./template-3-appointment-ops"
import { Template4D2cOps } from "./template-4-d2c-ops"

interface IndustryOpsTabProps {
  me: any
  onRefresh?: () => void
}

export function IndustryOpsTab({ me, onRefresh }: IndustryOpsTabProps) {
  const businessType = me?.tenant?.businessType
  const { templateId } = getErpTemplateForBusinessType(businessType)

  switch (templateId) {
    case "template_1":
      return <Template1RetailOps me={me} onRefresh={onRefresh} />
    case "template_2":
      return <Template2FoodOps me={me} onRefresh={onRefresh} />
    case "template_3":
      return <Template3AppointmentOps me={me} onRefresh={onRefresh} />
    case "template_4":
      return <Template4D2cOps me={me} onRefresh={onRefresh} />
    default:
      return <Template1RetailOps me={me} onRefresh={onRefresh} />
  }
}
