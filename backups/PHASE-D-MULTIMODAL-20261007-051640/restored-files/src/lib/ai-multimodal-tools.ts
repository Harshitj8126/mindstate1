// ai-multimodal-tools.ts — Phase D: 5 multimodal tools that wrap the VLM service.
//
// Each tool takes an imageUrl (already uploaded) + does VLM analysis + returns
// structured data. These tools are registered in tool-registry.ts with
// industries: ["*"] so ALL 3 AI agent systems (customer-facing, AI Copilot,
// ASSET Consumer AI) can use them.
//
// 5 use cases:
//   1. analyze_image — generic image description
//   2. ocr_document — extract text from document images (bills, manuals, warranty cards)
//   3. identify_product_from_image — identify a product from a photo
//   4. extract_prices_from_flyer — extract prices from a competitor's flyer
//   5. parse_bill_to_invoice — parse a paper bill into a UniversalInvoice draft

import { analyzeImage } from "./ai-vlm-service"
import { db } from "./db"

// ─── Types ──────────────────────────────────────────────────────────────────

export interface MultimodalToolResult {
  success: boolean
  data: any
  error?: string
}

export interface MultimodalToolDefinition {
  name: string
  description: string
  parameters: Record<string, { type: string; description: string; required?: boolean; enum?: string[] }>
  execute: (scope: { tenantId?: string; consumerId?: string }, args: any) => Promise<MultimodalToolResult>
}

// ─── Tool 1: analyze_image — generic image description ───────────────────────

export const tool_analyze_image: MultimodalToolDefinition = {
  name: "analyze_image",
  description: "Analyze an image and describe its contents. Use when the user sends an image with no specific intent yet.",
  parameters: {
    imageUrl: { type: "string", description: "URL of the uploaded image", required: true },
    question: { type: "string", description: "Optional question about the image" },
  },
  execute: async (scope, args): Promise<MultimodalToolResult> => {
    const imageUrl = String(args.imageUrl || "")
    if (!imageUrl) return { success: false, data: null, error: "imageUrl is required" }
    try {
      const result = await analyzeImage({
        imageUrl,
        prompt: args.question
          ? `Answer this question about the image: ${args.question}. If the image appears to be a flyer/bill/product/warranty card, mention that and suggest using a more specific tool.`
          : "Describe what's in this image in 2-3 sentences. If you recognize specific products, prices, text, or documents, mention them.",
      })
      return { success: true, data: { description: result.description, confidence: result.confidence } }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message || "VLM analysis failed" }
    }
  },
}

// ─── Tool 2: ocr_document — extract text from document images ────────────────

export const tool_ocr_document: MultimodalToolDefinition = {
  name: "ocr_document",
  description: "Extract text from a document image (bill, manual, warranty card, prescription). Returns structured fields based on document type.",
  parameters: {
    imageUrl: { type: "string", description: "URL of the uploaded document image", required: true },
    documentType: { type: "string", description: "Type of document", enum: ["bill", "manual", "warranty_card", "prescription", "auto"] },
  },
  execute: async (scope, args): Promise<MultimodalToolResult> => {
    const imageUrl = String(args.imageUrl || "")
    if (!imageUrl) return { success: false, data: null, error: "imageUrl is required" }
    const docType = args.documentType || "auto"
    try {
      const prompt = docType === "bill"
        ? `Extract all information from this bill/invoice. Return JSON: { vendor: string, invoiceNumber: string|null, date: string|null, lineItems: [{name: string, quantity: number, price: number}], subtotal: number|null, tax: number|null, total: number|null, text: string }`
        : docType === "warranty_card"
        ? `Extract warranty card information. Return JSON: { brand: string|null, model: string|null, serialNumber: string|null, warrantyStartDate: string|null, warrantyEndDate: string|null, warrantyMonths: number|null, terms: string|null, customerName: string|null, customerPhone: string|null, text: string }`
        : docType === "prescription"
        ? `Extract prescription information. Return JSON: { doctorName: string|null, patientName: string|null, date: string|null, medicines: [{name: string, dosage: string|null, duration: string|null}], text: string }`
        : docType === "manual"
        ? `Extract key information from this product manual. Return JSON: { productName: string|null, brand: string|null, model: string|null, keyInstructions: [string], warnings: [string], text: string }`
        : `Extract all text and key information from this document. Return JSON: { type: string (bill|warranty_card|prescription|manual|other), text: string, fields: {key: value} }`

      const result = await analyzeImage({ imageUrl, prompt, structuredOutput: true })
      return { success: true, data: result.extractedData }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message || "OCR failed" }
    }
  },
}

