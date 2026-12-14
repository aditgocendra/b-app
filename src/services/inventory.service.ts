import { prisma } from '../db/prisma'
import { Prisma, BatchStatus, TransferStatus } from '@prisma/client'
import { logger } from '../utils/logger'
import { StorageService } from './storage.service'
import type {
  CreateWarehouseInput,
  UpdateWarehouseInput,
  AddStockBatchInput,
  DeductStockInput,
  ActivateInboundBatchInput,
  CreateStockTransferInput,
  UpdateStockTransferInput,
  ApproveStockTransferInput,
  ListStockTransfersQueryInput,
  ListWarehouseInventoryQueryInput,
} from '../validations/inventory.schema'

export interface DeductStockParams {
  warehouseId: string
  variantId: string
  qty: number
  autoActivateInbound?: boolean
}

export interface BatchAllocation {
  sourceBatchId: string
  qty: number
  costPrice: number
}

export interface DeductStockResult {
  inventoryId: string
  allocations: BatchAllocation[]
  totalDeducted: number
  remainingStockOnHand: number
  hasInboundBatch: boolean
  activatedBatchId: string | null
}

export class InventoryService {
  /**
   * Helper internal untuk memotong stok FIFO dengan row-level lock (FOR UPDATE).
   * Business Invariant 4: Locking (SELECT id FROM warehouse_inventories WHERE id = $1 FOR UPDATE).
   * Business Invariant 5: Pemotongan Stok FIFO (ACTIVE batches, oldest receivedAt first).
   * Business Invariant 6: Auto-check INBOUND batch saat stockOnHand === 0.
   */
  static async deductStockFIFO(
    tx: Prisma.TransactionClient,
    params: DeductStockParams,
  ): Promise<DeductStockResult> {
    const { warehouseId, variantId, qty, autoActivateInbound } = params

    if (qty <= 0) {
      throw new Error('Deduction quantity must be greater than zero')
    }

    // 1. Locate WarehouseInventory record
    const inv = await tx.warehouseInventory.findUnique({
      where: {
        variantId_warehouseId: { variantId, warehouseId },
      },
    })

    if (!inv) {
      throw new Error(
        `Inventory record not found for variant ${variantId} in warehouse ${warehouseId}`,
      )
    }

    // 2. Anti Race-Condition: Row-level locking with raw SQL
    await tx.$executeRawUnsafe(
      'SELECT id FROM warehouse_inventories WHERE id = $1::uuid FOR UPDATE',
      inv.id,
    )

    // 3. Re-read fresh stockOnHand under row lock
    const lockedInv = await tx.warehouseInventory.findUnique({
      where: { id: inv.id },
    })

    if (!lockedInv || lockedInv.stockOnHand < qty) {
      throw new Error(
        `Insufficient stock for variant ${variantId}. Stock on hand: ${lockedInv?.stockOnHand ?? 0}, requested: ${qty}`,
      )
    }

    // 4. Fetch ACTIVE batches with remainingQty > 0 ordered by receivedAt ASC (FIFO)
    const activeBatches = await tx.inventoryBatch.findMany({
      where: {
        inventoryId: inv.id,
        status: BatchStatus.ACTIVE,
        remainingQty: { gt: 0 },
      },
      orderBy: { receivedAt: 'asc' },
    })

    let needed = qty
    const allocations: BatchAllocation[] = []

    for (const batch of activeBatches) {
      if (needed <= 0) break

      const take = Math.min(batch.remainingQty, needed)
      const newRemaining = batch.remainingQty - take
      needed -= take

      await tx.inventoryBatch.update({
        where: { id: batch.id },
        data: {
          remainingQty: newRemaining,
          status: newRemaining === 0 ? BatchStatus.DEPLETED : BatchStatus.ACTIVE,
        },
      })

      allocations.push({
        sourceBatchId: batch.id,
        qty: take,
        costPrice: batch.costPrice.toNumber(),
      })
    }

    if (needed > 0) {
      throw new Error(
        `Batch inconsistency: Insufficient active batch quantity to deduct ${qty}. Missing ${needed} units in batches.`,
      )
    }

    // 5. Deduct stockOnHand in WarehouseInventory
    const newStockOnHand = lockedInv.stockOnHand - qty
    await tx.warehouseInventory.update({
      where: { id: inv.id },
      data: { stockOnHand: newStockOnHand },
    })

    // 6. Invariant 6: Area Inbound & Auto-Check saat Stok Real 0
    let hasInboundBatch = false
    let activatedBatchId: string | null = null
    let finalStockOnHand = newStockOnHand

    if (newStockOnHand === 0) {
      const oldestInbound = await tx.inventoryBatch.findFirst({
        where: {
          inventoryId: inv.id,
          status: BatchStatus.INBOUND,
          remainingQty: { gt: 0 },
        },
        orderBy: { receivedAt: 'asc' },
      })

      if (oldestInbound) {
        hasInboundBatch = true
        if (autoActivateInbound) {
          // (a) Langsung mengaktifkan batch INBOUND tersebut menjadi ACTIVE dan mengisi stockOnHand
          await tx.inventoryBatch.update({
            where: { id: oldestInbound.id },
            data: { status: BatchStatus.ACTIVE },
          })

          await tx.warehouseInventory.update({
            where: { id: inv.id },
            data: { stockOnHand: oldestInbound.remainingQty },
          })

          activatedBatchId = oldestInbound.id
          finalStockOnHand = oldestInbound.remainingQty
          logger.info(
            { inventoryId: inv.id, batchId: oldestInbound.id, qty: oldestInbound.remainingQty },
            'Auto-activated oldest INBOUND batch as stockOnHand hit 0',
          )
        } else {
          // (b) Menandai hasInboundBatch: true agar admin gudang bisa konfirmasi harga jual baru
          logger.info(
            { inventoryId: inv.id, batchId: oldestInbound.id },
            'StockOnHand reached 0; INBOUND batch detected awaiting activation/price confirmation',
          )
        }
      }
    }

    return {
      inventoryId: inv.id,
      allocations,
      totalDeducted: qty,
      remainingStockOnHand: finalStockOnHand,
      hasInboundBatch,
      activatedBatchId,
    }
  }

