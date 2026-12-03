-- DropIndex
DROP INDEX IF EXISTS "categories_slug_key";

-- AlterTable
ALTER TABLE "categories" DROP COLUMN IF EXISTS "slug",
ADD COLUMN "code" CHAR(3),
ALTER COLUMN "name" SET DATA TYPE VARCHAR(32);

-- Backfill existing categories with 3-char code
UPDATE "categories" SET "code" = 'GEN' WHERE "code" IS NULL;

-- Enforce NOT NULL on code
ALTER TABLE "categories" ALTER COLUMN "code" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "categories_code_key" ON "categories"("code");