// ─── Tool 3: identify_product_from_image ─────────────────────────────────────

export const tool_identify_product: MultimodalToolDefinition = {
  name: "identify_product",
  description: "Identify a product from a photo. Returns product name, brand, model, category, estimated price range. For business owners, also cross-references the tenant's catalog.",
  parameters: {
    imageUrl: { type: "string", description: "URL of the product photo", required: true },
    categoryHint: { type: "string", description: "Optional category hint (e.g. 'AC', 'mobile', 'drug')" },
  },
  execute: async (scope, args): Promise<MultimodalToolResult> => {
    const imageUrl = String(args.imageUrl || "")
    if (!imageUrl) return { success: false, data: null, error: "imageUrl is required" }
    const categoryHint = args.categoryHint ? ` The product is likely a ${args.categoryHint}.` : ""
    try {
      const result = await analyzeImage({
        imageUrl,
        prompt: `Identify the product in this image. Return JSON: { productName: string, brand: string|null, model: string|null, category: string, estimatedPriceRange: [min, max] in INR, visibleFeatures: [list], confidence: number 0-1 }.${categoryHint}`,
        structuredOutput: true,
      })

      // For business owners (tenantId set), cross-reference with the tenant's catalog
      if (scope.tenantId && result.extractedData.productName) {
        const productName = String(result.extractedData.productName)
        // Search InventoryItem by name contains
        const matches = await db.inventoryItem.findMany({
          where: { tenantId: scope.tenantId, isActive: true, name: { contains: productName.split(" ")[0] } },
          select: { id: true, name: true, unitPrice: true, quantityInStock: true, lowStockThreshold: true },
          take: 5,
        })
        // Also search ElecProduct if electronics tenant
        const elecMatches = await db.elecProduct.findMany({
          where: { tenantId: scope.tenantId, name: { contains: productName.split(" ")[0] } },
          select: { id: true, name: true, price: true, brand: true },
          take: 5,
        }).catch(() => [])

        return {
          success: true,
          data: {
            ...result.extractedData,
            catalogMatches: [...matches.map((m) => ({ id: m.id, name: m.name, price: m.unitPrice, stock: m.quantityInStock })), ...elecMatches.map((m: any) => ({ id: m.id, name: m.name, price: m.price, brand: m.brand }))],
          },
        }
      }

      return { success: true, data: result.extractedData }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message || "Product identification failed" }
    }
  },
}

// ─── Tool 4: extract_prices_from_flyer ────────────────────────────────────────

