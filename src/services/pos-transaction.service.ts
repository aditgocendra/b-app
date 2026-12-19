import { prisma } from '../db/prisma'
import { Prisma, BatchStatus } from '@prisma/client'
import { PosSettingsService, POS_SETTING_ID, DEFAULT_POS_SETTING } from './pos-settings.service'
import type {
  CatalogQueryInput,
  CheckoutInput,
  PosTransactionsQueryInput,
} from '../validations/pos-transaction.schema'

export interface PosCatalogVariant {
  variantId: string
  productId: string
  sku: string
  productName: string
  variantName: string
  categoryId: string
  categoryName: string
  imageUrl: string | null
  sellingPrice: string | null
  stockOnHand: number
}

export interface PosCatalogCategory {
  id: string
  code: string
  name: string
}

export interface PosCatalogResult {
  warehouseId: string
  items: PosCatalogVariant[]
  categories: PosCatalogCategory[]
}

export interface PosReceiptItem {
  id: string
  variantId: string
  sku: string
  productName: string
  variantName: string
  thumb: string | null
  qty: number
  unitPrice: string
  discountAmount: string
  costPrice: string
  lineTotal: string
  batchAllocations: Array<{ batchId: string; qty: number; costPrice: string }> | null
}

export interface PosTransactionReceipt {
  id: string
  code: string
  status: 'COMPLETED' | 'VOIDED'
  paymentMethod: 'CASH' | 'QRIS'
  subtotal: string
  discountTotal: string
  taxPercentage: string
  taxAmount: string
  totalAmount: string
  cashReceived: string | null
  changeDue: string | null
  notes: string | null
  createdAt: Date
  cashier: { id: string; username: string; fullName: string | null }
  warehouse: { id: string; code: string; name: string }
  items: PosReceiptItem[]
  autoPrintReceipt: boolean
}

export interface PosTransactionListItem {
  id: string
  code: string
  status: 'COMPLETED' | 'VOIDED'
  createdAt: Date
  paymentMethod: 'CASH' | 'QRIS'
  subtotal: string
  discountTotal: string
  taxAmount: string
  totalAmount: string
  totalQty: number
  notes: string | null
  cashier: { id: string; username: string; fullName: string | null }
  warehouse: { id: string; code: string; name: string }
}

export interface PosTransactionsMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface PosTransactionsListResult {
  items: PosTransactionListItem[]
  meta: PosTransactionsMeta
}

type PosTransactionWithItems = Prisma.PosTransactionGetPayload<{
  include: { items: true }
}>

const toReceiptItem = (item: PosTransactionWithItems['items'][number]): PosReceiptItem => ({
  id: item.id,
  variantId: item.variantId,
  sku: item.sku,
  productName: item.productName,
  variantName: item.variantName,
  thumb: item.thumb,
  qty: item.qty,
  unitPrice: item.unitPrice.toFixed(2),
  discountAmount: item.discountAmount.toFixed(2),
  costPrice: item.costPrice.toFixed(2),
  lineTotal: item.lineTotal.toFixed(2),
  batchAllocations: (item.batchAllocations as PosReceiptItem['batchAllocations']) ?? null,
})

const round2 = (value: Prisma.Decimal): Prisma.Decimal =>
  value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)

