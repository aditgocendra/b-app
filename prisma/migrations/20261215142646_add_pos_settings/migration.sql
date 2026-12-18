-- CreateEnum
CREATE TYPE "PosDateTokenFormat" AS ENUM ('NONE', 'YYMMDD', 'YYYYMMDD', 'YYMM', 'YYYYMM');

-- CreateEnum
CREATE TYPE "PosCounterResetSchedule" AS ENUM ('DAILY', 'MONTHLY', 'YEARLY', 'NEVER');

-- CreateTable
CREATE TABLE "pos_settings" (
    "id" TEXT NOT NULL,
    "tx_prefix" VARCHAR(10) NOT NULL DEFAULT 'ID',
    "tx_date_token" "PosDateTokenFormat" NOT NULL,
    "tx_sequence_digit" INTEGER NOT NULL DEFAULT 5,
    "tx_separator" VARCHAR(3) NOT NULL DEFAULT '-',
    "tx_reset_schedule" "PosCounterResetSchedule" NOT NULL,
    "default_warehouse_id" UUID,
    "default_tax_percentage" DECIMAL(5,2) NOT NULL DEFAULT 11,
    "auto_print_receipt" BOOLEAN NOT NULL DEFAULT true,
    "allow_manual_item_discount" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "pos_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_sequence_counters" (
    "id" TEXT NOT NULL,
    "period_key" VARCHAR(20) NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "pos_sequence_counters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_settings_default_warehouse_id_idx" ON "pos_settings"("default_warehouse_id");

-- CreateIndex
CREATE INDEX "pos_settings_updated_by_id_idx" ON "pos_settings"("updated_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_sequence_counters_period_key_key" ON "pos_sequence_counters"("period_key");

-- AddForeignKey
ALTER TABLE "pos_settings" ADD CONSTRAINT "pos_settings_default_warehouse_id_fkey" FOREIGN KEY ("default_warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_settings" ADD CONSTRAINT "pos_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
