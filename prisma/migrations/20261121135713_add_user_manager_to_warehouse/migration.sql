-- AlterTable
ALTER TABLE "warehouses" ADD COLUMN     "user_id" TEXT;

-- CreateIndex
CREATE INDEX "warehouses_user_id_idx" ON "warehouses"("user_id");

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