  /**
   * Promosikan batch INBOUND tertua menjadi ACTIVE, menambah stockOnHand, dan opsional memperbarui sellingPrice.
   * Business Invariant 6: Area Inbound Activation.
   */
  static async activateInboundBatch(input: ActivateInboundBatchInput) {
    const { inventoryId, newSellingPrice } = input

    return prisma.$transaction(async (tx) => {
      // 1. Lock inventory row
      await tx.$executeRawUnsafe(
        'SELECT id FROM warehouse_inventories WHERE id = $1::uuid FOR UPDATE',
        inventoryId,
      )

      const inv = await tx.warehouseInventory.findUnique({
        where: { id: inventoryId },
      })
      if (!inv) {
        throw new Error(`Warehouse inventory with ID ${inventoryId} not found`)
      }

      // 2. Find oldest INBOUND batch
      const oldestInbound = await tx.inventoryBatch.findFirst({
        where: {
          inventoryId,
          status: BatchStatus.INBOUND,
          remainingQty: { gt: 0 },
        },
        orderBy: { receivedAt: 'asc' },
      })

      if (!oldestInbound) {
        throw new Error('No INBOUND batch with remaining quantity found for activation')
      }

      // 3. Promote batch to ACTIVE
      const updatedBatch = await tx.inventoryBatch.update({
        where: { id: oldestInbound.id },
        data: { status: BatchStatus.ACTIVE },
      })

      // 4. Update WarehouseInventory
      const updateData: Prisma.WarehouseInventoryUpdateInput = {
        stockOnHand: { increment: oldestInbound.remainingQty },
      }

      if (newSellingPrice !== undefined && newSellingPrice !== null) {
        updateData.sellingPrice = new Prisma.Decimal(newSellingPrice)
      }

      const updatedInv = await tx.warehouseInventory.update({
        where: { id: inventoryId },
        data: updateData,
        include: {
          variant: true,
          warehouse: true,
        },
      })

      return {
        message: 'Inbound batch successfully activated',
        inventory: {
          id: updatedInv.id,
          variantId: updatedInv.variantId,
          warehouseId: updatedInv.warehouseId,
          stockOnHand: updatedInv.stockOnHand,
          sellingPrice: updatedInv.sellingPrice ? updatedInv.sellingPrice.toNumber() : null,
          variantName: updatedInv.variant.name,
          warehouseName: updatedInv.warehouse.name,
        },
        activatedBatch: {
          id: updatedBatch.id,
          qtyAdded: updatedBatch.remainingQty,
          status: updatedBatch.status,
          receivedAt: updatedBatch.receivedAt.toISOString(),
        },
      }
    })
  }

