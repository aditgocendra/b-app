import { z } from '@hono/zod-openapi'

// --- WAREHOUSE SCHEMAS ---
export const WarehouseUserSummarySchema = z.object({
  id: z.string(),
  username: z.string(),
  fullName: z.string().nullable().optional(),
  email: z.string().email(),
})

export const WarehouseSchema = z.object({
  id: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174000' }),
  userId: z.string().nullable().optional().openapi({ example: '123e4567-e89b-12d3-a456-426614174009', description: 'ID user pengelola gudang' }),
  code: z.string().length(5, 'Warehouse code must be exactly 5 characters').openapi({ example: 'WHJKT' }),
  name: z.string().min(2).max(255).openapi({ example: 'Gudang A - Jakarta Pusat' }),
  address: z.string().nullable().optional().openapi({ example: 'Kav. 12, Kawasan Industri Pulogadung' }),
  isActive: z.boolean().openapi({ example: true }),
  createdAt: z.string().openapi({ example: '2026-11-21T13:00:00Z' }),
  updatedAt: z.string().openapi({ example: '2026-11-21T13:00:00Z' }),
  user: WarehouseUserSummarySchema.nullable().optional(),
})

export const CreateWarehouseSchema = z.object({
  userId: z.string().uuid().nullable().optional().openapi({ description: 'Optional user ID pengelola gudang' }),
  code: z.string().length(5, 'Warehouse code must be exactly 5 characters').openapi({ example: 'WHJKT' }),
  name: z.string().min(2).max(255).openapi({ example: 'Gudang A - Jakarta Pusat' }),
  address: z.string().nullable().optional().openapi({ example: 'Kav. 12, Kawasan Industri Pulogadung' }),
  isActive: z.boolean().optional().default(true),
})

export const UpdateWarehouseSchema = z.object({
  name: z.string().min(2).max(255).optional().openapi({ example: 'Gudang A - Jakarta Pusat' }),
  userId: z.string().uuid().nullable().optional().openapi({ description: 'Optional user ID pengelola gudang' }),
  address: z.string().nullable().optional().openapi({ example: 'Kav. 12, Kawasan Industri Pulogadung' }),
  isActive: z.boolean().optional(),
})

// --- INVENTORY BATCH & WAREHOUSE INVENTORY ---
export const BatchStatusEnum = z.enum(['INBOUND', 'ACTIVE', 'DEPLETED'])
export const TransferStatusEnum = z.enum(['DRAFT', 'REQUESTED', 'APPROVED', 'IN_TRANSIT', 'COMPLETED', 'REJECTED', 'CANCELLED'])

export const AddStockBatchSchema = z.object({
  warehouseId: z.string().uuid(),
  variantId: z.string().uuid(),
  qty: z.number().int().positive().openapi({ example: 50 }),
  costPrice: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).openapi({ example: 15000000 }),
  sellingPrice: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().openapi({ example: 18000000 }),
  status: z.enum(['ACTIVE', 'INBOUND']).optional().default('ACTIVE'),
})

export const DeductStockSchema = z.object({
  warehouseId: z.string().uuid(),
  variantId: z.string().uuid(),
  qty: z.number().int().positive().openapi({ example: 5 }),
  autoActivateInbound: z.boolean().optional().default(false),
})

export const ActivateInboundBatchSchema = z.object({
  inventoryId: z.string().uuid(),
  newSellingPrice: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional(),
})

// --- STOCK OPNAME SCHEMAS ---
export const OpnameStatusEnum = z.enum(['DRAFT', 'COMPLETED', 'CANCELLED'])
export const OpnameMethodEnum = z.enum(['FULL_COUNT', 'CYCLE_COUNT', 'SPOT_CHECK'])
export const OpnameItemConditionEnum = z.enum(['GOOD', 'DAMAGED', 'MISSING'])

const AuditDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Audit date must use YYYY-MM-DD format')

export const StockOpnameItemInputSchema = z.object({
  variantId: z.string().uuid(),
  countedQty: z.number().int().nonnegative().nullable().optional().default(null),
  condition: OpnameItemConditionEnum.optional().default('GOOD'),
  notes: z.string().max(500).nullable().optional(),
})

export const CreateStockOpnameSchema = z.object({
  warehouseId: z.string().uuid(),
  auditDate: AuditDateSchema,
  recorderId: z.string().uuid(),
  method: OpnameMethodEnum.optional().default('FULL_COUNT'),
  notes: z.string().max(500).nullable().optional(),
  items: z.array(StockOpnameItemInputSchema).min(1, 'At least 1 opname item is required'),
})

export const UpdateStockOpnameSchema = CreateStockOpnameSchema

