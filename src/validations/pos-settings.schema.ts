import { z } from '@hono/zod-openapi'

// --- ENUMS (samakan dengan enum Prisma) ---
export const PosDateTokenFormatEnum = z.enum(['NONE', 'YYMMDD', 'YYYYMMDD', 'YYMM', 'YYYYMM'])
export const PosCounterResetScheduleEnum = z.enum(['DAILY', 'MONTHLY', 'YEARLY', 'NEVER'])

// --- RESPONSE SCHEMAS ---
export const PosSettingWarehouseSummarySchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
})

export const PosSettingUpdatedBySummarySchema = z.object({
  id: z.string(),
  username: z.string(),
  fullName: z.string().nullable().optional(),
})

export const PosSettingSchema = z.object({
  id: z.string().uuid(),
  txPrefix: z.string().openapi({ example: 'ID' }),
  txDateToken: PosDateTokenFormatEnum.openapi({ example: 'YYMMDD' }),
  txSequenceDigit: z.number().int().openapi({ example: 5 }),
  txSeparator: z.string().openapi({ example: '-' }),
  txResetSchedule: PosCounterResetScheduleEnum.openapi({ example: 'DAILY' }),
  defaultWarehouseId: z.string().nullable().optional(),
  defaultTaxPercentage: z.string().openapi({ example: '11', description: 'Decimal diserialisasi sebagai string' }),
  autoPrintReceipt: z.boolean().openapi({ example: true }),
  allowManualItemDiscount: z.boolean().openapi({ example: true }),
  updatedById: z.string().nullable().optional(),
  createdAt: z.string().openapi({ example: '2026-11-21T13:00:00Z' }),
  updatedAt: z.string().openapi({ example: '2026-11-21T13:00:00Z' }),
  defaultWarehouse: PosSettingWarehouseSummarySchema.nullable().optional(),
  updatedBy: PosSettingUpdatedBySummarySchema.nullable().optional(),
})

// --- BODY SCHEMAS ---
export const UpdatePosSettingSchema = z.object({
  txPrefix: z
    .string()
    .min(1)
    .max(10)
    .regex(/^[A-Z0-9]+$/, 'Prefix only allows uppercase letters and numbers')
    .optional()
    .openapi({ example: 'ID' }),
  txSequenceDigit: z.number().int().min(1).max(10).optional().openapi({ example: 5 }),
  txSeparator: z.string().max(3).optional().openapi({ example: '-', description: 'Boleh string kosong' }),
  txDateToken: PosDateTokenFormatEnum.optional(),
  txResetSchedule: PosCounterResetScheduleEnum.optional(),
  defaultWarehouseId: z.string().uuid().nullable().optional(),
  defaultTaxPercentage: z
    .union([z.number().min(0).max(100), z.string().regex(/^\d{1,3}(\.\d{1,2})?$/)])
    .optional()
    .openapi({ example: 11 }),
  autoPrintReceipt: z.boolean().optional().openapi({ example: true }),
  allowManualItemDiscount: z.boolean().optional().openapi({ example: true }),
})

export const ResetPosSettingSchema = z.object({}).optional()

export type UpdatePosSettingInput = z.input<typeof UpdatePosSettingSchema>
export type ResetPosSettingInput = z.input<typeof ResetPosSettingSchema>
