import { reindexAllDocuments } from './src/lib/document-extraction.ts'
import { embed, embeddingsAvailable } from './src/lib/embeddings.ts'
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()

// Force the model to load by calling embed()
console.log("Forcing model load...")
const v = await embed("hello")
console.log("Model loaded:", embeddingsAvailable(), "dim:", v.length)

const tenants = await prisma.tenant.findMany({ take: 2, select: { id: true, name: true } })
const t = tenants[0]
console.log(`Reindexing tenant: ${t.name} (${t.id})`)
const result = await reindexAllDocuments(t.id)
console.log("Result:", JSON.stringify(result, null, 2))

// Verify the embeddings were stored
const sample = await prisma.documentChunk.findFirst({
  where: { tenantId: t.id, NOT: { embedding: null } },
  select: { id: true, embedding: true, document: { select: { originalName: true } } },
})
if (sample) {
  const emb = JSON.parse(sample.embedding)
  console.log(`Sample chunk: ${sample.document.originalName} (id=${sample.id})`)
  console.log(`  embedding dim: ${emb.length}, first 5: [${emb.slice(0, 5).map((n: number) => n.toFixed(4)).join(", ")}]`)
} else {
  console.log("No chunks with embeddings found!")
}
await prisma.$disconnect()
process.exit(0)
