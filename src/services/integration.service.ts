import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma";
import { logger } from "../utils/logger";
import {
  MarketplacePlatformSchema,
  getShopeeEnv,
  type StoreItem,
  type IntegrationOverviewResponse,
  type UpdateStoreSettingsBody,
} from "../validations/integration.schema";
import { encryptToken } from "../utils/crypto";
import {
  createPublicShopeeClient,
  createShopeeClient,
} from "../utils/shopee/adapter";

export interface AuthUser {
  id: string;
  isSuperAdmin: boolean;
}

export class IntegrationError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = "IntegrationError";
  }
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const REFRESH_LOCK_WAIT_MS = 1500;
const MAX_ERROR_LENGTH = 500;

const STORE_ITEM_SELECT = Prisma.validator<Prisma.MarketplaceStoreSelect>()({
  id: true,
  warehouseId: true,
  userId: true,
  platform: true,
  externalShopId: true,
  storeName: true,
  storeUrl: true,
  accountLabel: true,
  status: true,
  syncStock: true,
  syncOrders: true,
  activeProductCount: true,
  lastSyncedAt: true,
  authExpiresAt: true,
  lastError: true,
  warehouse: { select: { name: true } },
  user: { select: { fullName: true, username: true } },
});

type StoreWithItemRelations = Prisma.MarketplaceStoreGetPayload<{
  select: typeof STORE_ITEM_SELECT;
}>;

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function toSafeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.slice(0, MAX_ERROR_LENGTH);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toStoreItem(store: StoreWithItemRelations): StoreItem {
  return {
    id: store.id,
    warehouseId: store.warehouseId,
    warehouseName: store.warehouse.name,
    userId: store.userId,
    adminName: store.user?.fullName ?? store.user?.username ?? null,
    platform: store.platform,
    externalShopId: store.externalShopId,
    storeName: store.storeName,
    storeUrl: store.storeUrl,
    accountLabel: store.accountLabel,
    status: store.status,
    syncStock: store.syncStock,
    syncOrders: store.syncOrders,
    activeProductCount: store.activeProductCount,
    lastSyncedAt: toIso(store.lastSyncedAt),
    authExpiresAt: toIso(store.authExpiresAt),
    lastError: store.lastError,
  };
}

export class IntegrationService {
  /** Daftar toko + ringkasan per platform sesuai hak akses user. */
  static async getOverview(
    authUser: AuthUser,
  ): Promise<IntegrationOverviewResponse> {
    const stores = await prisma.marketplaceStore.findMany({
      where: authUser.isSuperAdmin ? {} : { userId: authUser.id },
      select: STORE_ITEM_SELECT,
      orderBy: { createdAt: "desc" },
    });

    const items = stores.map(toStoreItem);

    const summary = MarketplacePlatformSchema.options.map((platform) => ({
      platform,
      activeCount: items.filter(
        (store) => store.platform === platform && store.status === "CONNECTED",
      ).length,
    }));

    return {
      summary,
      totalStores: items.length,
      apiVersion: "v2.4",
      stores: items,
    };
  }

