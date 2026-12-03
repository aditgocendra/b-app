-- AlterTable
ALTER TABLE "product_variants" DROP COLUMN IF EXISTS "price";

-- AlterTable
ALTER TABLE "warehouse_inventories" ADD COLUMN "cost_price" DECIMAL(15,2) NOT NULL DEFAULT 0;
