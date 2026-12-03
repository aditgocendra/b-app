import { prisma } from '../src/db/prisma'

/** Delete all product, taxonomy, and inventory test records in foreign-key order. */
export async function cleanupProductAndInventoryTables() {
  await prisma.stockTransferItem.deleteMany()
  await prisma.stockTransfer.deleteMany()
  await prisma.inventoryBatch.deleteMany()
  await prisma.warehouseInventory.deleteMany()
  await prisma.productVariant.deleteMany()
  await prisma.productImage.deleteMany()
  await prisma.product.deleteMany()
  await prisma.category.deleteMany()
  await prisma.brand.deleteMany()
  await prisma.warehouse.deleteMany()
}
