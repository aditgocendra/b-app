-- AlterTable
ALTER TABLE "marketplace_stores" ADD COLUMN     "refresh_lock_owner" TEXT,
ADD COLUMN     "refresh_locked_until" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "marketplace_oauth_states" (
    "state" TEXT NOT NULL,
    "platform" "MarketplacePlatform" NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "user_id" TEXT,
    "requested_by" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "marketplace_oauth_states_pkey" PRIMARY KEY ("state")
);

-- CreateIndex
CREATE INDEX "marketplace_oauth_states_expires_at_idx" ON "marketplace_oauth_states"("expires_at");

-- AddForeignKey
ALTER TABLE "marketplace_oauth_states" ADD CONSTRAINT "marketplace_oauth_states_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
