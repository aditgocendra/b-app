import 'dotenv/config'
import { z } from '@hono/zod-openapi'

// --- Env ---

const shopeeEnvironmentSchema = z.enum(['sandbox', 'production']).default('sandbox')

export const shopeeEnvSchema = z.object({
  SHOPEE_PARTNER_ID: z.coerce.number().int().positive(),
  SHOPEE_PARTNER_KEY: z.string().min(1),
  SHOPEE_ENV: shopeeEnvironmentSchema,
  SHOPEE_REDIRECT_URL: z.url(),
  SHOPEE_API_BASE_URL: z.url().optional(),
  SHOPEE_AUTH_BASE_URL: z.url().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/),
  FRONTEND_INTEGRATION_URL: z
    .url()
    .default('http://localhost:5173/ecommerce/integration'),
})

export type ShopeeEnv = z.infer<typeof shopeeEnvSchema>

const SHOPEE_BASE_URLS = {
  sandbox: {
    api: 'https://openplatform.sandbox.test-stable.shopee.sg/api/v2',
    auth: 'https://open.sandbox.test-stable.shopee.com/auth',
  },
  production: {
    api: 'https://partner.shopeemobile.com/api/v2',
    auth: 'https://open.shopee.com/auth',
  },
} as const

type ResolvedShopeeEnv = ShopeeEnv & {
  SHOPEE_API_BASE_URL: string
  SHOPEE_AUTH_BASE_URL: string
}

let cachedShopeeEnv: ResolvedShopeeEnv | null = null

export function getShopeeEnv(): ResolvedShopeeEnv {
  if (cachedShopeeEnv) {
    return cachedShopeeEnv
  }

  const parsed = shopeeEnvSchema.safeParse(process.env)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid environment variables: ${details}`)
  }

  const raw = parsed.data
  const defaults = SHOPEE_BASE_URLS[raw.SHOPEE_ENV]

  cachedShopeeEnv = {
    ...raw,
    SHOPEE_API_BASE_URL: raw.SHOPEE_API_BASE_URL ?? defaults.api,
    SHOPEE_AUTH_BASE_URL: raw.SHOPEE_AUTH_BASE_URL ?? defaults.auth,
  }

  return cachedShopeeEnv
}

export function getTokenEncryptionKey(): string {
  const parsed = shopeeEnvSchema.shape.TOKEN_ENCRYPTION_KEY.safeParse(
    process.env.TOKEN_ENCRYPTION_KEY,
  )
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ')
    throw new Error(`Invalid environment variables: TOKEN_ENCRYPTION_KEY: ${details}`)
  }
  return parsed.data
}

// --- Auth URL ---
export const ShopeeAuthUrlQuerySchema = z.object({
  warehouseId: z.uuid(),
  userId: z.string().min(1).nullable().optional(),
})

export const ShopeeAuthUrlResponseSchema = z.object({
  authUrl: z.url(),
})

export type ShopeeAuthUrlQuery = z.infer<typeof ShopeeAuthUrlQuerySchema>
export type ShopeeAuthUrlResponse = z.infer<typeof ShopeeAuthUrlResponseSchema>

// --- Callback ---
export const ShopeeCallbackQuerySchema = z.object({
  code: z.string().min(1),
  shop_id: z.string().regex(/^\d+$/),
  state: z.string().min(1).optional(),
})

export type ShopeeCallbackQuery = z.infer<typeof ShopeeCallbackQuerySchema>

// --- Webhook ---
export const ShopeeWebhookPayloadSchema = z.looseObject({
  code: z.number().int(),
  shop_id: z.union([z.number().int(), z.string()]).optional(),
  timestamp: z.number().int().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
})

export type ShopeeWebhookPayload = z.infer<typeof ShopeeWebhookPayloadSchema>

// --- Store sync ---
export const MarketplacePlatformSchema = z.enum([
  'SHOPEE',
  'TOKOPEDIA',
  'TIKTOK_SHOP',
  'LAZADA',
  'BLIBLI',
])

export const MarketplaceAuthStatusSchema = z.enum(['CONNECTED', 'DISCONNECTED', 'EXPIRED'])

export const StoreIdParamSchema = z.object({
  id: z.uuid(),
})

export const SummaryItemSchema = z.object({
  platform: MarketplacePlatformSchema,
  activeCount: z.number().int().nonnegative(),
})

export const StoreItemSchema = z.object({
  id: z.uuid(),
  warehouseId: z.uuid(),
  warehouseName: z.string(),
  userId: z.string().nullable(),
  adminName: z.string().nullable(),
  platform: MarketplacePlatformSchema,
  externalShopId: z.string(),
  storeName: z.string(),
  storeUrl: z.url().nullable(),
  accountLabel: z.string().nullable(),
  status: MarketplaceAuthStatusSchema,
  syncStock: z.boolean(),
  syncOrders: z.boolean(),
  activeProductCount: z.number().int().nonnegative(),
  lastSyncedAt: z.iso.datetime().nullable(),
  authExpiresAt: z.iso.datetime().nullable(),
  lastError: z.string().nullable(),
})

export const IntegrationOverviewResponseSchema = z.object({
  summary: z.array(SummaryItemSchema),
  totalStores: z.number().int().nonnegative(),
  apiVersion: z.string(),
  stores: z.array(StoreItemSchema),
})

export const UpdateStoreSettingsBodySchema = z.object({
  syncStock: z.boolean().optional(),
  syncOrders: z.boolean().optional(),
  accountLabel: z.string().max(100).nullable().optional(),
  userId: z.string().min(1).nullable().optional(),
})

export type MarketplacePlatform = z.infer<typeof MarketplacePlatformSchema>
export type MarketplaceAuthStatus = z.infer<typeof MarketplaceAuthStatusSchema>
export type StoreIdParam = z.infer<typeof StoreIdParamSchema>
export type SummaryItem = z.infer<typeof SummaryItemSchema>
export type StoreItem = z.infer<typeof StoreItemSchema>
export type IntegrationOverviewResponse = z.infer<typeof IntegrationOverviewResponseSchema>
export type UpdateStoreSettingsBody = z.infer<typeof UpdateStoreSettingsBodySchema>
