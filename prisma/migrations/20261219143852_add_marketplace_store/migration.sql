-- CreateEnum
CREATE TYPE "MarketplacePlatform" AS ENUM ('SHOPEE', 'TIKTOK_SHOP');

-- CreateEnum
CREATE TYPE "MarketplaceAuthStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'EXPIRED');

-- CreateTable
CREATE TABLE "marketplace_stores" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "warehouse_id" UUID NOT NULL,
    "platform" "MarketplacePlatform" NOT NULL,
    "external_shop_id" TEXT NOT NULL,
    "store_name" TEXT NOT NULL,
    "store_url" TEXT,
    "account_label" TEXT,
    "status" "MarketplaceAuthStatus" NOT NULL DEFAULT 'DISCONNECTED',
    "sync_stock" BOOLEAN NOT NULL DEFAULT true,
    "sync_orders" BOOLEAN NOT NULL DEFAULT true,
    "active_product_count" INTEGER NOT NULL DEFAULT 0,
    "last_synced_at" TIMESTAMPTZ,
    "access_token_enc" TEXT,
    "refresh_token_enc" TEXT,
    "token_expires_at" TIMESTAMPTZ,
    "refresh_expires_at" TIMESTAMPTZ,
    "auth_expires_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "marketplace_stores_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "marketplace_stores_platform_external_shop_id_key" ON "marketplace_stores"("platform", "external_shop_id");

-- AddForeignKey
ALTER TABLE "marketplace_stores" ADD CONSTRAINT "marketplace_stores_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketplace_stores" ADD CONSTRAINT "marketplace_stores_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
