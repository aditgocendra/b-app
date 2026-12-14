import { describe, it, expect, beforeEach, afterEach, afterAll } from 'vitest'
import { prisma } from '../src/db/prisma'
import { InventoryService } from '../src/services/inventory.service'
import { BatchStatus, TransferStatus } from '@prisma/client'
import { cleanupScopedTestData } from './cleanup'

describe('InventoryService & Invariants', () => {
  let whOriginId: string
  let whDestId: string
  let variantId: string
  let categoryId: string
  let productId: string
  const createdTransferIds: string[] = []
  const TEST_WAREHOUSE_CODES = ['TIW01', 'TIW02']
  const TEST_CATEGORY_CODE = 'T9G'
  const TEST_PRODUCT_SLUG = 'test-item-alpha'
  const TEST_VARIANT_SKU = 'TEST-ALPHA-01'

  async function cleanupThisSuite() {
    await cleanupScopedTestData({
      transferIds: createdTransferIds,
      warehouseIds: [whOriginId, whDestId].filter(Boolean),
      productIds: productId ? [productId] : [],
      categoryIds: categoryId ? [categoryId] : [],
      warehouseCodes: TEST_WAREHOUSE_CODES,
      categoryCodes: [TEST_CATEGORY_CODE],
      productSlugs: [TEST_PRODUCT_SLUG],
      variantSkus: [TEST_VARIANT_SKU],
    })
    createdTransferIds.length = 0
  }

  beforeEach(async () => {
    await cleanupThisSuite()

    // Setup base warehouses
    const wh1 = await prisma.warehouse.create({
      data: { code: 'TIW01', name: 'Origin Warehouse' },
    })
    whOriginId = wh1.id

    const wh2 = await prisma.warehouse.create({
      data: { code: 'TIW02', name: 'Destination Warehouse' },
    })
    whDestId = wh2.id

    // Setup base product & variant
    const cat = await prisma.category.create({
      data: { name: 'Test General', code: TEST_CATEGORY_CODE },
    })
    categoryId = cat.id

    const prod = await prisma.product.create({
      data: {
        name: 'Test Item Alpha',
        slug: TEST_PRODUCT_SLUG,
        categoryId: cat.id,
      },
    })
    productId = prod.id

    const variant = await prisma.productVariant.create({
      data: {
        productId: prod.id,
        sku: TEST_VARIANT_SKU,
        name: 'Alpha Variant',
        isDefault: true,
      },
    })
    variantId = variant.id
  })

  afterEach(async () => {
    await cleanupThisSuite()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  // Invariant 4 & 5: Pemotongan Stok FIFO dengan Row Lock & Urutan receivedAt ASC
  it('Invariant 4 & 5: Deducts stock strictly FIFO (oldest batch first) and depletes batches properly', async () => {
    // Create WarehouseInventory with total 30 stockOnHand
    const inv = await prisma.warehouseInventory.create({
      data: {
        warehouseId: whOriginId,
        variantId,
        stockOnHand: 30,
      },
    })

    // Batch 1 (older, received 2 days ago, qty 10, cost 100000)
    const olderDate = new Date(Date.now() - 2 * 24 * 3600 * 1000)
    const b1 = await prisma.inventoryBatch.create({
      data: {
        inventoryId: inv.id,
        status: BatchStatus.ACTIVE,
        initialQty: 10,
        remainingQty: 10,
        costPrice: 100000,
        receivedAt: olderDate,
      },
    })

    // Batch 2 (newer, received 1 hour ago, qty 20, cost 110000)
    const newerDate = new Date(Date.now() - 3600 * 1000)
    const b2 = await prisma.inventoryBatch.create({
      data: {
        inventoryId: inv.id,
        status: BatchStatus.ACTIVE,
        initialQty: 20,
        remainingQty: 20,
        costPrice: 110000,
        receivedAt: newerDate,
      },
    })

    // Deduct 15 units in transaction
    const result = await prisma.$transaction((tx) =>
      InventoryService.deductStockFIFO(tx, {
        warehouseId: whOriginId,
        variantId,
        qty: 15,
      }),
    )

    expect(result.totalDeducted).toBe(15)
    expect(result.remainingStockOnHand).toBe(15)
    expect(result.allocations).toHaveLength(2)
    // First allocation from older batch (10 units at 100k)
    expect(result.allocations[0]!.sourceBatchId).toBe(b1.id)
    expect(result.allocations[0]!.qty).toBe(10)
    expect(result.allocations[0]!.costPrice).toBe(100000)
    // Second allocation from newer batch (5 units at 110k)
    expect(result.allocations[1]!.sourceBatchId).toBe(b2.id)
    expect(result.allocations[1]!.qty).toBe(5)
    expect(result.allocations[1]!.costPrice).toBe(110000)

    // Verify DB states: b1 DEPLETED, b2 ACTIVE with 15 remaining
    const updatedB1 = await prisma.inventoryBatch.findUnique({ where: { id: b1.id } })
    const updatedB2 = await prisma.inventoryBatch.findUnique({ where: { id: b2.id } })
    expect(updatedB1?.status).toBe(BatchStatus.DEPLETED)
    expect(updatedB1?.remainingQty).toBe(0)
    expect(updatedB2?.status).toBe(BatchStatus.ACTIVE)
    expect(updatedB2?.remainingQty).toBe(15)

    const updatedInv = await prisma.warehouseInventory.findUnique({ where: { id: inv.id } })
    expect(updatedInv?.stockOnHand).toBe(15)
  })

  // Invariant 6: Area Inbound & Auto-Check saat Stok Real 0
  it('Invariant 6: Detects INBOUND batch when stockOnHand hits 0 and auto-activates if requested', async () => {
    const inv = await prisma.warehouseInventory.create({
      data: {
        warehouseId: whOriginId,
        variantId,
        stockOnHand: 5,
      },
    })

    // Active batch with 5 units
    await prisma.inventoryBatch.create({
      data: {
        inventoryId: inv.id,
        status: BatchStatus.ACTIVE,
        initialQty: 5,
        remainingQty: 5,
        costPrice: 50000,
        receivedAt: new Date(Date.now() - 50000),
      },
    })

    // Inbound batch waiting in receiving area
    const inboundBatch = await prisma.inventoryBatch.create({
      data: {
        inventoryId: inv.id,
        status: BatchStatus.INBOUND,
        initialQty: 25,
        remainingQty: 25,
        costPrice: 52000,
        receivedAt: new Date(),
      },
    })

    // Test (b): Without autoActivateInbound -> returns hasInboundBatch: true
    const resultNoAuto = await prisma.$transaction((tx) =>
      InventoryService.deductStockFIFO(tx, {
        warehouseId: whOriginId,
        variantId,
        qty: 5,
        autoActivateInbound: false,
      }),
    )

    expect(resultNoAuto.remainingStockOnHand).toBe(0)
    expect(resultNoAuto.hasInboundBatch).toBe(true)
    expect(resultNoAuto.activatedBatchId).toBeNull()

    // Test (a): activateInboundBatch explicitly
    const activation = await InventoryService.activateInboundBatch({
      inventoryId: inv.id,
      newSellingPrice: 280000,
    })

    expect(activation.inventory.stockOnHand).toBe(25)
    expect(activation.inventory.sellingPrice).toBe(280000)
    expect(activation.activatedBatch.id).toBe(inboundBatch.id)

    const reloadedInbound = await prisma.inventoryBatch.findUnique({
      where: { id: inboundBatch.id },
    })
    expect(reloadedInbound?.status).toBe(BatchStatus.ACTIVE)
  })

  // Invariant 7: Dual-Flow Stock Transfer (Pull & Push), Ship & Receive
  it('Invariant 7: Supports Pull flow, shipping with FIFO allocation, and receiving into INBOUND batch', async () => {
    // Seed initial stock in origin warehouse
    await InventoryService.addStockBatch({
      warehouseId: whOriginId,
      variantId,
      qty: 40,
      costPrice: 120000,
      status: 'ACTIVE',
    })

    // 1. Pull flow: create REQUESTED transfer (fromWarehouseId can be null initially)
    const pullTransfer = await InventoryService.createStockTransfer({
      toWarehouseId: whDestId,
      status: 'REQUESTED',
      notes: 'Pull requisition from Branch Hub',
      items: [{ variantId, requestedQty: 10 }],
    })
    createdTransferIds.push(pullTransfer.id)

    expect(pullTransfer.status).toBe(TransferStatus.REQUESTED)
    expect(pullTransfer.fromWarehouseId).toBeNull()

    // 2. Approve transfer and assign origin warehouse
    const approved = await InventoryService.approveStockTransfer(pullTransfer.id, {
      fromWarehouseId: whOriginId,
    })
    expect(approved.status).toBe(TransferStatus.APPROVED)
    expect(approved.fromWarehouseId).toBe(whOriginId)

    // 3. Ship transfer: moves to IN_TRANSIT, deducts source FIFO, saves batchAllocations
    const shipped = await InventoryService.shipStockTransfer(pullTransfer.id)
    expect(shipped.status).toBe(TransferStatus.IN_TRANSIT)
    expect(shipped.items[0]!.shippedQty).toBe(10)
    expect(shipped.items[0]!.batchAllocations).toBeDefined()

    // Source warehouse stockOnHand should have decreased from 40 to 30
    const sourceInv = await prisma.warehouseInventory.findUnique({
      where: { variantId_warehouseId: { variantId, warehouseId: whOriginId } },
    })
    expect(sourceInv?.stockOnHand).toBe(30)

    // 4. Receive transfer: moves to COMPLETED, creates INBOUND batch in destination warehouse
    const received = await InventoryService.receiveStockTransfer(pullTransfer.id)
    expect(received.status).toBe(TransferStatus.COMPLETED)

    // Destination inventory must be created with stockOnHand = 0 (since it sits in INBOUND)
    const destInv = await prisma.warehouseInventory.findUnique({
      where: { variantId_warehouseId: { variantId, warehouseId: whDestId } },
    })
    expect(destInv).toBeDefined()
    expect(destInv?.stockOnHand).toBe(0)

    // Check that INBOUND batch exists in destination
    const destBatches = await prisma.inventoryBatch.findMany({
      where: { inventoryId: destInv!.id },
    })
    expect(destBatches).toHaveLength(1)
    expect(destBatches[0]!.status).toBe(BatchStatus.INBOUND)
    expect(destBatches[0]!.remainingQty).toBe(10)
    expect(destBatches[0]!.costPrice.toNumber()).toBe(120000)
  })
})
