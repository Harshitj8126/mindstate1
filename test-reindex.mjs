import { reindexAllDocuments } from './src/lib/document-extraction.ts'
import { PrismaClient } from '@prisma/client'
const prisma = new PrismaClient()
const tenants = await prisma.tenant.findMany({ take: 2, select: { id: true, name: true } })
console.log(`Found ${tenants.length} tenants. Reindexing first one...`)
const t = tenants[0]
console.log(`Reindexing tenant: ${t.name} (${t.id})`)
const result = await reindexAllDocuments(t.id)
console.log("Result:", JSON.stringify(result, null, 2))
await prisma.$disconnect()
process.exit(0)