  /**
   * Membuat stock transfer (mendukung Pull / REQUESTED dan Push / DRAFT / IN_TRANSIT).
   * Business Invariant 7: Dual-Flow Stock Transfer (Pull & Push).
   */
  static async createStockTransfer(input: CreateStockTransferInput) {
    logger.info({ input }, 'Creating stock transfer')

    const status = input.status || TransferStatus.REQUESTED

    // Validasi alur Pull vs Push
    if (status === TransferStatus.REQUESTED) {
      // Alur Pull (Request): requestedQty wajib diisi pada setiap item
      for (const item of input.items) {
        if (!item.requestedQty || item.requestedQty <= 0) {
          throw new Error('Pull transfer (REQUESTED) requires positive requestedQty for every item')
        }
      }
    } else {
      // Alur Push (DRAFT / IN_TRANSIT): fromWarehouseId dan shippedQty wajib diisi
      if (!input.fromWarehouseId) {
        throw new Error('Push transfer requires fromWarehouseId')
      }
      for (const item of input.items) {
        if (!item.shippedQty || item.shippedQty <= 0) {
          throw new Error('Push transfer requires positive shippedQty for every item')
        }
      }
    }

    if (input.fromWarehouseId && input.fromWarehouseId === input.toWarehouseId) {
      throw new Error('Source warehouse and destination warehouse cannot be the same')
    }

    // Verify warehouses exist
    if (input.fromWarehouseId) {
      const fromWh = await prisma.warehouse.findUnique({ where: { id: input.fromWarehouseId } })
      if (!fromWh) throw new Error(`Source warehouse ${input.fromWarehouseId} not found`)
    }
    const toWh = await prisma.warehouse.findUnique({ where: { id: input.toWarehouseId } })
    if (!toWh) throw new Error(`Destination warehouse ${input.toWarehouseId} not found`)

    // Generate unique code if not given
    const now = new Date()
    const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`
    const randomSuffix = Math.floor(1000 + Math.random() * 9000)
    const code = input.code || `TRF-${yyyymm}-${randomSuffix}`

    return prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.create({
        data: {
          code,
          fromWarehouseId: input.fromWarehouseId ?? null,
          toWarehouseId: input.toWarehouseId,
          status,
          notes: input.notes ?? null,
          items: {
            create: input.items.map((it) => ({
              variantId: it.variantId,
              requestedQty: it.requestedQty ?? null,
              shippedQty: it.shippedQty ?? null,
            })),
          },
        },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: {
            include: { variant: true },
          },
        },
      })

      // Jika langsung IN_TRANSIT saat push, langsung eksekusi pemotongan FIFO
      if (status === TransferStatus.IN_TRANSIT) {
        if (!transfer.fromWarehouseId) {
          throw new Error('Cannot ship transfer without fromWarehouseId')
        }

        for (const item of transfer.items) {
          const qtyToShip = item.shippedQty ?? item.requestedQty ?? 0
          if (qtyToShip <= 0) {
            throw new Error(`Invalid shipping quantity for variant ${item.variantId}`)
          }

          const deduction = await InventoryService.deductStockFIFO(tx, {
            warehouseId: transfer.fromWarehouseId,
            variantId: item.variantId,
            qty: qtyToShip,
          })

          await tx.stockTransferItem.update({
            where: { id: item.id },
            data: {
              shippedQty: qtyToShip,
              batchAllocations: deduction.allocations as unknown as Prisma.InputJsonValue,
            },
          })
        }
      }

      return transfer
    })
  }

  /**
   * Menyetujui transfer (hanya untuk status REQUESTED).
   */
  static async approveStockTransfer(transferId: string, input: ApproveStockTransferInput) {
    const transfer = await prisma.stockTransfer.findUnique({
      where: { id: transferId },
      include: { items: true },
    })

    if (!transfer) {
      throw new Error(`Stock transfer ${transferId} not found`)
    }

    if (transfer.status !== TransferStatus.REQUESTED) {
      throw new Error(`Cannot approve transfer in status ${transfer.status}. Must be REQUESTED`)
    }

    if (input.fromWarehouseId === transfer.toWarehouseId) {
      throw new Error('Source warehouse and destination warehouse cannot be the same')
    }

    return prisma.stockTransfer.update({
      where: { id: transferId },
      data: {
        fromWarehouseId: input.fromWarehouseId,
        status: TransferStatus.APPROVED,
      },
      include: {
        fromWarehouse: true,
        toWarehouse: true,
        items: { include: { variant: true } },
      },
    })
  }

  /**
   * Mengirim transfer stok: status berubah ke IN_TRANSIT, memanggil deductStockFIFO,
   * dan menyimpan alokasi batch ke StockTransferItem.batchAllocations.
   * Business Invariant 5: FIFO stock deduction at source warehouse.
   */
  static async shipStockTransfer(transferId: string) {
    logger.info({ transferId }, 'Shipping stock transfer')

    return prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id: transferId },
        include: { items: true },
      })

      if (!transfer) {
        throw new Error(`Stock transfer ${transferId} not found`)
      }

      // Validasi transisi status
      if (
        transfer.status === TransferStatus.COMPLETED ||
        transfer.status === TransferStatus.CANCELLED ||
        transfer.status === TransferStatus.REJECTED ||
        transfer.status === TransferStatus.IN_TRANSIT
      ) {
        throw new Error(
          `Invalid status transition: Cannot ship transfer that is already ${transfer.status}`,
        )
      }

      if (!transfer.fromWarehouseId) {
        throw new Error(
          'Cannot ship transfer without origin warehouse (fromWarehouseId must be assigned)',
        )
      }

      for (const item of transfer.items) {
        const qtyToShip = item.shippedQty ?? item.requestedQty ?? 0
        if (qtyToShip <= 0) {
          throw new Error(`Item ${item.variantId} has no valid quantity to ship`)
        }

        // Deduct FIFO from source warehouse
        const deduction = await InventoryService.deductStockFIFO(tx, {
          warehouseId: transfer.fromWarehouseId,
          variantId: item.variantId,
          qty: qtyToShip,
        })

        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: {
            shippedQty: qtyToShip,
            batchAllocations: deduction.allocations as unknown as Prisma.InputJsonValue,
          },
        })
      }

      return tx.stockTransfer.update({
        where: { id: transferId },
        data: { status: TransferStatus.IN_TRANSIT },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { variant: true } },
        },
      })
    })
  }

  /**
   * Menerima barang di gudang tujuan: status COMPLETED, membaca batchAllocations,
   * dan membuat InventoryBatch baru berstatus INBOUND di gudang tujuan (upsert WarehouseInventory).
   * Business Invariant 6: Stok masuk dari transfer COMPLETED wajib masuk sebagai batch INBOUND.
   */
  static async receiveStockTransfer(transferId: string) {
    logger.info({ transferId }, 'Receiving stock transfer at destination')

    return prisma.$transaction(async (tx) => {
      const transfer = await tx.stockTransfer.findUnique({
        where: { id: transferId },
        include: { items: true },
      })

      if (!transfer) {
        throw new Error(`Stock transfer ${transferId} not found`)
      }

      if (transfer.status !== TransferStatus.IN_TRANSIT) {
        throw new Error(
          `Cannot receive transfer in status ${transfer.status}. Transfer must be IN_TRANSIT to be received.`,
        )
      }

      for (const item of transfer.items) {
        // Upsert WarehouseInventory for destination warehouse
        const destInv = await tx.warehouseInventory.upsert({
          where: {
            variantId_warehouseId: {
              variantId: item.variantId,
              warehouseId: transfer.toWarehouseId,
            },
          },
          create: {
            variantId: item.variantId,
            warehouseId: transfer.toWarehouseId,
            stockOnHand: 0,
            stockReserved: 0,
          },
          update: {},
        })

        const allocations = (item.batchAllocations as unknown as BatchAllocation[]) || []

        if (allocations.length > 0) {
          // Buat batch INBOUND untuk setiap alokasi kloter HPP
          for (const alloc of allocations) {
            await tx.inventoryBatch.create({
              data: {
                inventoryId: destInv.id,
                status: BatchStatus.INBOUND, // Inbound area!
                initialQty: alloc.qty,
                remainingQty: alloc.qty,
                costPrice: new Prisma.Decimal(alloc.costPrice),
                receivedAt: new Date(),
              },
            })
          }
        } else {
          // Fallback jika tidak ada breakdown alokasi (misal transfer direct lama)
          const qty = item.shippedQty ?? item.requestedQty ?? 0
          if (qty > 0) {
            await tx.inventoryBatch.create({
              data: {
                inventoryId: destInv.id,
                status: BatchStatus.INBOUND,
                initialQty: qty,
                remainingQty: qty,
                costPrice: destInv.costPrice,
                receivedAt: new Date(),
              },
            })
          }
        }
      }

      return tx.stockTransfer.update({
        where: { id: transferId },
        data: { status: TransferStatus.COMPLETED },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: { include: { variant: true } },
        },
      })
    })
  }

  /**
   * Reject / Cancel transfer
   */
  static async rejectStockTransfer(transferId: string, notes?: string) {
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId } })
    if (!transfer) throw new Error(`Stock transfer ${transferId} not found`)
    if (transfer.status === TransferStatus.COMPLETED || transfer.status === TransferStatus.IN_TRANSIT) {
      throw new Error(`Cannot reject transfer that is already ${transfer.status}`)
    }

    return prisma.stockTransfer.update({
      where: { id: transferId },
      data: {
        status: TransferStatus.REJECTED,
        notes: notes ? `${transfer.notes ? transfer.notes + '\n' : ''}Rejected: ${notes}` : transfer.notes,
      },
    })
  }

  static async cancelStockTransfer(transferId: string, notes?: string) {
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId } })
    if (!transfer) throw new Error(`Stock transfer ${transferId} not found`)
    if (transfer.status === TransferStatus.COMPLETED || transfer.status === TransferStatus.IN_TRANSIT) {
      throw new Error(`Cannot cancel transfer that is already ${transfer.status}`)
    }

    return prisma.stockTransfer.update({
      where: { id: transferId },
      data: {
        status: TransferStatus.CANCELLED,
        notes: notes ? `${transfer.notes ? transfer.notes + '\n' : ''}Cancelled: ${notes}` : transfer.notes,
      },
    })
  }

  static async deleteStockTransfer(transferId: string) {
    const transfer = await prisma.stockTransfer.findUnique({ where: { id: transferId } })
    if (!transfer) throw new Error(`Stock transfer ${transferId} not found`)
    if (transfer.status === TransferStatus.COMPLETED || transfer.status === TransferStatus.IN_TRANSIT) {
      throw new Error(`Cannot delete transfer that is already ${transfer.status}`)
    }

    return prisma.$transaction(async (tx) => {
      await tx.stockTransferItem.deleteMany({ where: { transferId } })
      return tx.stockTransfer.delete({ where: { id: transferId } })
    })
  }

  // --- WAREHOUSE MANAGEMENT ---
  static async listWarehouses() {
    return prisma.warehouse.findMany({
      orderBy: { code: 'asc' },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
          },
        },
        _count: {
          select: {
            inventories: true,
            outgoingTransfers: true,
            incomingTransfers: true,
          },
        },
      },
    })
  }

  static async createWarehouse(input: CreateWarehouseInput) {
    const existing = await prisma.warehouse.findUnique({ where: { code: input.code } })
    if (existing) {
      throw new Error(`Warehouse with code ${input.code} already exists`)
    }
    return prisma.warehouse.create({
      data: {
        code: input.code,
        name: input.name,
        address: input.address ?? null,
        isActive: input.isActive ?? true,
        userId: input.userId ?? null,
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
          },
        },
      },
    })
  }

  static async getWarehouseById(id: string) {
    return prisma.warehouse.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
          },
        },
        inventories: {
          include: {
            variant: { include: { product: true } },
          },
        },
      },
    })
  }

  static async updateWarehouse(id: string, input: UpdateWarehouseInput) {
    const existing = await prisma.warehouse.findUnique({ where: { id } })
    if (!existing) {
      throw new Error(`Warehouse with ID ${id} not found`)
    }
    return prisma.warehouse.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.userId !== undefined ? { userId: input.userId } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            email: true,
          },
        },
      },
    })
  }

  static async deleteWarehouse(id: string) {
    const existing = await prisma.warehouse.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            inventories: true,
            outgoingTransfers: true,
            incomingTransfers: true,
          },
        },
      },
    })
    if (!existing) {
      throw new Error(`Warehouse with ID ${id} not found`)
    }
    if (existing._count.inventories > 0) {
      throw new Error('Cannot delete warehouse with existing inventory records')
    }
    if (existing._count.outgoingTransfers > 0 || existing._count.incomingTransfers > 0) {
      throw new Error('Cannot delete warehouse associated with stock transfers')
    }
    return prisma.warehouse.delete({
      where: { id },
    })
  }

  // --- BATCH INJECTION (e.g. PO / Initial Stock) ---
  static async addStockBatch(input: AddStockBatchInput) {
    const { warehouseId, variantId, qty, costPrice, sellingPrice, status = 'ACTIVE' } = input

    return prisma.$transaction(async (tx) => {
      // Upsert WarehouseInventory
      const inv = await tx.warehouseInventory.upsert({
        where: {
          variantId_warehouseId: { variantId, warehouseId },
        },
        create: {
          variantId,
          warehouseId,
          stockOnHand: status === 'ACTIVE' ? qty : 0,
          stockReserved: 0,
          sellingPrice: sellingPrice ? new Prisma.Decimal(sellingPrice) : null,
        },
        update: {
          ...(status === 'ACTIVE' ? { stockOnHand: { increment: qty } } : {}),
          ...(sellingPrice ? { sellingPrice: new Prisma.Decimal(sellingPrice) } : {}),
        },
      })

      // Create Batch
      const batch = await tx.inventoryBatch.create({
        data: {
          inventoryId: inv.id,
          status: status === 'ACTIVE' ? BatchStatus.ACTIVE : BatchStatus.INBOUND,
          initialQty: qty,
          remainingQty: qty,
          costPrice: new Prisma.Decimal(costPrice),
          receivedAt: new Date(),
        },
      })

      return {
        inventory: inv,
        batch,
      }
    })
  }

  /**
   * Update a DRAFT or REQUESTED stock transfer (warehouses, status, notes, items).
   */
  static async updateStockTransfer(id: string, input: UpdateStockTransferInput) {
    const existing = await prisma.stockTransfer.findUnique({
      where: { id },
      include: { items: true },
    })

    if (!existing) {
      throw new Error('Stock transfer not found')
    }

    if (
      existing.status !== TransferStatus.DRAFT &&
      existing.status !== TransferStatus.REQUESTED
    ) {
      throw new Error('Only DRAFT or REQUESTED stock transfers can be edited')
    }

    const status = input.status || existing.status

    if (status === TransferStatus.REQUESTED) {
      for (const item of input.items) {
        if (!item.requestedQty || item.requestedQty <= 0) {
          throw new Error('Pull transfer (REQUESTED) requires positive requestedQty for every item')
        }
      }
    } else {
      if (!input.fromWarehouseId) {
        throw new Error('Push transfer requires fromWarehouseId')
      }
      for (const item of input.items) {
        if (!item.shippedQty || item.shippedQty <= 0) {
          throw new Error('Push transfer requires positive shippedQty for every item')
        }
      }
    }

    if (input.fromWarehouseId && input.fromWarehouseId === input.toWarehouseId) {
      throw new Error('Source warehouse and destination warehouse cannot be the same')
    }

    if (input.fromWarehouseId) {
      const fromWh = await prisma.warehouse.findUnique({ where: { id: input.fromWarehouseId } })
      if (!fromWh) throw new Error(`Source warehouse ${input.fromWarehouseId} not found`)
    }
    const toWh = await prisma.warehouse.findUnique({ where: { id: input.toWarehouseId } })
    if (!toWh) throw new Error(`Destination warehouse ${input.toWarehouseId} not found`)

    return prisma.$transaction(async (tx) => {
      await tx.stockTransferItem.deleteMany({
        where: { transferId: id },
      })

      const transfer = await tx.stockTransfer.update({
        where: { id },
        data: {
          fromWarehouseId: input.fromWarehouseId ?? null,
          toWarehouseId: input.toWarehouseId,
          status,
          notes: input.notes ?? null,
          items: {
            create: input.items.map((it) => ({
              variantId: it.variantId,
              requestedQty: it.requestedQty ?? null,
              shippedQty: it.shippedQty ?? null,
            })),
          },
        },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: {
            include: { variant: true },
          },
        },
      })

      if (status === TransferStatus.IN_TRANSIT) {
        if (!transfer.fromWarehouseId) {
          throw new Error('Cannot ship transfer without fromWarehouseId')
        }

        for (const item of transfer.items) {
          const qtyToShip = item.shippedQty ?? item.requestedQty ?? 0
          if (qtyToShip <= 0) {
            throw new Error(`Invalid shipping quantity for variant ${item.variantId}`)
          }

          const deduction = await InventoryService.deductStockFIFO(tx, {
            warehouseId: transfer.fromWarehouseId,
            variantId: item.variantId,
            qty: qtyToShip,
          })

          await tx.stockTransferItem.update({
            where: { id: item.id },
            data: {
              shippedQty: qtyToShip,
              batchAllocations: deduction.allocations as unknown as Prisma.InputJsonValue,
            },
          })
        }
      }

      return transfer
    })
  }

  // --- LIST TRANSFERS ---
  static async listStockTransfers(filter: ListStockTransfersQueryInput) {
    const page = Math.max(1, Number(filter.page) || 1)
    const limit = Math.max(1, Math.min(100, Number(filter.limit) || 10))
    const skip = (page - 1) * limit

    const where: Prisma.StockTransferWhereInput = {}
    if (filter.status) where.status = filter.status
    if (filter.fromWarehouseId) where.fromWarehouseId = filter.fromWarehouseId
    if (filter.toWarehouseId) where.toWarehouseId = filter.toWarehouseId
    if (filter.search) {
      const q = filter.search.trim()
      where.OR = [
        { code: { contains: q, mode: 'insensitive' } },
        { notes: { contains: q, mode: 'insensitive' } },
      ]
    }

    const [total, transfers] = await Promise.all([
      prisma.stockTransfer.count({ where }),
      prisma.stockTransfer.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          fromWarehouse: true,
          toWarehouse: true,
          items: {
            include: {
              variant: {
                include: {
                  product: true,
                  image: true,
                  inventories: {
                    select: { warehouseId: true, stockOnHand: true },
                  },
                },
              },
            },
          },
        },
      }),
    ])

    const formattedTransfers = transfers.map((tr) => ({
      ...tr,
      items: tr.items.map((it) => {
        const invs = it.variant?.inventories ?? []
        const stockOnHand = tr.fromWarehouseId
          ? (invs.find((inv) => inv.warehouseId === tr.fromWarehouseId)?.stockOnHand ?? 0)
          : invs.reduce((sum, inv) => sum + inv.stockOnHand, 0)

        return {
          ...it,
          variant: it.variant
            ? {
                ...it.variant,
                stockOnHand,
                image: StorageService.toPublicUrl(
                  it.variant.image?.url ?? it.variant.product?.thumb ?? null,
                ),
                product: it.variant.product
                  ? {
                      ...it.variant.product,
                      thumb: StorageService.toPublicUrl(it.variant.product.thumb),
                    }
                  : null,
              }
            : null,
        }
      }),
    }))

    return {
      transfers: formattedTransfers,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  // --- LIST INVENTORY BY WAREHOUSE ---
  static async listWarehouseInventory(filter: ListWarehouseInventoryQueryInput) {
    const page = Math.max(1, Number(filter.page) || 1)
    const limit = Math.max(1, Math.min(100, Number(filter.limit) || 10))
    const skip = (page - 1) * limit

    const where: Prisma.WarehouseInventoryWhereInput = {}
    if (filter.warehouseId) {
      where.warehouseId = filter.warehouseId
    }
    if (filter.search) {
      const q = filter.search.trim()
      where.variant = {
        OR: [
          { name: { contains: q, mode: 'insensitive' } },
          { sku: { contains: q, mode: 'insensitive' } },
          { product: { name: { contains: q, mode: 'insensitive' } } },
        ],
      }
    }

    const [total, items] = await Promise.all([
      prisma.warehouseInventory.count({ where }),
      prisma.warehouseInventory.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        include: {
          warehouse: true,
          variant: {
            include: { product: true },
          },
          batches: {
            where: { remainingQty: { gt: 0 } },
            orderBy: { receivedAt: 'asc' },
            select: {
              id: true,
              status: true,
              remainingQty: true,
              receivedAt: true,
              // Never expose costPrice on public endpoint!
            },
          },
        },
      }),
    ])

    const formatted = items.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      warehouseId: item.warehouseId,
      warehouseCode: item.warehouse.code,
      warehouseName: item.warehouse.name,
      productName: item.variant.product.name,
      variantName: item.variant.name,
      sku: item.variant.sku,
      thumb: item.variant.product.thumb,
      stockOnHand: item.stockOnHand,
      stockReserved: item.stockReserved,
      sellingPrice: item.sellingPrice ? item.sellingPrice.toNumber() : 0,
      activeBatchesCount: item.batches.filter((b) => b.status === BatchStatus.ACTIVE).length,
      inboundBatchesCount: item.batches.filter((b) => b.status === BatchStatus.INBOUND).length,
      hasInbound: item.batches.some((b) => b.status === BatchStatus.INBOUND),
    }))

    return {
      inventories: formatted,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  /**
   * List all stock batches for a specific variant in a warehouse,
   * ordered by receivedAt ASC (FIFO) with `isCurrentFifo` indicator.
   */
  static async listVariantBatches(warehouseId: string, variantId: string) {
    const inventory = await prisma.warehouseInventory.findFirst({
      where: {
        warehouseId,
        variantId,
      },
      include: {
        warehouse: {
          select: { id: true, code: true, name: true },
        },
        batches: {
          orderBy: { receivedAt: 'asc' },
          select: {
            id: true,
            status: true,
            initialQty: true,
            remainingQty: true,
            costPrice: true,
            receivedAt: true,
          },
        },
      },
    })

    if (!inventory) {
      return {
        inventoryId: null,
        warehouseId,
        variantId,
        warehouse: null,
        stockOnHand: 0,
        stockReserved: 0,
        sellingPrice: 0,
        batches: [],
      }
    }

    const currentFifoBatch = inventory.batches.find(
      (b) => b.status === BatchStatus.ACTIVE && b.remainingQty > 0,
    )

    return {
      inventoryId: inventory.id,
      warehouseId: inventory.warehouseId,
      variantId: inventory.variantId,
      warehouse: inventory.warehouse,
      stockOnHand: inventory.stockOnHand,
      stockReserved: inventory.stockReserved,
      sellingPrice: inventory.sellingPrice ? inventory.sellingPrice.toNumber() : 0,
      batches: inventory.batches.map((b) => ({
        id: b.id,
        status: b.status,
        initialQty: b.initialQty,
        remainingQty: b.remainingQty,
        costPrice: b.costPrice ? b.costPrice.toNumber() : 0,
        receivedAt: b.receivedAt.toISOString(),
        isCurrentFifo: b.id === currentFifoBatch?.id,
      })),
    }
  }
}
