import { z } from '@hono/zod-openapi'

// --- ENUMS (samakan dengan enum Prisma) ---
export const PosPaymentMethodEnum = z.enum(['CASH', 'QRIS'])
export const PosTransactionStatusEnum = z.enum(['COMPLETED', 'VOIDED'])

const DecimalInputSchema = z.union([
  z.number().min(0),
  z.string().regex(/^\d{1,13}(\.\d{1,2})?$/, 'Must be a non-negative decimal with max 2 fraction digits'),
])

// --- QUERY SCHEMAS ---
export const CatalogQuerySchema = z.object({
  warehouseId: z.string().uuid().optional().openapi({
    example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c',
    description: 'Target warehouse; falls back to POS default warehouse',
  }),
  search: z.string().trim().max(100).optional().openapi({
    example: 'kaos',
    description: 'Search by product name, variant name, or SKU',
  }),
  categoryId: z.string().uuid().optional().openapi({
    description: 'Filter catalog items by category',
  }),
})

export const PosTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().openapi({
    example: 1,
    description: 'Page number (1-based)',
  }),
  limit: z.coerce.number().int().min(1).max(100).optional().openapi({
    example: 10,
    description: 'Items per page (max 100)',
  }),
  search: z.string().trim().max(100).optional().openapi({
    example: 'ID-261218',
    description: 'Search by transaction code, cashier username, or cashier full name',
  }),
  warehouseId: z.string().uuid().optional().openapi({
    description: 'Filter transactions by warehouse',
  }),
  sortOrder: z.enum(['asc', 'desc']).optional().openapi({
    example: 'desc',
    description: 'Sort by createdAt',
  }),
})

// --- BODY SCHEMAS ---
export const CheckoutItemSchema = z.object({
  variantId: z.string().uuid(),
  qty: z.number().int().min(1).max(100000).openapi({ example: 2 }),
  discountAmount: DecimalInputSchema.optional().openapi({
    example: 5000,
    description: 'Total discount for this line (not per unit)',
  }),
})

export const CheckoutSchema = z
  .object({
    warehouseId: z.string().uuid().optional().openapi({
      description: 'Target warehouse; falls back to POS default warehouse',
    }),
    paymentMethod: PosPaymentMethodEnum.openapi({ example: 'CASH' }),
    cashReceived: DecimalInputSchema.optional().openapi({
      example: 100000,
      description: 'Required when paymentMethod is CASH',
    }),
    notes: z.string().max(1000).optional().openapi({ example: 'Customer pickup' }),
    items: z.array(CheckoutItemSchema).min(1).openapi({ description: 'Cart items (unique variant per line)' }),
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>()
    value.items.forEach((item, index) => {
      if (seen.has(item.variantId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'variantId'],
          message: 'Duplicate variantId in cart; merge quantities into a single line',
        })
      }
      seen.add(item.variantId)
    })

    if (value.paymentMethod === 'CASH' && value.cashReceived === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['cashReceived'],
        message: 'cashReceived is required for CASH payment',
      })
    }
  })

