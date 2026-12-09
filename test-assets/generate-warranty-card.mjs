// Generate a sample warranty card image as PNG so we can validate the
// end-to-end OCR → RAG flow. Uses sharp (already in node_modules) to render
// an SVG → PNG. The SVG contains real, machine-readable text so the VLM OCR
// has something deterministic to extract.

import sharp from "sharp"
import { writeFileSync } from "fs"
import { fileURLToPath } from "url"
import { dirname, join } from "path"

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="650" viewBox="0 0 1000 650">
  <rect width="1000" height="650" fill="#ffffff" />
  <rect x="0" y="0" width="1000" height="80" fill="#0f5132" />
  <text x="500" y="50" font-family="Georgia, serif" font-size="34" font-weight="bold" fill="#ffffff" text-anchor="middle">SHARMA ELECTRONICS — WARRANTY CARD</text>
  <text x="500" y="115" font-family="Arial, sans-serif" font-size="14" fill="#0f5132" text-anchor="middle">Authorised Dealer · Shop 12, MG Road, Pune · +91 98200 11223</text>

  <line x1="60" y1="140" x2="940" y2="140" stroke="#0f5132" stroke-width="2" />

  <!-- Left column: customer info -->
  <text x="60" y="190" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#0f5132">CUSTOMER DETAILS</text>

  <text x="60" y="230" font-family="Arial, sans-serif" font-size="14" fill="#333333">Customer Name:</text>
  <text x="240" y="230" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">Rahul Sharma</text>

  <text x="60" y="260" font-family="Arial, sans-serif" font-size="14" fill="#333333">Phone:</text>
  <text x="240" y="260" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">9876543210</text>

  <text x="60" y="290" font-family="Arial, sans-serif" font-size="14" fill="#333333">Address:</text>
  <text x="240" y="290" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">Flat 4B, Sunrise Apartments, Kothrud, Pune 411038</text>

  <!-- Right column: product info -->
  <text x="540" y="190" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#0f5132">PRODUCT DETAILS</text>

  <text x="540" y="230" font-family="Arial, sans-serif" font-size="14" fill="#333333">Brand:</text>
  <text x="700" y="230" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">Samsung</text>

  <text x="540" y="260" font-family="Arial, sans-serif" font-size="14" fill="#333333">Product:</text>
  <text x="700" y="260" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">Samsung 55&quot; 4K QLED TV</text>

  <text x="540" y="290" font-family="Arial, sans-serif" font-size="14" fill="#333333">Model:</text>
  <text x="700" y="290" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">QN55Q80A</text>

  <text x="540" y="320" font-family="Arial, sans-serif" font-size="14" fill="#333333">Serial Number:</text>
  <text x="700" y="320" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">SAM-TV-55Q-2024-0876</text>

  <line x1="60" y1="360" x2="940" y2="360" stroke="#0f5132" stroke-width="2" />

  <!-- Purchase + warranty info -->
  <text x="60" y="400" font-family="Arial, sans-serif" font-size="16" font-weight="bold" fill="#0f5132">WARRANTY INFORMATION</text>

  <text x="60" y="440" font-family="Arial, sans-serif" font-size="14" fill="#333333">Invoice Number:</text>
  <text x="240" y="440" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">SHARMA-INV-2024-1188</text>

  <text x="60" y="470" font-family="Arial, sans-serif" font-size="14" fill="#333333">Purchase Date:</text>
  <text x="240" y="470" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">2024-03-15</text>

  <text x="540" y="440" font-family="Arial, sans-serif" font-size="14" fill="#333333">Warranty Period:</text>
  <text x="700" y="440" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">24 months</text>

  <text x="540" y="470" font-family="Arial, sans-serif" font-size="14" fill="#333333">Warranty Expiry:</text>
  <text x="700" y="470" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#000000">2026-03-15</text>

  <!-- Terms -->
  <text x="60" y="520" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#0f5132">Warranty Terms:</text>
  <text x="60" y="545" font-family="Arial, sans-serif" font-size="12" fill="#333333">• Panel and electronics covered for 24 months from date of purchase.</text>
  <text x="60" y="565" font-family="Arial, sans-serif" font-size="12" fill="#333333">• Battery / remote: 6 months only. Physical damage not covered.</text>
  <text x="60" y="585" font-family="Arial, sans-serif" font-size="12" fill="#333333">• Customer must present this card + original invoice for any warranty claim.</text>

  <!-- Footer -->
  <rect x="0" y="610" width="1000" height="40" fill="#0f5132" />
  <text x="500" y="635" font-family="Arial, sans-serif" font-size="12" fill="#ffffff" text-anchor="middle">Sharma Electronics · www.sharma-electronics.in · GSTIN 27ABCDE1234F1Z5</text>
</svg>
`

const __dirname = dirname(fileURLToPath(import.meta.url))
const outPath = join(__dirname, "test-warranty-card.png")

const buffer = await sharp(Buffer.from(svg)).png().toBuffer()
writeFileSync(outPath, buffer)
console.log(`Test warranty card image saved to: ${outPath} (${(buffer.length / 1024).toFixed(1)} KB)`)