export class PosTransactionService {
  /** Katalog varian aktif pada gudang target beserta daftar kategori untuk filter pills. */
  static async getCatalog(query: CatalogQueryInput): Promise<PosCatalogResult> {
    const settings = await PosSettingsService.getSettings()
    const warehouseId = query.warehouseId ?? settings.defaultWarehouseId
    if (!warehouseId) {
      throw new Error('Warehouse is required')
    }

    const warehouse = await prisma.warehouse.findUnique({
      where: { id: warehouseId },
      select: { id: true, isActive: true },
    })
    if (!warehouse) {
      throw new Error('Warehouse not found')
    }
    if (!warehouse.isActive) {
      throw new Error('Warehouse is not active')
    }

    const search = query.search?.trim()

    // Filter katalog: opsional search & categoryId
    const variantConditions: Prisma.ProductVariantWhereInput[] = [
      { isActive: true },
      { product: { isActive: true } },
    ]
    if (query.categoryId) {
      variantConditions.push({ product: { isActive: true, categoryId: query.categoryId } })
    }
    if (search) {
      variantConditions.push({
        OR: [
          { sku: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
          { product: { name: { contains: search, mode: 'insensitive' } } },
        ],
      })
    }

    const inventories = await prisma.warehouseInventory.findMany({
      where: { warehouseId, variant: { AND: variantConditions } },
      include: {
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            productId: true,
            image: { select: { url: true } },
            product: {
              select: {
                name: true,
                thumb: true,
                category: { select: { id: true, code: true, name: true } },
              },
            },
          },
        },
      },
    })

    const items: PosCatalogVariant[] = inventories
      .map((inventory) => ({
        variantId: inventory.variant.id,
        productId: inventory.variant.productId,
        sku: inventory.variant.sku,
        productName: inventory.variant.product.name,
        variantName: inventory.variant.name,
        categoryId: inventory.variant.product.category.id,
        categoryName: inventory.variant.product.category.name,
        imageUrl: inventory.variant.image?.url ?? inventory.variant.product.thumb ?? null,
        sellingPrice: inventory.sellingPrice ? inventory.sellingPrice.toFixed(2) : null,
        stockOnHand: inventory.stockOnHand,
      }))
      .sort((a, b) =>
        a.productName.localeCompare(b.productName) || a.variantName.localeCompare(b.variantName),
      )

    // Filter pills: seluruh kategori yang punya varian aktif di gudang ini,
    // TIDAK terpengaruh filter search/categoryId.
    const categories = await prisma.category.findMany({
      where: {
        products: {
          some: {
            isActive: true,
            variants: {
              some: { isActive: true, inventories: { some: { warehouseId } } },
            },
          },
        },
      },
      select: { id: true, code: true, name: true },
      orderBy: { name: 'asc' },
    })

