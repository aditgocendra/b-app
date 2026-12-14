import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest'
import { prisma } from '../src/db/prisma'
import { ProductService } from '../src/services/product.service'
import { cleanupScopedTestData } from './cleanup'

describe('ProductService & Invariants', () => {
  let categoryId: string
  let brandId: string
  const createdProductIds: string[] = []
  const createdWarehouseIds: string[] = []
  const TEST_CATEGORY_CODE = 'T9E'
  const TEST_BRAND_SLUG = 'test-acme-brand'
  const TEST_WAREHOUSE_CODES = ['TWH01', 'TWH02']
  const TEST_SKUS = ['SGP-01', 'SVI-01', 'SVI-02', 'CAM-01', 'FSP-01', 'STK-01', 'VIP-01']

  async function cleanupThisSuite() {
    await cleanupScopedTestData({
      productIds: createdProductIds,
      categoryIds: categoryId ? [categoryId] : [],
      brandIds: brandId ? [brandId] : [],
      warehouseIds: createdWarehouseIds,
      categoryCodes: [TEST_CATEGORY_CODE],
      brandSlugs: [TEST_BRAND_SLUG],
      warehouseCodes: TEST_WAREHOUSE_CODES,
      variantSkus: TEST_SKUS,
    })
    createdProductIds.length = 0
    createdWarehouseIds.length = 0
  }

  beforeEach(async () => {
    await cleanupThisSuite()

    const cat = await prisma.category.create({
      data: { name: 'Test Electronics', code: TEST_CATEGORY_CODE },
    })
    categoryId = cat.id

    const br = await prisma.brand.create({
      data: { name: 'Test Acme Brand', slug: TEST_BRAND_SLUG },
    })
    brandId = br.id
  })

  afterEach(async () => {
    await cleanupThisSuite()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  // Invariant 1: Minimal 1 Variant per Produk
  it('Invariant 1: Requires at least 1 variant when creating product and sets isDefault: true', async () => {
    await expect(
      ProductService.createProduct({
        categoryId,
        name: 'Test Product No Variant',
        variants: [],
      }),
    ).rejects.toThrow('At least 1 product variant is required')

    const created = await ProductService.createProduct({
      categoryId,
      brandId,
      name: 'Smart Gadget Pro',
      variants: [
        { sku: 'SGP-01', name: 'Standard Edition', price: 150000 },
      ],
    })

    expect(created.id).toBeDefined()
    expect(created.variants).toHaveLength(1)
    expect(created.variants[0]!.isDefault).toBe(true)
    expect(created.variants[0]!.sku).toBe('SGP-01')
  })

  // Invariant 1: Tolak aksi hapus ProductVariant jika satu-satunya yang tersisa
  it('Invariant 1: Rejects deletion of variant if it is the only remaining variant', async () => {
    const created = await ProductService.createProduct({
      categoryId,
      name: 'Single Variant Item',
      variants: [
        { sku: 'SVI-01', name: 'Default', price: 99000 },
      ],
    })

    const variantId = created.variants[0]!.id

    await expect(
      ProductService.deleteProductVariant(created.id, variantId),
    ).rejects.toThrow(/Cannot delete the only remaining variant/)

    // Add second variant, then deletion should succeed
    const var2 = await ProductService.addVariant(created.id, {
      sku: 'SVI-02',
      name: 'Second Variant',
      price: 120000,
    })

    const deleteResult = await ProductService.deleteProductVariant(created.id, var2.id)
    expect(deleteResult.id).toBe(var2.id)
  })

  // Invariant 2: Sinkronisasi Thumbnail & Fallback
  it('Invariant 2: Uses Product.thumb as fallback if variant imageId is null', async () => {
    const thumbUrl = 'https://example.com/gadget-thumb.jpg'
    const created = await ProductService.createProduct({
      categoryId,
      name: 'Camera Pro',
      thumb: thumbUrl,
      variants: [
        { sku: 'CAM-01', name: 'Black Body', price: 5000000 },
      ],
    })

    expect(created.thumb).toBe(thumbUrl)
    expect(created.variants[0]!.image).toBe(thumbUrl)

    const list = await ProductService.listProducts({})
    expect(list.products).toHaveLength(1)
    expect(list.products[0]!.variants[0]!.image).toBe(thumbUrl)
  })

  it('Returns costPrice and sellingPrice from WarehouseInventory and omits price', async () => {
    const created = await ProductService.createProduct({
      categoryId,
      name: 'Flagship Smartphone',
      variants: [
        { sku: 'FSP-01', name: '256GB', price: 10000000 },
      ],
    })

    const wh = await prisma.warehouse.create({
      data: { code: 'TWH01', name: 'Test Warehouse' },
    })
    createdWarehouseIds.push(wh.id)

    // Set custom costPrice and sellingPrice in warehouse
    await prisma.warehouseInventory.create({
      data: {
        variantId: created.variants[0]!.id,
        warehouseId: wh.id,
        stockOnHand: 15,
        costPrice: 8000000,
        sellingPrice: 9500000,
      },
    })

    // List products with warehouse filter
    const listWh = await ProductService.listProducts({ warehouseId: wh.id })
    const variantItem = listWh.products[0]!.variants[0]!

    expect(variantItem.costPrice).toBe(8000000)
    expect(variantItem.sellingPrice).toBe(9500000)
    expect(variantItem.stockOnHand).toBe(15)
    expect((variantItem as any).price).toBeUndefined()
  })

  it('Saves initial stock, sellingPrice, and costPrice into WarehouseInventory when warehouseId is provided', async () => {
    const wh = await prisma.warehouse.create({
      data: { code: 'TWH02', name: 'Create Test Warehouse' },
    })
    createdWarehouseIds.push(wh.id)

    const created = await ProductService.createProduct({
      categoryId,
      warehouseId: wh.id,
      name: 'Stocked Product',
      variants: [
        { sku: 'STK-01', name: 'Default', price: 200000, costPrice: 150000, stock: 25 },
      ],
    })

    expect(created.totalStock).toBe(25)
    expect(created.variants[0]!.stockOnHand).toBe(25)
    expect(created.variants[0]!.costPrice).toBe(150000)
    expect(created.variants[0]!.sellingPrice).toBe(200000)
    expect((created.variants[0] as any).price).toBeUndefined()

    const inv = await prisma.warehouseInventory.findUnique({
      where: {
        variantId_warehouseId: {
          variantId: created.variants[0]!.id,
          warehouseId: wh.id,
        },
      },
      include: { batches: true },
    })

    expect(inv).not.toBeNull()
    expect(inv!.stockOnHand).toBe(25)
    expect(inv!.costPrice.toNumber()).toBe(150000)
    expect(inv!.sellingPrice?.toNumber()).toBe(200000)
    expect(inv!.batches).toHaveLength(1)
    expect(inv!.batches[0]!.remainingQty).toBe(25)
  })

  it('Resolves variant-specific image URL in listProducts and omits imageId from response', async () => {
    process.env.S3_PUBLIC_URL = 'https://s3.nevaobjects.id/div'
    const varPath = 'products/01937c8a-0000-7000-8000-000000000001/variants/var-1.webp'

    const created = await ProductService.createProduct({
      categoryId,
      name: 'Variant Image Product',
      variants: [
        { sku: 'VIP-01', name: 'Red', price: 50000, image: varPath },
      ],
    })

    expect(created.variants[0]!.image).toBe(`https://s3.nevaobjects.id/div/${varPath}`)
    expect((created.variants[0] as any).imageId).toBeUndefined()

    const list = await ProductService.listProducts({ search: 'VIP-01' })
    expect(list.products).toHaveLength(1)
    const listedVariant = list.products[0]!.variants[0]!
    expect(listedVariant.image).toBe(`https://s3.nevaobjects.id/div/${varPath}`)
    expect((listedVariant as any).imageId).toBeUndefined()
  })
})
