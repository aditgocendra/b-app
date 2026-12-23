import type { AccessToken, TokenStorage } from '@congminh1254/shopee-sdk'
import { prisma } from '../../db/prisma'
import { decryptToken, encryptToken } from '../crypto'

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

export class PrismaShopeeTokenStorage implements TokenStorage {
  constructor(private readonly storeId: string) {}

  async get(): Promise<AccessToken | null> {
    const store = await prisma.marketplaceStore.findUnique({
      where: { id: this.storeId },
    })

    if (!store || !store.accessTokenEnc || !store.refreshTokenEnc) {
      return null
    }

    const accessToken = decryptToken(store.accessTokenEnc)
    const refreshToken = decryptToken(store.refreshTokenEnc)
    const now = Date.now()
    const expiresAtMs = store.tokenExpiresAt ? store.tokenExpiresAt.getTime() : undefined
    const shopId = Number(store.externalShopId)

    return {
      access_token: accessToken,
      refresh_token: refreshToken,
      expire_in:
        expiresAtMs !== undefined ? Math.max(0, Math.floor((expiresAtMs - now) / 1000)) : 0,
      ...(expiresAtMs !== undefined ? { expired_at: expiresAtMs } : {}),
      request_id: '',
      error: '',
      message: '',
      ...(Number.isSafeInteger(shopId) ? { shop_id: shopId } : {}),
    }
  }

  async store(token: AccessToken): Promise<void> {
    const now = Date.now()
    const tokenExpiresAt = new Date(now + token.expire_in * 1000)
    const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS)

    await prisma.marketplaceStore.update({
      where: { id: this.storeId },
      data: {
        accessTokenEnc: encryptToken(token.access_token),
        refreshTokenEnc: encryptToken(token.refresh_token),
        tokenExpiresAt,
        refreshExpiresAt,
      },
    })
  }

  async clear(): Promise<void> {
    await prisma.marketplaceStore.update({
      where: { id: this.storeId },
      data: {
        accessTokenEnc: null,
        refreshTokenEnc: null,
        tokenExpiresAt: null,
        refreshExpiresAt: null,
      },
    })
  }
}