export const tool_extract_prices_from_flyer: MultimodalToolDefinition = {
  name: "extract_prices_from_flyer",
  description: "Extract prices from a competitor's promotional flyer + compare to your catalog. Business owners only (requires tenantId).",
  parameters: {
    imageUrl: { type: "string", description: "URL of the flyer image", required: true },
  },
  execute: async (scope, args): Promise<MultimodalToolResult> => {
    const imageUrl = String(args.imageUrl || "")
    if (!imageUrl) return { success: false, data: null, error: "imageUrl is required" }
    if (!scope.tenantId) return { success: false, data: null, error: "This tool is for business owners only" }
    try {
      // 1. Extract products + prices from the flyer via VLM
      const result = await analyzeImage({
        imageUrl,
        prompt: `This is a competitor's promotional flyer. Extract all product names and prices. Return JSON: { products: [{name: string, price: number, brand: string|null, unit: string|null}], confidence: number 0-1 }`,
        structuredOutput: true,
      })

      const competitorProducts = result.extractedData.products || []

      // 2. For each extracted product, find similar products in the tenant's catalog
      const tenantId = scope.tenantId
      const tenantItems = await db.inventoryItem.findMany({
        where: { tenantId, isActive: true },
        select: { id: true, name: true, unitPrice: true, brand: true, category: true },
        take: 200,
      })

      const matches = competitorProducts.map((cp: any) => {
        const match = findSimilarProduct(cp.name, tenantItems)
        return {
          competitorName: cp.name,
          competitorPrice: cp.price,
          competitorBrand: cp.brand,
          tenantProductId: match?.id || null,
          tenantProductName: match?.name || null,
          tenantPrice: match?.unitPrice || null,
          diffPct: match?.unitPrice ? Math.round(((match.unitPrice - cp.price) / cp.price) * 10000) / 100 : null,
          isCheaper: match?.unitPrice ? match.unitPrice < cp.price : null,
        }
      })

      // 3. Compute summary
      const cheaperCount = matches.filter((m: any) => m.isCheaper === true).length
      const moreExpensiveCount = matches.filter((m: any) => m.isCheaper === false).length
      const noMatchCount = matches.filter((m: any) => m.tenantProductId === null).length

      return {
        success: true,
        data: {
          competitorProducts,
          tenantMatches: matches,
          summary: {
            totalExtracted: competitorProducts.length,
            cheaper: cheaperCount,
            moreExpensive: moreExpensiveCount,
            noMatch: noMatchCount,
            recommendation: cheaperCount > moreExpensiveCount
              ? `Your prices are competitive — you're cheaper on ${cheaperCount} of ${competitorProducts.length} items.`
              : `Your prices are higher on ${moreExpensiveCount} of ${competitorProducts.length} items. Consider price adjustments.`,
          },
        },
      }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message || "Flyer analysis failed" }
    }
  },
}

// ─── Tool 5: parse_bill_to_invoice ────────────────────────────────────────────

