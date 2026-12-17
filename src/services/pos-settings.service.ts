import { randomUUID } from 'node:crypto'
import { prisma } from '../db/prisma'
import { Prisma, PosCounterResetSchedule, PosDateTokenFormat } from '@prisma/client'
import type { UpdatePosSettingInput } from '../validations/pos-settings.schema'

/**
 * Kunci singleton tabel pos_settings (uuid7 tetap).
 * Semua operasi baca/tulis selalu memakai id ini.
 */
export const POS_SETTING_ID = '00000000-0000-7000-8000-000000000001'

/**
 * Nilai default pengaturan POS.
 * Dipakai untuk fallback GET (belum ada row) dan sebagai sumber nilai reset.
 */
export const DEFAULT_POS_SETTING = {
  txPrefix: 'ID',
  txDateToken: PosDateTokenFormat.YYMMDD,
  txSequenceDigit: 5,
  txSeparator: '-',
  txResetSchedule: PosCounterResetSchedule.DAILY,
  defaultWarehouseId: null as string | null,
  defaultTaxPercentage: new Prisma.Decimal('11.00'),
  autoPrintReceipt: true,
  allowManualItemDiscount: true,
} as const

const SETTING_INCLUDE = Prisma.validator<Prisma.PosSettingInclude>()({
  defaultWarehouse: { select: { id: true, code: true, name: true } },
  updatedBy: { select: { id: true, username: true, fullName: true } },
})

type PosSettingWithRelations = Prisma.PosSettingGetPayload<{
  include: typeof SETTING_INCLUDE
}>

/** Bentuk respons pengaturan POS (Decimal diserialisasi sebagai string). */
export interface PosSettingResponse {
  id: string
  txPrefix: string
  txDateToken: PosDateTokenFormat
  txSequenceDigit: number
  txSeparator: string
  txResetSchedule: PosCounterResetSchedule
  defaultWarehouseId: string | null
  defaultTaxPercentage: string
  autoPrintReceipt: boolean
  allowManualItemDiscount: boolean
  updatedById: string | null
  createdAt: Date
  updatedAt: Date
  defaultWarehouse: { id: string; code: string; name: string } | null
  updatedBy: { id: string; username: string; fullName: string | null } | null
}

export class PosSettingsService {
  /** Nilai default pengaturan POS tanpa menyentuh database. */
  static getDefault(): PosSettingResponse {
    const now = new Date()
    return {
      id: POS_SETTING_ID,
      txPrefix: DEFAULT_POS_SETTING.txPrefix,
      txDateToken: DEFAULT_POS_SETTING.txDateToken,
      txSequenceDigit: DEFAULT_POS_SETTING.txSequenceDigit,
      txSeparator: DEFAULT_POS_SETTING.txSeparator,
      txResetSchedule: DEFAULT_POS_SETTING.txResetSchedule,
      defaultWarehouseId: DEFAULT_POS_SETTING.defaultWarehouseId,
      defaultTaxPercentage: DEFAULT_POS_SETTING.defaultTaxPercentage.toFixed(2),
      autoPrintReceipt: DEFAULT_POS_SETTING.autoPrintReceipt,
      allowManualItemDiscount: DEFAULT_POS_SETTING.allowManualItemDiscount,
      updatedById: null,
      createdAt: now,
      updatedAt: now,
      defaultWarehouse: null,
      updatedBy: null,
    }
  }

  /** Ambil pengaturan POS; fallback ke default (tanpa menulis DB) bila row belum ada. */
  static async getSettings(): Promise<PosSettingResponse> {
    const setting = await prisma.posSetting.findUnique({
      where: { id: POS_SETTING_ID },
      include: SETTING_INCLUDE,
    })

    if (!setting) {
      return PosSettingsService.getDefault()
    }

    return PosSettingsService.toResponse(setting)
  }

  /** Update pengaturan POS (upsert singleton) dengan validasi bisnis. */
  static async updateSettings(
    input: UpdatePosSettingInput,
    userId?: string | null,
  ): Promise<PosSettingResponse> {
    if (input.defaultWarehouseId !== undefined && input.defaultWarehouseId !== null) {
      const warehouse = await prisma.warehouse.findUnique({
        where: { id: input.defaultWarehouseId },
      })
      if (!warehouse) {
        throw new Error('Warehouse not found')
      }
      if (!warehouse.isActive) {
        throw new Error('Warehouse is not active')
      }
    }

    const data: {
      txPrefix?: string
      txDateToken?: PosDateTokenFormat
      txSequenceDigit?: number
      txSeparator?: string
      txResetSchedule?: PosCounterResetSchedule
      defaultWarehouseId?: string | null
      defaultTaxPercentage?: Prisma.Decimal
      autoPrintReceipt?: boolean
      allowManualItemDiscount?: boolean
    } = {}

    if (input.txPrefix !== undefined) data.txPrefix = input.txPrefix.trim().toUpperCase()
    if (input.txDateToken !== undefined) data.txDateToken = input.txDateToken
    if (input.txSequenceDigit !== undefined) data.txSequenceDigit = input.txSequenceDigit
    if (input.txSeparator !== undefined) data.txSeparator = input.txSeparator
    if (input.txResetSchedule !== undefined) data.txResetSchedule = input.txResetSchedule
    if (input.defaultWarehouseId !== undefined) {
      data.defaultWarehouseId = input.defaultWarehouseId
    }
    if (input.defaultTaxPercentage !== undefined) {
      data.defaultTaxPercentage = new Prisma.Decimal(
        new Prisma.Decimal(input.defaultTaxPercentage).toFixed(2),
      )
    }
    if (input.autoPrintReceipt !== undefined) data.autoPrintReceipt = input.autoPrintReceipt
    if (input.allowManualItemDiscount !== undefined) {
      data.allowManualItemDiscount = input.allowManualItemDiscount
    }

    const setting = await prisma.posSetting.upsert({
      where: { id: POS_SETTING_ID },
      update: { ...data, updatedById: userId ?? null },
      create: {
        id: POS_SETTING_ID,
        ...DEFAULT_POS_SETTING,
        ...data,
        updatedById: userId ?? null,
      },
      include: SETTING_INCLUDE,
    })

    return PosSettingsService.toResponse(setting)
  }