    return { warehouseId, items, categories }
  }

  /** Proses checkout atomik: validasi, potong stok FIFO, simpan transaksi, kembalikan struk. */
  static async checkout(input: CheckoutInput, cashierId: string): Promise<PosTransactionReceipt> {
    return prisma.$transaction(async (tx) => {
      // 1. Settings (fallback default bila row singleton belum ada)
      const setting = await tx.posSetting.findUnique({ where: { id: POS_SETTING_ID } })
      const defaultWarehouseId =
        setting?.defaultWarehouseId ?? DEFAULT_POS_SETTING.defaultWarehouseId
      const taxPercentage = setting?.defaultTaxPercentage ?? DEFAULT_POS_SETTING.defaultTaxPercentage
      const allowManualItemDiscount =
        setting?.allowManualItemDiscount ?? DEFAULT_POS_SETTING.allowManualItemDiscount
      const autoPrintReceipt = setting?.autoPrintReceipt ?? DEFAULT_POS_SETTING.autoPrintReceipt

      const warehouseId = input.warehouseId ?? defaultWarehouseId
      if (!warehouseId) {
        throw new Error('Warehouse is required')
      }

      const warehouse = await tx.warehouse.findUnique({
        where: { id: warehouseId },
        select: { id: true, code: true, name: true, isActive: true },
      })
      if (!warehouse) {
        throw new Error('Warehouse not found')
      }
      if (!warehouse.isActive) {
        throw new Error('Warehouse is not active')
      }

      const cashier = await tx.user.findUnique({
        where: { id: cashierId },
        select: { id: true, username: true, fullName: true },
      })
      if (!cashier) {
        throw new Error('Cashier not found')
      }

      // 2. Harga server-side dari WarehouseInventory (harga client diabaikan)
      const variantIds = input.items.map((item) => item.variantId)
      const inventories = await tx.warehouseInventory.findMany({
        where: { warehouseId, variantId: { in: variantIds } },
        include: {
          variant: {
            select: {
              id: true,
              sku: true,
              name: true,
              image: { select: { url: true } },
              product: { select: { name: true, thumb: true } },
            },
          },
        },
      })
      const inventoryMap = new Map(inventories.map((inventory) => [inventory.variantId, inventory]))

      let subtotal = new Prisma.Decimal(0)
      let discountTotal = new Prisma.Decimal(0)
      const itemsData: Prisma.PosTransactionItemCreateWithoutTransactionInput[] = []

      for (const line of input.items) {
        const inventory = inventoryMap.get(line.variantId)
        if (!inventory || inventory.sellingPrice === null) {
          throw new Error(`Item not available in this warehouse: ${line.variantId}`)
        }
        const sku = inventory.variant.sku
        const unitPrice = inventory.sellingPrice
        const gross = unitPrice.mul(line.qty)
        const discountAmount = round2(new Prisma.Decimal(line.discountAmount ?? 0))

        if (discountAmount.gt(0) && !allowManualItemDiscount) {
          throw new Error('Manual item discount is not allowed')
        }
        if (discountAmount.gt(gross)) {
          throw new Error(`Discount exceeds line total for SKU ${sku}`)
        }

        // 3. Guard stok atomik (mencegah oversell saat dua kasir checkout bersamaan)
        const stockUpdate = await tx.warehouseInventory.updateMany({
          where: { id: inventory.id, stockOnHand: { gte: line.qty } },
          data: { stockOnHand: { decrement: line.qty } },
        })
        if (stockUpdate.count === 0) {
          throw new Error(`Insufficient stock for SKU ${sku}`)
        }

        // 4. Potong batch FIFO (ACTIVE, receivedAt ASC)
        const batches = await tx.inventoryBatch.findMany({
          where: {
            inventoryId: inventory.id,
            status: BatchStatus.ACTIVE,
            remainingQty: { gt: 0 },
          },
          orderBy: { receivedAt: 'asc' },
        })

        let remaining = line.qty
        let costTotal = new Prisma.Decimal(0)
        const batchAllocations: Array<{ batchId: string; qty: number; costPrice: string }> = []

        for (const batch of batches) {
          if (remaining <= 0) break
          const take = Math.min(batch.remainingQty, remaining)
          const nextRemaining = batch.remainingQty - take

          await tx.inventoryBatch.update({
            where: { id: batch.id },
            data: {
              remainingQty: nextRemaining,
              ...(nextRemaining === 0 ? { status: BatchStatus.DEPLETED } : {}),
            },
          })

          batchAllocations.push({
            batchId: batch.id,
            qty: take,
            costPrice: batch.costPrice.toFixed(2),
          })
          costTotal = costTotal.add(batch.costPrice.mul(take))
          remaining -= take
        }

        if (remaining > 0) {
          throw new Error(`Insufficient stock for SKU ${sku}`)
        }

        const costPrice = round2(costTotal.div(line.qty))
        const lineTotal = round2(gross.sub(discountAmount))

        subtotal = subtotal.add(gross)
        discountTotal = discountTotal.add(discountAmount)

        itemsData.push({
          variant: { connect: { id: line.variantId } },
          sku,
          productName: inventory.variant.product.name,
          variantName: inventory.variant.name,
          thumb: inventory.variant.image?.url ?? inventory.variant.product.thumb ?? null,
          qty: line.qty,
          unitPrice,
          discountAmount,
          costPrice,
          lineTotal,
          batchAllocations,
        })
      }

      // 5. Total & pajak: tax = (subtotal - discount) * taxPercentage / 100
      const taxable = subtotal.sub(discountTotal)
      const taxAmount = round2(taxable.mul(taxPercentage).div(100))
      const totalAmount = round2(taxable.add(taxAmount))

      // 6. Pembayaran
      let cashReceived: Prisma.Decimal | null = null
      let changeDue: Prisma.Decimal | null = null
      if (input.paymentMethod === 'CASH') {
        cashReceived = round2(new Prisma.Decimal(input.cashReceived ?? 0))
        if (cashReceived.lt(totalAmount)) {
          throw new Error('Insufficient cash received')
        }
        changeDue = round2(cashReceived.sub(totalAmount))
      }

      // 7. Nomor transaksi (sequence atomik) & simpan
      const code = await PosSettingsService.generateTransactionCode(tx)

      const transaction = await tx.posTransaction.create({
        data: {
          code,
          warehouseId,
          cashierId,
          paymentMethod: input.paymentMethod,
          status: 'COMPLETED',
          subtotal: round2(subtotal),
          discountTotal: round2(discountTotal),
          taxPercentage,
          taxAmount,
          totalAmount,
          cashReceived,
          changeDue,
          notes: input.notes ?? null,
          items: { create: itemsData },
        },
        include: { items: true },
      })

      return {
        id: transaction.id,
        code: transaction.code,
        status: transaction.status,
        paymentMethod: transaction.paymentMethod,
        subtotal: transaction.subtotal.toFixed(2),
        discountTotal: transaction.discountTotal.toFixed(2),
        taxPercentage: transaction.taxPercentage.toFixed(2),
        taxAmount: transaction.taxAmount.toFixed(2),
        totalAmount: transaction.totalAmount.toFixed(2),
        cashReceived: transaction.cashReceived ? transaction.cashReceived.toFixed(2) : null,
        changeDue: transaction.changeDue ? transaction.changeDue.toFixed(2) : null,
        notes: transaction.notes,
        createdAt: transaction.createdAt,
        cashier: { id: cashier.id, username: cashier.username, fullName: cashier.fullName },
        warehouse: { id: warehouse.id, code: warehouse.code, name: warehouse.name },
        items: transaction.items.map((item) => ({
          id: item.id,
          variantId: item.variantId,
          sku: item.sku,
          productName: item.productName,
          variantName: item.variantName,
          thumb: item.thumb,
          qty: item.qty,
          unitPrice: item.unitPrice.toFixed(2),
          discountAmount: item.discountAmount.toFixed(2),
          costPrice: item.costPrice.toFixed(2),
          lineTotal: item.lineTotal.toFixed(2),
          batchAllocations: (item.batchAllocations as PosReceiptItem['batchAllocations']) ?? null,
        })),
        autoPrintReceipt,
      }
    })
  }

  /** Riwayat transaksi POS dengan filter gudang, pencarian, urutan, dan paginasi. */
  static async getTransactions(query: PosTransactionsQueryInput): Promise<PosTransactionsListResult> {
    const page = Math.max(1, query.page ?? 1)
    const limit = Math.min(100, Math.max(1, query.limit ?? 10))
    const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc'
    const search = query.search?.trim()

    const conditions: Prisma.PosTransactionWhereInput[] = []
    if (query.warehouseId) {
      conditions.push({ warehouseId: query.warehouseId })
    }
    if (search) {
      const matchedCashiers = await prisma.user.findMany({
        where: {
          OR: [
            { username: { contains: search, mode: 'insensitive' } },
            { fullName: { contains: search, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
      })
      conditions.push({
        OR: [
          { code: { contains: search, mode: 'insensitive' } },
          ...(matchedCashiers.length > 0
            ? [{ cashierId: { in: matchedCashiers.map((user) => user.id) } }]
            : []),
        ],
      })
    }
    const where: Prisma.PosTransactionWhereInput =
      conditions.length > 0 ? { AND: conditions } : {}

    const [total, rows] = await Promise.all([
      prisma.posTransaction.count({ where }),
      prisma.posTransaction.findMany({
        where,
        select: {
          id: true,
          code: true,
          status: true,
          paymentMethod: true,
          subtotal: true,
          discountTotal: true,
          taxAmount: true,
          totalAmount: true,
          notes: true,
          createdAt: true,
          cashierId: true,
          warehouseId: true,
          items: { select: { qty: true } },
        },
        orderBy: { createdAt: sortOrder },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ])

    const cashierIds = [...new Set(rows.map((row) => row.cashierId))]
    const warehouseIds = [...new Set(rows.map((row) => row.warehouseId))]
    const [cashiers, warehouses] = await Promise.all([
      cashierIds.length > 0
        ? prisma.user.findMany({
            where: { id: { in: cashierIds } },
            select: { id: true, username: true, fullName: true },
          })
        : Promise.resolve([]),
      warehouseIds.length > 0
        ? prisma.warehouse.findMany({
            where: { id: { in: warehouseIds } },
            select: { id: true, code: true, name: true },
          })
        : Promise.resolve([]),
    ])
    const cashierMap = new Map(cashiers.map((cashier) => [cashier.id, cashier]))
    const warehouseMap = new Map(warehouses.map((warehouse) => [warehouse.id, warehouse]))

    const items: PosTransactionListItem[] = rows.map((row) => {
      const cashier = cashierMap.get(row.cashierId)
      const warehouse = warehouseMap.get(row.warehouseId)
      return {
        id: row.id,
        code: row.code,
        status: row.status,
        createdAt: row.createdAt,
        paymentMethod: row.paymentMethod,
        subtotal: row.subtotal.toFixed(2),
        discountTotal: row.discountTotal.toFixed(2),
        taxAmount: row.taxAmount.toFixed(2),
        totalAmount: row.totalAmount.toFixed(2),
        totalQty: row.items.reduce((sum, item) => sum + item.qty, 0),
        notes: row.notes,
        cashier: {
          id: row.cashierId,
          username: cashier?.username ?? '-',
          fullName: cashier?.fullName ?? null,
        },
        warehouse: {
          id: row.warehouseId,
          code: warehouse?.code ?? '-',
          name: warehouse?.name ?? '-',
        },
      }
    })

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    }
  }

  /** Detail satu transaksi POS beserta seluruh item (struk). */
  static async getTransactionById(id: string): Promise<PosTransactionReceipt> {
    const transaction = await prisma.posTransaction.findUnique({
      where: { id },
      include: { items: true },
    })
    if (!transaction) {
      throw new Error('Transaction not found')
    }

    const [cashier, warehouse, setting] = await Promise.all([
      prisma.user.findUnique({
        where: { id: transaction.cashierId },
        select: { id: true, username: true, fullName: true },
      }),
      prisma.warehouse.findUnique({
        where: { id: transaction.warehouseId },
        select: { id: true, code: true, name: true },
      }),
      prisma.posSetting.findUnique({
        where: { id: POS_SETTING_ID },
        select: { autoPrintReceipt: true },
      }),
    ])
    if (!cashier) {
      throw new Error('Cashier not found')
    }
    if (!warehouse) {
      throw new Error('Warehouse not found')
    }

    return {
      id: transaction.id,
      code: transaction.code,
      status: transaction.status,
      paymentMethod: transaction.paymentMethod,
      subtotal: transaction.subtotal.toFixed(2),
      discountTotal: transaction.discountTotal.toFixed(2),
      taxPercentage: transaction.taxPercentage.toFixed(2),
      taxAmount: transaction.taxAmount.toFixed(2),
      totalAmount: transaction.totalAmount.toFixed(2),
      cashReceived: transaction.cashReceived ? transaction.cashReceived.toFixed(2) : null,
      changeDue: transaction.changeDue ? transaction.changeDue.toFixed(2) : null,
      notes: transaction.notes,
      createdAt: transaction.createdAt,
      cashier: { id: cashier.id, username: cashier.username, fullName: cashier.fullName },
      warehouse: { id: warehouse.id, code: warehouse.code, name: warehouse.name },
      items: transaction.items.map(toReceiptItem),
      autoPrintReceipt: setting?.autoPrintReceipt ?? DEFAULT_POS_SETTING.autoPrintReceipt,
    }
  }
}