export const tool_parse_bill_to_invoice: MultimodalToolDefinition = {
  name: "parse_bill_to_invoice",
  description: "Parse a paper bill photo into a draft invoice. Business owners only (requires tenantId). Creates a draft UniversalInvoice.",
  parameters: {
    imageUrl: { type: "string", description: "URL of the bill photo", required: true },
    vendorType: { type: "string", description: "Type of vendor", enum: ["supplier", "customer"] },
  },
  execute: async (scope, args): Promise<MultimodalToolResult> => {
    const imageUrl = String(args.imageUrl || "")
    if (!imageUrl) return { success: false, data: null, error: "imageUrl is required" }
    if (!scope.tenantId) return { success: false, data: null, error: "This tool is for business owners only" }
    const vendorType = args.vendorType || "customer"
    try {
      // 1. Extract bill data via VLM
      const result = await analyzeImage({
        imageUrl,
        prompt: `Extract all information from this bill/invoice. Return JSON: { vendor: string, invoiceNumber: string|null, date: string|null (ISO YYYY-MM-DD), lineItems: [{name: string, quantity: number, price: number}], subtotal: number|null, tax: number|null, total: number|null, customerName: string|null, customerPhone: string|null, text: string (full extracted text) }`,
        structuredOutput: true,
      })

      const billData = result.extractedData

      // 2. Create a draft UniversalInvoice
      const tenantId = scope.tenantId
      const invoiceNumber = `DRAFT-VLM-${Date.now()}`
      const lineItems = billData.lineItems || []
      const subtotal = billData.subtotal || lineItems.reduce((sum: number, li: any) => sum + (li.price || 0) * (li.quantity || 1), 0)

      const invoice = await db.universalInvoice.create({
        data: {
          tenantId,
          kind: vendorType === "supplier" ? "purchase_bill" : "invoice",
          invoiceNumber,
          customerName: billData.customerName || billData.vendor || "Unknown",
          customerPhone: billData.customerPhone || null,
          status: "draft",
          paymentStatus: "unpaid",
          subtotalProducts: subtotal,
          totalTaxable: subtotal,
          grandTotal: billData.total || subtotal,
          balanceDue: billData.total || subtotal,
          notes: `Auto-parsed from image via VLM. Vendor: ${billData.vendor || "Unknown"}.`,
          createdBy: "ai_vlm",
        },
      })

      // 3. Create line items
      for (let i = 0; i < lineItems.length; i++) {
        const li = lineItems[i]
        await db.universalInvoiceItem.create({
          data: {
            tenantId,
            invoiceId: invoice.id,
            itemType: "product",
            name: li.name || "Unknown item",
            quantity: li.quantity || 1,
            unit: "pcs",
            unitPrice: li.price || 0,
            gstRate: 0,
            taxableAmount: (li.price || 0) * (li.quantity || 1),
            totalAmount: (li.price || 0) * (li.quantity || 1),
            sortOrder: i,
          },
        })
      }

      // 4. Return the draft with missing fields highlighted
      const missingFields: string[] = []
      if (!billData.customerName && vendorType === "customer") missingFields.push("customerName")
      if (!billData.customerPhone && vendorType === "customer") missingFields.push("customerPhone")
      if (!billData.date) missingFields.push("date")
      if (!billData.invoiceNumber) missingFields.push("invoiceNumber")
      if (lineItems.length === 0) missingFields.push("lineItems")

      return {
        success: true,
        data: {
          draftId: invoice.id,
          draftType: vendorType === "supplier" ? "purchase_bill" : "invoice",
          invoiceNumber,
          vendor: billData.vendor,
          lineItems: lineItems.map((li: any) => ({ name: li.name, qty: li.quantity, price: li.price })),
          totalAmount: billData.total || subtotal,
          missingFields,
          note: "Draft created — review and fill missing fields in the dashboard before finalizing.",
        },
      }
    } catch (err: any) {
      return { success: false, data: null, error: err?.message || "Bill parsing failed" }
    }
  },
}

// ─── Tool Registry ────────────────────────────────────────────────────────────

export const MULTIMODAL_TOOLS: MultimodalToolDefinition[] = [
  tool_analyze_image,
  tool_ocr_document,
  tool_identify_product,
  tool_extract_prices_from_flyer,
  tool_parse_bill_to_invoice,
]

export async function executeMultimodalTool(
  scope: { tenantId?: string; consumerId?: string },
  toolName: string,
  args: any
): Promise<MultimodalToolResult> {
  const tool = MULTIMODAL_TOOLS.find((t) => t.name === toolName)
  if (!tool) return { success: false, data: null, error: `Unknown tool: ${toolName}` }
  try {
    return await tool.execute(scope, args)
  } catch (err: any) {
    return { success: false, data: null, error: err?.message || "Tool execution failed" }
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function findSimilarProduct(name: string, items: any[]): any | null {
  if (!name || items.length === 0) return null
  const lower = name.toLowerCase()
  // 1. Exact match
  const exact = items.find((i) => i.name?.toLowerCase() === lower)
  if (exact) return exact
  // 2. First word match
  const firstWord = lower.split(" ")[0]
  const wordMatch = items.find((i) => i.name?.toLowerCase().includes(firstWord))
  if (wordMatch) return wordMatch
  // 3. Any word match
  for (const word of lower.split(" ")) {
    if (word.length < 3) continue
    const match = items.find((i) => i.name?.toLowerCase().includes(word))
    if (match) return match
  }
  return null
}
