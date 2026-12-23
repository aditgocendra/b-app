import ShopeeSDK from '@congminh1254/shopee-sdk'
import type { ShopeeConfig } from '@congminh1254/shopee-sdk'
import { getShopeeEnv } from '../../validations/integration.schema'
import { PrismaShopeeTokenStorage } from './token-storage'

export function getShopeeBaseConfig(): ShopeeConfig {
  const env = getShopeeEnv()
  return {
    partner_id: env.SHOPEE_PARTNER_ID,
    partner_key: env.SHOPEE_PARTNER_KEY,
    base_url: env.SHOPEE_API_BASE_URL,
    base_auth_url: env.SHOPEE_AUTH_BASE_URL,
  }
}

export function createPublicShopeeClient(): ShopeeSDK {
  return new ShopeeSDK(getShopeeBaseConfig())
}

export function createShopeeClient(storeId: string, shopId: number): ShopeeSDK {
  return new ShopeeSDK(
    { ...getShopeeBaseConfig(), shop_id: shopId },
    new PrismaShopeeTokenStorage(storeId),
  )
}