export const ListStockOpnamesQuerySchema = z.object({
  search: z.string().optional(),
  warehouseId: z.string().uuid().optional(),
  status: OpnameStatusEnum.optional(),
  page: z.string().regex(/^\d+$/).optional().default('1'),
  limit: z.string().regex(/^\d+$/).optional().default('10'),
})

export const ListOpnameCandidatesQuerySchema = z.object({
  warehouseId: z.string().uuid(),
  categoryId: z.string().optional(),
  brandId: z.string().optional(),
  search: z.string().optional(),
})

export const CancelStockOpnameSchema = z.object({
  notes: z.string().max(500).nullable().optional(),
})

export const BulkDeleteStockOpnamesSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'At least 1 stock opname id is required'),
})

// --- STOCK TRANSFER SCHEMAS ---
export const StockTransferItemInputSchema = z.object({
  variantId: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174002' }),
  requestedQty: z.number().int().positive().optional().openapi({ example: 10 }),
  shippedQty: z.number().int().positive().optional().openapi({ example: 10 }),
})

export const CreateStockTransferSchema = z.object({
  code: z.string().optional().openapi({ example: 'TRF-202611-0001' }),
  fromWarehouseId: z.string().uuid().nullable().optional().openapi({ example: '123e4567-e89b-12d3-a456-426614174000' }),
  toWarehouseId: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174001' }),
  status: z.enum(['REQUESTED', 'DRAFT', 'IN_TRANSIT']).optional().default('REQUESTED'),
  notes: z.string().nullable().optional().openapi({ example: 'Restock urgent menjelang promo akhir pekan' }),
  items: z.array(StockTransferItemInputSchema).min(1, 'At least 1 transfer item is required'),
})

export const UpdateStockTransferSchema = z.object({
  fromWarehouseId: z.string().uuid().nullable().optional(),
  toWarehouseId: z.string().uuid(),
  status: z.enum(['REQUESTED', 'DRAFT', 'IN_TRANSIT']).optional().default('REQUESTED'),
  notes: z.string().nullable().optional(),
  items: z.array(StockTransferItemInputSchema).min(1, 'At least 1 transfer item is required'),
})

export const ApproveStockTransferSchema = z.object({
  fromWarehouseId: z.string().uuid(),
})

export const ListStockTransfersQuerySchema = z.object({
  status: TransferStatusEnum.optional(),
  fromWarehouseId: z.string().uuid().optional(),
  toWarehouseId: z.string().uuid().optional(),
  search: z.string().optional(),
  page: z.string().regex(/^\d+$/).optional().default('1'),
  limit: z.string().regex(/^\d+$/).optional().default('10'),
})

export const ListWarehouseInventoryQuerySchema = z.object({
  warehouseId: z.string().uuid().optional(),
  search: z.string().optional(),
  page: z.string().regex(/^\d+$/).optional().default('1'),
  limit: z.string().regex(/^\d+$/).optional().default('10'),
})

export const ListVariantBatchesQuerySchema = z.object({
  warehouseId: z.string().uuid(),
  variantId: z.string().uuid(),
})

export type CreateWarehouseInput = z.input<typeof CreateWarehouseSchema>
export type UpdateWarehouseInput = z.input<typeof UpdateWarehouseSchema>
export type AddStockBatchInput = z.input<typeof AddStockBatchSchema>
export type DeductStockInput = z.input<typeof DeductStockSchema>
export type ActivateInboundBatchInput = z.input<typeof ActivateInboundBatchSchema>
export type CreateStockTransferInput = z.input<typeof CreateStockTransferSchema>
export type UpdateStockTransferInput = z.input<typeof UpdateStockTransferSchema>
export type ApproveStockTransferInput = z.input<typeof ApproveStockTransferSchema>
export type ListStockTransfersQueryInput = z.input<typeof ListStockTransfersQuerySchema>
export type ListWarehouseInventoryQueryInput = z.input<typeof ListWarehouseInventoryQuerySchema>
export type StockOpnameItemInput = z.input<typeof StockOpnameItemInputSchema>
export type CreateStockOpnameInput = z.input<typeof CreateStockOpnameSchema>
export type UpdateStockOpnameInput = z.input<typeof UpdateStockOpnameSchema>
export type ListStockOpnamesQueryInput = z.input<typeof ListStockOpnamesQuerySchema>
export type ListOpnameCandidatesQueryInput = z.input<typeof ListOpnameCandidatesQuerySchema>
export type CancelStockOpnameInput = z.input<typeof CancelStockOpnameSchema>
export type BulkDeleteStockOpnamesInput = z.input<typeof BulkDeleteStockOpnamesSchema>

