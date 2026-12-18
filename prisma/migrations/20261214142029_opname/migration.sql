-- CreateEnum
CREATE TYPE "OpnameStatus" AS ENUM ('DRAFT', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpnameMethod" AS ENUM ('FULL_COUNT', 'CYCLE_COUNT', 'SPOT_CHECK');

-- CreateEnum
CREATE TYPE "OpnameItemCondition" AS ENUM ('GOOD', 'DAMAGED', 'MISSING');

-- AlterTable
ALTER TABLE "brands" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "categories" ALTER COLUMN "updated_at" DROP DEFAULT;

-- CreateTable
CREATE TABLE "stock_opnames" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "recorder_id" TEXT NOT NULL,
    "method" "OpnameMethod" NOT NULL DEFAULT 'FULL_COUNT',
    "status" "OpnameStatus" NOT NULL DEFAULT 'DRAFT',
    "audit_date" DATE NOT NULL,
    "notes" TEXT,
    "total_variants" INTEGER NOT NULL DEFAULT 0,
    "total_system_qty" INTEGER NOT NULL DEFAULT 0,
    "total_counted_qty" INTEGER NOT NULL DEFAULT 0,
    "total_difference" INTEGER NOT NULL DEFAULT 0,
    "adjustment_value" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "stock_opnames_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_opname_items" (
    "id" UUID NOT NULL,
    "opname_id" UUID NOT NULL,
    "variant_id" UUID NOT NULL,
    "sku" VARCHAR(100) NOT NULL,
    "variant_name" VARCHAR(255) NOT NULL,
    "product_name" VARCHAR(255) NOT NULL,
    "thumb" TEXT,
    "system_qty" INTEGER NOT NULL,
    "counted_qty" INTEGER,
    "difference" INTEGER,
    "cost_price" DECIMAL(15,2) NOT NULL,
    "condition" "OpnameItemCondition" NOT NULL DEFAULT 'GOOD',
    "notes" TEXT,

    CONSTRAINT "stock_opname_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_opnames_code_key" ON "stock_opnames"("code");

-- CreateIndex
CREATE INDEX "stock_opnames_warehouse_id_status_idx" ON "stock_opnames"("warehouse_id", "status");

-- CreateIndex
CREATE INDEX "stock_opnames_audit_date_idx" ON "stock_opnames"("audit_date");

-- CreateIndex
CREATE INDEX "stock_opnames_recorder_id_idx" ON "stock_opnames"("recorder_id");

-- CreateIndex
CREATE INDEX "stock_opname_items_variant_id_idx" ON "stock_opname_items"("variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_opname_items_opname_id_variant_id_key" ON "stock_opname_items"("opname_id", "variant_id");

-- AddForeignKey
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_opnames" ADD CONSTRAINT "stock_opnames_recorder_id_fkey" FOREIGN KEY ("recorder_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_opname_items" ADD CONSTRAINT "stock_opname_items_opname_id_fkey" FOREIGN KEY ("opname_id") REFERENCES "stock_opnames"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_opname_items" ADD CONSTRAINT "stock_opname_items_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
