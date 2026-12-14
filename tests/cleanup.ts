import { prisma } from '../src/db/prisma'

export interface TestCleanupScope {
  productIds?: string[]
  categoryIds?: string[]
  brandIds?: string[]
  warehouseIds?: string[]
  transferIds?: string[]
  categoryCodes?: string[]
  brandSlugs?: string[]
  warehouseCodes?: string[]
  variantSkus?: string[]
  productSlugs?: string[]
}

/**
 * Delete only the specific records created by integration tests using explicit `where` filters.
 * Never performs unconditional `deleteMany()`, so existing development data is preserved.
 */
export async function cleanupScopedTestData(scope: TestCleanupScope) {
  const productIds = scope.productIds ?? []
  const categoryIds = scope.categoryIds ?? []
  const brandIds = scope.brandIds ?? []
  const warehouseIds = scope.warehouseIds ?? []
  const transferIds = scope.transferIds ?? []
  const categoryCodes = scope.categoryCodes ?? []
  const brandSlugs = scope.brandSlugs ?? []
  const warehouseCodes = scope.warehouseCodes ?? []
  const variantSkus = scope.variantSkus ?? []
  const productSlugs = scope.productSlugs ?? []

  // Resolve any leftover IDs from known test slugs/codes/SKUs
  const [matchedProducts, matchedCategories, matchedBrands, matchedWarehouses, matchedVariants] = await Promise.all([
    productSlugs.length > 0
      ? prisma.product.findMany({ where: { slug: { in: productSlugs } }, select: { id: true } })
      : Promise.resolve([]),
    categoryCodes.length > 0
      ? prisma.category.findMany({ where: { code: { in: categoryCodes } }, select: { id: true } })
      : Promise.resolve([]),
    brandSlugs.length > 0
      ? prisma.brand.findMany({ where: { slug: { in: brandSlugs } }, select: { id: true } })
      : Promise.resolve([]),
    warehouseCodes.length > 0
      ? prisma.warehouse.findMany({ where: { code: { in: warehouseCodes } }, select: { id: true } })
      : Promise.resolve([]),
    variantSkus.length > 0
      ? prisma.productVariant.findMany({ where: { sku: { in: variantSkus } }, select: { productId: true } })
      : Promise.resolve([]),
  ])

  const allCategoryIds = Array.from(new Set([...categoryIds, ...matchedCategories.map((c) => c.id)]))
  const allBrandIds = Array.from(new Set([...brandIds, ...matchedBrands.map((b) => b.id)]))
  const allWarehouseIds = Array.from(new Set([...warehouseIds, ...matchedWarehouses.map((w) => w.id)]))

  const matchedProductsByCategory =
    allCategoryIds.length > 0
      ? await prisma.product.findMany({
          where: { categoryId: { in: allCategoryIds } },
          select: { id: true },
        })
      : []

  const allProductIds = Array.from(
    new Set([
      ...productIds,
      ...matchedProducts.map((p) => p.id),
      ...matchedVariants.map((v) => v.productId),
      ...matchedProductsByCategory.map((p) => p.id),
    ]),
  )

  if (transferIds.length > 0 || allWarehouseIds.length > 0 || allProductIds.length > 0 || variantSkus.length > 0) {
    await prisma.stockTransferItem.deleteMany({
      where: {
        OR: [
          ...(transferIds.length > 0 ? [{ transferId: { in: transferIds } }] : []),
          ...(allProductIds.length > 0 ? [{ variant: { productId: { in: allProductIds } } }] : []),
          ...(variantSkus.length > 0 ? [{ variant: { sku: { in: variantSkus } } }] : []),
        ],
      },
    })
  }

  if (transferIds.length > 0 || allWarehouseIds.length > 0) {
    await prisma.stockTransfer.deleteMany({
      where: {
        OR: [
          ...(transferIds.length > 0 ? [{ id: { in: transferIds } }] : []),
          ...(allWarehouseIds.length > 0 ? [{ fromWarehouseId: { in: allWarehouseIds } }] : []),
          ...(allWarehouseIds.length > 0 ? [{ toWarehouseId: { in: allWarehouseIds } }] : []),
        ],
      },
    })
  }

  if (allWarehouseIds.length > 0 || allProductIds.length > 0 || variantSkus.length > 0) {
    await prisma.inventoryBatch.deleteMany({
      where: {
        inventory: {
          OR: [
            ...(allWarehouseIds.length > 0 ? [{ warehouseId: { in: allWarehouseIds } }] : []),
            ...(allProductIds.length > 0 ? [{ variant: { productId: { in: allProductIds } } }] : []),
            ...(variantSkus.length > 0 ? [{ variant: { sku: { in: variantSkus } } }] : []),
          ],
        },
      },
    })

    await prisma.warehouseInventory.deleteMany({
      where: {
        OR: [
          ...(allWarehouseIds.length > 0 ? [{ warehouseId: { in: allWarehouseIds } }] : []),
          ...(allProductIds.length > 0 ? [{ variant: { productId: { in: allProductIds } } }] : []),
          ...(variantSkus.length > 0 ? [{ variant: { sku: { in: variantSkus } } }] : []),
        ],
      },
    })
  }

  if (allProductIds.length > 0 || variantSkus.length > 0) {
    await prisma.productVariant.deleteMany({
      where: {
        OR: [
          ...(allProductIds.length > 0 ? [{ productId: { in: allProductIds } }] : []),
          ...(variantSkus.length > 0 ? [{ sku: { in: variantSkus } }] : []),
        ],
      },
    })
  }

  if (allProductIds.length > 0) {
    await prisma.productImage.deleteMany({
      where: { productId: { in: allProductIds } },
    })

    await prisma.product.deleteMany({
      where: { id: { in: allProductIds } },
    })
  }

  if (allWarehouseIds.length > 0) {
    await prisma.warehouse.deleteMany({
      where: { id: { in: allWarehouseIds } },
    })
  }

  if (allCategoryIds.length > 0) {
    await prisma.category.deleteMany({
      where: { id: { in: allCategoryIds } },
    })
  }

  if (allBrandIds.length > 0) {
    await prisma.brand.deleteMany({
      where: { id: { in: allBrandIds } },
    })
  }
}