  /** Bangun URL OAuth Shopee dan simpan state sekali pakai di PostgreSQL. */
  static async getShopeeAuthUrl(
    authUser: AuthUser,
    warehouseId: string,
    assignedUserId?: string | null,
  ): Promise<{ authUrl: string }> {
    const warehouse = await prisma.warehouse.findUnique({
      where: { id: warehouseId },
    });
    if (!warehouse) {
      throw new IntegrationError(404, "Warehouse not found");
    }

    let resolvedUserId: string | null;

    if (!authUser.isSuperAdmin) {
      if (warehouse.userId !== authUser.id) {
        throw new IntegrationError(
          403,
          "You do not have access to this warehouse",
        );
      }
      resolvedUserId = authUser.id;
    } else {
      resolvedUserId = assignedUserId ?? null;
      if (resolvedUserId !== null) {
        await IntegrationService.assertValidStoreAdmin(
          warehouseId,
          resolvedUserId,
        );
      }
    }

    await prisma.marketplaceOAuthState.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });

    const state = randomUUID();
    await prisma.marketplaceOAuthState.create({
      data: {
        state,
        platform: "SHOPEE",
        warehouseId,
        userId: resolvedUserId,
        requestedBy: authUser.id,
        expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
      },
    });

    const redirectUrl = new URL(getShopeeEnv().SHOPEE_REDIRECT_URL);
    redirectUrl.searchParams.set("state", state);

    const authUrl = createPublicShopeeClient().getAuthorizationUrl(
      redirectUrl.toString(),
    );
    return { authUrl };
  }

  /** Konsumsi state atomik, tukar code -> token, lalu simpan toko Shopee. */
  static async handleShopeeCallback(input: {
    code: string;
    shop_id: string;
    state?: string;
  }): Promise<StoreItem> {
    const { code, shop_id, state } = input;

    if (!state) {
      throw new IntegrationError(400, "Missing OAuth state");
    }

    // Baca & konsumsi state lewat Prisma (bukan now() SQL) agar perbandingan
    // expiresAt memakai nilai UTC yang sama dengan yang disimpan Prisma.
    const oauthState = await prisma.marketplaceOAuthState.findFirst({
      where: { state },
      select: {
        warehouseId: true,
        userId: true,
        expiresAt: true,
      },
    });
    if (!oauthState || oauthState.expiresAt.getTime() <= Date.now()) {
      throw new IntegrationError(400, "Invalid or expired OAuth state");
    }

    const consumed = await prisma.marketplaceOAuthState.deleteMany({
      where: {
        state,
        expiresAt: { gt: new Date() },
      },
    });
    if (consumed.count === 0) {
      throw new IntegrationError(400, "Invalid or expired OAuth state");
    }

    const shopId = Number(shop_id);
    if (!Number.isSafeInteger(shopId) || shopId <= 0) {
      throw new IntegrationError(400, "Invalid shop_id");
    }
    const shopIdStr = String(shop_id);

    const existing = await prisma.marketplaceStore.findUnique({
      where: {
        platform_externalShopId: {
          platform: "SHOPEE",
          externalShopId: shopIdStr,
        },
      },
    });

    if (existing) {
      if (existing.warehouseId !== oauthState.warehouseId) {
        throw new IntegrationError(
          409,
          "Shop is already connected to another warehouse",
        );
      }
      if (
        oauthState.userId !== null &&
        existing.userId !== oauthState.userId
      ) {
        throw new IntegrationError(
          409,
          "Shop is already connected to another user",
        );
      }
    }

    const publicClient = createPublicShopeeClient();
    const token = await publicClient.authenticateWithCode(code, shopId);
    if (!token) {
      throw new IntegrationError(502, "Failed to obtain Shopee access token");
    }

    const now = Date.now();
    const tokenExpiresAt = new Date(now + token.expire_in * 1000);
    const refreshExpiresAt = new Date(now + REFRESH_TOKEN_TTL_MS);
    const accessTokenEnc = encryptToken(token.access_token);
    const refreshTokenEnc = encryptToken(token.refresh_token);

    const store = await prisma.marketplaceStore.upsert({
      where: {
        platform_externalShopId: {
          platform: "SHOPEE",
          externalShopId: shopIdStr,
        },
      },
      create: {
        platform: "SHOPEE",
        externalShopId: shopIdStr,
        warehouseId: oauthState.warehouseId,
        userId: oauthState.userId,
        storeName: `Shopee ${shopIdStr}`,
        storeUrl: `https://shopee.co.id/shop/${shop_id}`,
        status: "CONNECTED",
        syncStock: true,
        syncOrders: true,
        accessTokenEnc,
        refreshTokenEnc,
        tokenExpiresAt,
        refreshExpiresAt,
        lastError: null,
        refreshLockedUntil: null,
        refreshLockOwner: null,
      },
      update: {
        warehouseId: oauthState.warehouseId,
        userId: oauthState.userId,
        storeUrl: `https://shopee.co.id/shop/${shop_id}`,
        status: "CONNECTED",
        syncStock: true,
        syncOrders: true,
        accessTokenEnc,
        refreshTokenEnc,
        tokenExpiresAt,
        refreshExpiresAt,
        lastError: null,
        refreshLockedUntil: null,
        refreshLockOwner: null,
      },
      select: { id: true },
    });

    try {
      await IntegrationService.syncShopeeStoreById(store.id);
    } catch (error) {
      const message = toSafeErrorMessage(error);
      logger.warn(
        { storeId: store.id, error: message },
        "Initial Shopee store sync failed",
      );
      await prisma.marketplaceStore.update({
        where: { id: store.id },
        data: { lastError: message },
      });
    }

    const saved = await prisma.marketplaceStore.findUniqueOrThrow({
      where: { id: store.id },
      select: STORE_ITEM_SELECT,
    });

    return toStoreItem(saved);
  }

  /** Refresh token Shopee dengan lease atomik di PostgreSQL (tanpa transaksi saat HTTP call). */
  static async refreshStoreTokenWithLock(
    storeId: string,
    shopId: number,
  ): Promise<void> {
    const owner = randomUUID();

    const acquired = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      UPDATE marketplace_stores
      SET refresh_locked_until = now() + interval '30 seconds',
          refresh_lock_owner = ${owner}
      WHERE id = ${storeId}
        AND (refresh_locked_until IS NULL OR refresh_locked_until < now())
      RETURNING id
    `);

    if (acquired.length === 0) {
      await sleep(REFRESH_LOCK_WAIT_MS);

      const current = await prisma.marketplaceStore.findUnique({
        where: { id: storeId },
        select: { tokenExpiresAt: true },
      });
      if (!current) {
        throw new IntegrationError(404, "Store not found");
      }
      if (
        current.tokenExpiresAt &&
        current.tokenExpiresAt.getTime() > Date.now()
      ) {
        return;
      }
      throw new IntegrationError(
        503,
        "Shopee token refresh is locked by another process",
      );
    }

    try {
      const sdk = createShopeeClient(storeId, shopId);
      const refreshed = await sdk.refreshToken(shopId);
      if (!refreshed) {
        throw new Error("Shopee token refresh returned an empty result");
      }
    } catch (error) {
      const message = toSafeErrorMessage(error);
      await prisma.marketplaceStore.update({
        where: { id: storeId },
        data: { status: "EXPIRED", lastError: message },
      });
      throw new IntegrationError(
        502,
        `Failed to refresh Shopee token: ${message}`,
      );
    } finally {
      await prisma.marketplaceStore.updateMany({
        where: { id: storeId, refreshLockOwner: owner },
        data: { refreshLockedUntil: null, refreshLockOwner: null },
      });
    }
  }

  /** Sinkronisasi internal toko Shopee (tanpa filter authUser). */
  static async syncShopeeStoreById(storeId: string): Promise<void> {
    const store = await prisma.marketplaceStore.findUnique({
      where: { id: storeId },
      select: {
        id: true,
        platform: true,
        externalShopId: true,
        storeName: true,
        tokenExpiresAt: true,
      },
    });

    if (!store) {
      throw new IntegrationError(404, "Store not found");
    }
    if (store.platform !== "SHOPEE") {
      throw new IntegrationError(400, "Store is not a Shopee store");
    }

    const shopId = Number(store.externalShopId);
    if (!Number.isSafeInteger(shopId) || shopId <= 0) {
      throw new IntegrationError(400, "Invalid external shop id");
    }

    const refreshThreshold = Date.now() + TOKEN_REFRESH_WINDOW_MS;
    if (
      !store.tokenExpiresAt ||
      store.tokenExpiresAt.getTime() <= refreshThreshold
    ) {
      await IntegrationService.refreshStoreTokenWithLock(storeId, shopId);
    }

    const sdk = createShopeeClient(storeId, shopId);
    const shopInfo = await sdk.shop.getShopInfo();
    const itemList = await sdk.product.getItemList({
      offset: 0,
      page_size: 1,
      item_status: "NORMAL",
    });

    const shopName = shopInfo.shop_name ?? store.storeName;
    const activeProductCount = itemList.total_count ?? 0;

    await prisma.marketplaceStore.update({
      where: { id: storeId },
      data: {
        storeName: shopName,
        activeProductCount,
        lastSyncedAt: new Date(),
        status: "CONNECTED",
        lastError: null,
      },
    });
  }

  /** Resync manual toko Shopee milik user. */
  static async resyncStore(
    authUser: AuthUser,
    storeId: string,
  ): Promise<StoreItem> {
    const store = await IntegrationService.getAccessibleStore(
      authUser,
      storeId,
    );

    if (store.platform !== "SHOPEE") {
      throw new IntegrationError(400, "Only Shopee stores can be resynced");
    }

    await IntegrationService.syncShopeeStoreById(storeId);

    const updated = await IntegrationService.getAccessibleStore(
      authUser,
      storeId,
    );
    return toStoreItem(updated);
  }

  /** Ubah pengaturan toko; perubahan userId hanya untuk super admin. */
  static async updateStoreSettings(
    authUser: AuthUser,
    storeId: string,
    body: UpdateStoreSettingsBody,
  ): Promise<StoreItem> {
    const store = await IntegrationService.getAccessibleStore(
      authUser,
      storeId,
    );

    const data: Prisma.MarketplaceStoreUpdateInput = {};

    if (body.userId !== undefined) {
      if (!authUser.isSuperAdmin) {
        throw new IntegrationError(
          403,
          "Only super admin can change store ownership",
        );
      }
      await IntegrationService.assertValidStoreAdmin(
        store.warehouseId,
        body.userId,
      );
      data.user =
        body.userId === null
          ? { disconnect: true }
          : { connect: { id: body.userId } };
    }

    if (body.syncStock !== undefined) data.syncStock = body.syncStock;
    if (body.syncOrders !== undefined) data.syncOrders = body.syncOrders;
    if (body.accountLabel !== undefined) data.accountLabel = body.accountLabel;

    const updated = await prisma.marketplaceStore.update({
      where: { id: storeId },
      data,
      select: STORE_ITEM_SELECT,
    });

    return toStoreItem(updated);
  }

  /** Putuskan integrasi toko dan bersihkan token tersimpan. */
  static async disconnectStore(
    authUser: AuthUser,
    storeId: string,
  ): Promise<StoreItem> {
    await IntegrationService.getAccessibleStore(authUser, storeId);

    const updated = await prisma.marketplaceStore.update({
      where: { id: storeId },
      data: {
        status: "DISCONNECTED",
        accessTokenEnc: null,
        refreshTokenEnc: null,
        tokenExpiresAt: null,
        refreshExpiresAt: null,
        refreshLockedUntil: null,
        refreshLockOwner: null,
        syncStock: false,
        syncOrders: false,
        lastError: null,
      },
      select: STORE_ITEM_SELECT,
    });

    return toStoreItem(updated);
  }

  /** Validasi bahwa user target (jika diisi) adalah pengelola gudang tersebut. */
  static async assertValidStoreAdmin(
    warehouseId: string,
    targetUserId: string | null | undefined,
  ): Promise<void> {
    if (targetUserId === null || targetUserId === undefined) {
      return;
    }

    const warehouse = await prisma.warehouse.findFirst({
      where: { id: warehouseId, userId: targetUserId },
      select: { id: true },
    });

    if (!warehouse) {
      throw new IntegrationError(
        403,
        "Assigned user is not an admin of this warehouse",
      );
    }
  }

  /** Ambil toko sesuai kepemilikan; super admin boleh semua toko. */
  private static async getAccessibleStore(
    authUser: AuthUser,
    storeId: string,
  ): Promise<StoreWithItemRelations> {
    const store = await prisma.marketplaceStore.findFirst({
      where: {
        id: storeId,
        ...(authUser.isSuperAdmin ? {} : { userId: authUser.id }),
      },
      select: STORE_ITEM_SELECT,
    });

    if (!store) {
      throw new IntegrationError(404, "Store not found");
    }

    return store;
  }
}