// --- RESPONSE SCHEMAS (semua Decimal diserialisasi string) ---
export const PosCatalogCategorySchema = z.object({
  id: z.string().openapi({ example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c' }),
  code: z.string().openapi({ example: 'APP' }),
  name: z.string().openapi({ example: 'Apparel' }),
})

export const PosCatalogItemSchema = z.object({
  variantId: z.string().openapi({ example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c' }),
  productId: z.string().openapi({ example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c' }),
  sku: z.string().openapi({ example: 'KAOS-HTM-M' }),
  productName: z.string().openapi({ example: 'Kaos Hitam' }),
  variantName: z.string().openapi({ example: 'Merah - M' }),
  categoryId: z.string().openapi({ example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c' }),
  categoryName: z.string().openapi({ example: 'Apparel' }),
  imageUrl: z.string().nullable().optional().openapi({ example: 'https://cdn.example.com/kaos.jpg' }),
  sellingPrice: z.string().nullable().openapi({ example: '75000.00', description: 'Decimal as string' }),
  stockOnHand: z.number().int().openapi({ example: 12 }),
})

export const PosCatalogSchema = z.object({
  warehouseId: z.string().openapi({ example: 'b94dbba2-0c15-4fa8-bcf6-13a96860341c' }),
  items: z.array(PosCatalogItemSchema),
  categories: z.array(PosCatalogCategorySchema),
})

export const PosTransactionItemResponseSchema = z.object({
  id: z.string(),
  variantId: z.string(),
  sku: z.string().openapi({ example: 'KAOS-HTM-M' }),
  productName: z.string().openapi({ example: 'Kaos Hitam' }),
  variantName: z.string().openapi({ example: 'Merah - M' }),
  thumb: z.string().nullable().optional(),
  qty: z.number().int().openapi({ example: 2 }),
  unitPrice: z.string().openapi({ example: '75000.00' }),
  discountAmount: z.string().openapi({ example: '5000.00' }),
  costPrice: z.string().openapi({ example: '50000.00' }),
  lineTotal: z.string().openapi({ example: '145000.00' }),
  batchAllocations: z
    .array(
      z.object({
        batchId: z.string(),
        qty: z.number().int(),
        costPrice: z.string(),
      }),
    )
    .nullable()
    .optional(),
})

export const PosTransactionCashierSchema = z.object({
  id: z.string(),
  username: z.string(),
  fullName: z.string().nullable().optional(),
})

export const PosTransactionWarehouseSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
})

export const PosTransactionReceiptSchema = z.object({
  id: z.string(),
  code: z.string().openapi({ example: 'ID-261218-00001' }),
  status: PosTransactionStatusEnum.openapi({ example: 'COMPLETED' }),
  paymentMethod: PosPaymentMethodEnum.openapi({ example: 'CASH' }),
  subtotal: z.string().openapi({ example: '150000.00' }),
  discountTotal: z.string().openapi({ example: '5000.00' }),
  taxPercentage: z.string().openapi({ example: '11.00' }),
  taxAmount: z.string().openapi({ example: '15950.00' }),
  totalAmount: z.string().openapi({ example: '160950.00' }),
  cashReceived: z.string().nullable().optional().openapi({ example: '200000.00' }),
  changeDue: z.string().nullable().optional().openapi({ example: '39050.00' }),
  notes: z.string().nullable().optional(),
  createdAt: z.string().or(z.date()).openapi({ example: '2026-12-18T10:00:00.000Z' }),
  cashier: PosTransactionCashierSchema,
  warehouse: PosTransactionWarehouseSchema,
  items: z.array(PosTransactionItemResponseSchema),
  autoPrintReceipt: z.boolean().openapi({ example: true }),
})

// --- LIST / DETAIL SCHEMAS ---
export const PosTransactionListItemSchema = z.object({
  id: z.string(),
  code: z.string().openapi({ example: 'ID-261218-00001' }),
  status: PosTransactionStatusEnum.openapi({ example: 'COMPLETED' }),
  createdAt: z.string().or(z.date()).openapi({ example: '2026-12-18T10:00:00.000Z' }),
  paymentMethod: PosPaymentMethodEnum.openapi({ example: 'CASH' }),
  subtotal: z.string().openapi({ example: '150000.00' }),
  discountTotal: z.string().openapi({ example: '5000.00' }),
  taxAmount: z.string().openapi({ example: '15950.00' }),
  totalAmount: z.string().openapi({ example: '160950.00' }),
  totalQty: z.number().int().openapi({ example: 3 }),
  notes: z.string().nullable().optional(),
  cashier: PosTransactionCashierSchema,
  warehouse: PosTransactionWarehouseSchema,
})

export const PosTransactionsMetaSchema = z.object({
  page: z.number().int().openapi({ example: 1 }),
  limit: z.number().int().openapi({ example: 10 }),
  total: z.number().int().openapi({ example: 42 }),
  totalPages: z.number().int().openapi({ example: 5 }),
})

export const PosTransactionsListSchema = z.object({
  items: z.array(PosTransactionListItemSchema),
  meta: PosTransactionsMetaSchema,
})

export const PosTransactionDetailSchema = PosTransactionReceiptSchema.extend({
  voidedAt: z.string().or(z.date()).nullable().optional(),
})

export type CatalogQueryInput = z.infer<typeof CatalogQuerySchema>
export type CheckoutInput = z.infer<typeof CheckoutSchema>
export type PosTransactionsQueryInput = z.infer<typeof PosTransactionsQuerySchema>