  /**
   * Reset pengaturan ke DEFAULT_POS_SETTING.
   * Counter transaksi sengaja TIDAK direset agar nomor struk tetap monoton.
   */
  static async resetSettings(userId?: string | null): Promise<PosSettingResponse> {
    const setting = await prisma.posSetting.upsert({
      where: { id: POS_SETTING_ID },
      update: { ...DEFAULT_POS_SETTING, updatedById: userId ?? null },
      create: {
        id: POS_SETTING_ID,
        ...DEFAULT_POS_SETTING,
        updatedById: userId ?? null,
      },
      include: SETTING_INCLUDE,
    })

    return PosSettingsService.toResponse(setting)
  }

  /**
   * Generate kode transaksi POS: `${prefix}${sep}${dateToken}${sep}${sequence}`.
   * Dipanggil di dalam transaksi pembuatan penjualan POS.
   */
  static async generateTransactionCode(
    tx: Prisma.TransactionClient,
    date: Date = new Date(),
  ): Promise<string> {
    const settings = await PosSettingsService.getSettings()
    const dateToken = PosSettingsService.buildDateToken(settings.txDateToken, date)
    const periodKey = PosSettingsService.buildPeriodKey(settings.txResetSchedule, date)

    const lastNumber = await PosSettingsService.nextSequence(tx, periodKey)

    const sequence = String(lastNumber).padStart(settings.txSequenceDigit, '0')
    return [settings.txPrefix, dateToken, sequence]
      .filter((part) => part !== '')
      .join(settings.txSeparator)
  }

  // --- HELPERS ---

  private static toResponse(setting: PosSettingWithRelations): PosSettingResponse {
    return {
      ...setting,
      defaultTaxPercentage: setting.defaultTaxPercentage.toFixed(2),
    }
  }

  private static buildDateToken(format: PosDateTokenFormat, date: Date): string {
    const yy = String(date.getFullYear()).slice(-2)
    const yyyy = String(date.getFullYear())
    const mm = String(date.getMonth() + 1).padStart(2, '0')
    const dd = String(date.getDate()).padStart(2, '0')

    switch (format) {
      case PosDateTokenFormat.YYMMDD:
        return `${yy}${mm}${dd}`
      case PosDateTokenFormat.YYYYMMDD:
        return `${yyyy}${mm}${dd}`
      case PosDateTokenFormat.YYMM:
        return `${yy}${mm}`
      case PosDateTokenFormat.YYYYMM:
        return `${yyyy}${mm}`
      case PosDateTokenFormat.NONE:
      default:
        return ''
    }
  }

  private static buildPeriodKey(
    schedule: PosCounterResetSchedule,
    date: Date,
  ): string {
    const yyyy = String(date.getFullYear())
    const mm = String(date.getMonth() + 1).padStart(2, '0')
    const dd = String(date.getDate()).padStart(2, '0')

    switch (schedule) {
      case PosCounterResetSchedule.DAILY:
        return `${yyyy}${mm}${dd}`
      case PosCounterResetSchedule.MONTHLY:
        return `${yyyy}${mm}`
      case PosCounterResetSchedule.YEARLY:
        return yyyy
      case PosCounterResetSchedule.NEVER:
      default:
        return 'ALL'
    }
  }

  /**
   * Increment atomik counter per periodKey.
   * Raw INSERT ... ON CONFLICT menghindari race antara dua transaksi paralel
   * (upsert + increment bisa gagal dengan unique constraint / lost update).
   * Fallback aman bila tim tidak ingin raw SQL:
   * `tx.posSequenceCounter.upsert({ where: { periodKey }, create: { periodKey, lastNumber: 1 }, update: { lastNumber: { increment: 1 } } })`.
   */
  private static async nextSequence(
    tx: Prisma.TransactionClient,
    periodKey: string,
  ): Promise<number> {
    const id = randomUUID()

    const rows = await tx.$queryRaw<Array<{ last_number: number }>>(Prisma.sql`
      INSERT INTO pos_sequence_counters (id, period_key, last_number, created_at, updated_at)
      VALUES (CAST(${id} AS uuid), ${periodKey}, 1, NOW(), NOW())
      ON CONFLICT (period_key) DO UPDATE
      SET last_number = pos_sequence_counters.last_number + 1,
          updated_at = NOW()
      RETURNING last_number
    `)

    const lastNumber = rows[0]?.last_number
    if (lastNumber === undefined) {
      throw new Error('Failed to increment POS transaction sequence counter')
    }
    return lastNumber
  }
}
