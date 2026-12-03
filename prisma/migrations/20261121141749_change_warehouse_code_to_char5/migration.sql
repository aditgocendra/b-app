/*
  Warnings:

  - You are about to alter the column `code` on the `warehouses` table. The data in that column could be lost. The data in that column will be cast from `VarChar(50)` to `Char(5)`.

*/
-- AlterTable
ALTER TABLE "warehouses" ALTER COLUMN "code" SET DATA TYPE CHAR(5);
