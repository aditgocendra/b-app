import { prisma } from "../db/prisma";
import {
  Prisma,
  BatchStatus,
  OpnameStatus,
  UserStatus,
  type OpnameItemCondition,
} from "@prisma/client";
import { InventoryService } from "./inventory.service";
import { StorageService } from "./storage.service";
import type {
  CreateStockOpnameInput,
  ListStockOpnamesQueryInput,
  ListOpnameCandidatesQueryInput,
} from "../validations/inventory.schema";

export class OpnameServiceError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "OpnameServiceError";
    this.status = status;
  }
}

const opnameInclude = {
  warehouse: { select: { code: true, name: true } },
  recorder: { select: { id: true, fullName: true, username: true } },
  items: true,
} satisfies Prisma.StockOpnameInclude;

type OpnameRecord = Prisma.StockOpnameGetPayload<{
  include: typeof opnameInclude;
}>;

interface PreparedItem {
  variantId: string;
  sku: string;
  variantName: string;
  productName: string;
  thumb: string | null;
  systemQty: number;
  countedQty: number | null;
  difference: number | null;
  costPrice: Prisma.Decimal;
  condition: OpnameItemCondition;
  notes: string | null;
}

function auditDateToDate(value: string): Date {
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

function formatOpname(record: OpnameRecord) {
  const recorderName =
    record.recorder.fullName?.trim() ||
    record.recorder.username ||
    "Unknown recorder";

  return {
    id: record.id,
    code: record.code,
    warehouseId: record.warehouseId,
    warehouseName: record.warehouse.name,
    warehouseCode: record.warehouse.code,
    recorderId: record.recorderId,
    recorderName,
    method: record.method,
    status: record.status,
    auditDate: record.auditDate.toISOString().slice(0, 10),
    notes: record.notes ?? "",
    totalVariants: record.totalVariants,
    totalSystemQty: record.totalSystemQty,
    totalCountedQty: record.totalCountedQty,
    totalDifference: record.totalDifference,
    adjustmentValue: record.adjustmentValue.toNumber(),
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    completedAt: record.completedAt ? record.completedAt.toISOString() : null,
    items: record.items
      .slice()
      .sort(
        (a, b) =>
          a.productName.localeCompare(b.productName) ||
          a.sku.localeCompare(b.sku),
      )
      .map((item) => ({
        id: item.id,
        variantId: item.variantId,
        sku: item.sku,
        variantName: item.variantName,
        productName: item.productName,
        thumb: item.thumb,
        systemQty: item.systemQty,
        countedQty: item.countedQty,
        difference: item.difference,
        costPrice: item.costPrice.toNumber(),
        condition: item.condition,
        notes: item.notes ?? "",
      })),
  };
}

function toSummary(record: OpnameRecord) {
  const { items: _items, ...summary } = formatOpname(record);
  return summary;
}

function calculateTotals(items: PreparedItem[]) {
  const countedItems = items.filter((item) => item.countedQty !== null);
  const totalSystemQty = items.reduce((sum, item) => sum + item.systemQty, 0);
  const totalCountedQty = countedItems.reduce(
    (sum, item) => sum + (item.countedQty ?? 0),
    0,
  );
  const totalDifference = countedItems.reduce(
    (sum, item) => sum + (item.countedQty ?? 0) - item.systemQty,
    0,
  );
  const adjustmentValue = countedItems.reduce(
    (sum, item) =>
      sum +
      ((item.countedQty ?? 0) - item.systemQty) * item.costPrice.toNumber(),
    0,
  );

  return {
    totalVariants: items.length,
    totalSystemQty,
    totalCountedQty,
    totalDifference,
    adjustmentValue: new Prisma.Decimal(adjustmentValue.toFixed(2)),
  };
}

export class OpnameService {
  static async listRecorders() {
    const users = await prisma.user.findMany({
      where: { status: UserStatus.ACTIVE },
      orderBy: [{ fullName: "asc" }, { username: "asc" }],
      select: { id: true, fullName: true, username: true },
    });

    return users.map((user) => ({
      id: user.id,
      name: user.fullName?.trim() || user.username,
    }));
  }

  static async listOpnames(filter: ListStockOpnamesQueryInput) {
    const page = Math.max(1, Number(filter.page) || 1);
    const limit = Math.max(1, Math.min(100, Number(filter.limit) || 10));
    const skip = (page - 1) * limit;

    const where: Prisma.StockOpnameWhereInput = {};
    if (filter.status) where.status = filter.status;
    if (filter.warehouseId) where.warehouseId = filter.warehouseId;
    if (filter.search) {
      const keyword = filter.search.trim();
      where.OR = [
        { code: { contains: keyword, mode: "insensitive" } },
        { notes: { contains: keyword, mode: "insensitive" } },
        { warehouse: { name: { contains: keyword, mode: "insensitive" } } },
        { recorder: { fullName: { contains: keyword, mode: "insensitive" } } },
        { recorder: { username: { contains: keyword, mode: "insensitive" } } },
      ];
    }

    const [total, records] = await Promise.all([
      prisma.stockOpname.count({ where }),
      prisma.stockOpname.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ auditDate: "desc" }, { code: "desc" }],
        include: opnameInclude,
      }),
    ]);

    return {
      items: records.map(toSummary),
      total,
      page,
      limit,
    };
  }

  static async getOpnameById(id: string) {
    const record = await prisma.stockOpname.findUnique({
      where: { id },
      include: opnameInclude,
    });
    if (!record) throw new OpnameServiceError("Stock opname not found.", 404);
    return formatOpname(record);
  }

  static async getCandidates(
    warehouseId: string,
    query: ListOpnameCandidatesQueryInput,
  ) {
    const warehouse = await prisma.warehouse.findUnique({
      where: { id: warehouseId },
      select: { id: true },
    });
    if (!warehouse) throw new OpnameServiceError("Warehouse not found.", 404);

    const keyword = query.search?.trim();
    const productFilter: Prisma.ProductWhereInput = {};
    if (query.categoryId && query.categoryId !== "all") {
      productFilter.categoryId = query.categoryId;
    }
    if (query.brandId && query.brandId !== "all") {
      productFilter.brandId = query.brandId;
    }

    const variantFilter: Prisma.ProductVariantWhereInput = {};
    if (Object.keys(productFilter).length > 0) {
      variantFilter.product = { is: productFilter };
    }
    if (keyword) {
      variantFilter.OR = [
        { sku: { contains: keyword, mode: "insensitive" } },
        { name: { contains: keyword, mode: "insensitive" } },
        {
          product: { is: { name: { contains: keyword, mode: "insensitive" } } },
        },
      ];
    }

    const where: Prisma.WarehouseInventoryWhereInput = { warehouseId };
    if (Object.keys(variantFilter).length > 0) {
      where.variant = { is: variantFilter };
    }

    const inventories = await prisma.warehouseInventory.findMany({
      where,
      orderBy: [
        { variant: { product: { name: "asc" } } },
        { variant: { name: "asc" } },
      ],
      include: {
        variant: {
          include: { product: true, image: true },
        },
      },
    });

    return inventories.map((inventory) => ({
      variantId: inventory.variantId,
      sku: inventory.variant.sku,
      variantName: inventory.variant.name,
      productName: inventory.variant.product.name,
      thumb: StorageService.toPublicUrl(
        inventory.variant.image?.url ?? inventory.variant.product.thumb ?? null,
      ),
      systemQty: inventory.stockOnHand,
      costPrice: inventory.costPrice.toNumber(),
      categoryId: inventory.variant.product.categoryId,
      brandId: inventory.variant.product.brandId ?? "",
    }));
  }

  private static async prepareItems(
    tx: Prisma.TransactionClient,
    warehouseId: string,
    inputs: CreateStockOpnameInput["items"],
  ): Promise<PreparedItem[]> {
    if (inputs.length === 0) {
      throw new OpnameServiceError(
        "At least one variant is required for a stock opname.",
      );
    }

    const seen = new Set<string>();
    for (const input of inputs) {
      if (seen.has(input.variantId)) {
        throw new OpnameServiceError(
          `Duplicate variant in audit items: ${input.variantId}.`,
        );
      }
      seen.add(input.variantId);
    }

    const inventories = await tx.warehouseInventory.findMany({
      where: { warehouseId, variantId: { in: [...seen] } },
      include: {
        variant: { include: { product: true, image: true } },
      },
    });
    const inventoryMap = new Map(
      inventories.map((inventory) => [inventory.variantId, inventory]),
    );

    return inputs.map((input) => {
      const inventory = inventoryMap.get(input.variantId);
      if (!inventory) {
        throw new OpnameServiceError(
          `Variant ${input.variantId} is not available in this warehouse.`,
          404,
        );
      }

      const countedQty = input.countedQty ?? null;
      if (
        countedQty !== null &&
        (!Number.isInteger(countedQty) || countedQty < 0)
      ) {
        throw new OpnameServiceError(
          "Counted quantity must be a non-negative integer.",
        );
      }

      return {
        variantId: inventory.variantId,
        sku: inventory.variant.sku,
        variantName: inventory.variant.name,
        productName: inventory.variant.product.name,
        thumb: StorageService.toPublicUrl(
          inventory.variant.image?.url ??
            inventory.variant.product.thumb ??
            null,
        ),
        systemQty: inventory.stockOnHand,
        countedQty,
        difference:
          countedQty === null ? null : countedQty - inventory.stockOnHand,
        costPrice: inventory.costPrice,
        condition: (input.condition ?? "GOOD") as OpnameItemCondition,
        notes: input.notes?.trim() || null,
      };
    });
  }

  static async createOpname(input: CreateStockOpnameInput) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await prisma.$transaction(async (tx) => {
          const warehouse = await tx.warehouse.findUnique({
            where: { id: input.warehouseId },
            select: { id: true },
          });
          if (!warehouse)
            throw new OpnameServiceError("Warehouse not found.", 404);

          const recorder = await tx.user.findUnique({
            where: { id: input.recorderId },
            select: { id: true },
          });
          if (!recorder)
            throw new OpnameServiceError("Recorder not found.", 404);

          const auditDate = auditDateToDate(input.auditDate);
          if (Number.isNaN(auditDate.getTime())) {
            throw new OpnameServiceError("Audit date is invalid.");
          }

          const items = await OpnameService.prepareItems(
            tx,
            input.warehouseId,
            input.items,
          );
          const totals = calculateTotals(items);
          const code = await OpnameService.generateCode(tx, input.auditDate);

          const created = await tx.stockOpname.create({
            data: {
              code,
              warehouseId: input.warehouseId,
              recorderId: input.recorderId,
              method: input.method ?? "FULL_COUNT",
              status: OpnameStatus.DRAFT,
              auditDate,
              notes: input.notes?.trim() || null,
              ...totals,
              items: { create: items },
            },
            include: opnameInclude,
          });

          return formatOpname(created);
        });
      } catch (error: unknown) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002" &&
          attempt < 4
        ) {
          continue;
        }
        throw error;
      }
    }

    throw new OpnameServiceError(
      "Failed to generate a unique stock opname code.",
    );
  }

  static async updateOpname(id: string, input: CreateStockOpnameInput) {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.stockOpname.findUnique({ where: { id } });
      if (!existing)
        throw new OpnameServiceError("Stock opname not found.", 404);
      if (existing.status !== OpnameStatus.DRAFT) {
        throw new OpnameServiceError(
          "Only draft stock opname records can be updated.",
          409,
        );
      }

      const warehouse = await tx.warehouse.findUnique({
        where: { id: input.warehouseId },
        select: { id: true },
      });
      if (!warehouse) throw new OpnameServiceError("Warehouse not found.", 404);

      const recorder = await tx.user.findUnique({
        where: { id: input.recorderId },
        select: { id: true },
      });
      if (!recorder) throw new OpnameServiceError("Recorder not found.", 404);

      const items = await OpnameService.prepareItems(
        tx,
        input.warehouseId,
        input.items,
      );
      const totals = calculateTotals(items);
      const auditDate = auditDateToDate(input.auditDate);

      await tx.stockOpnameItem.deleteMany({ where: { opnameId: id } });

      const updated = await tx.stockOpname.update({
        where: { id },
        data: {
          warehouseId: input.warehouseId,
          recorderId: input.recorderId,
          method: input.method ?? "FULL_COUNT",
          auditDate,
          notes: input.notes?.trim() || null,
          ...totals,
          items: { create: items },
        },
        include: opnameInclude,
      });

      return formatOpname(updated);
    });
  }

  private static async generateCode(
    tx: Prisma.TransactionClient,
    auditDate: string,
  ) {
    const month = auditDate.slice(0, 7).replace("-", "");
    const prefix = `OP-${month}-`;
    const last = await tx.stockOpname.findFirst({
      where: { code: { startsWith: prefix } },
      orderBy: { code: "desc" },
      select: { code: true },
    });
    const lastSequence = last
      ? Number.parseInt(last.code.slice(prefix.length), 10)
      : 0;
    const nextSequence = Number.isFinite(lastSequence) ? lastSequence + 1 : 1;
    return `${prefix}${String(nextSequence).padStart(4, "0")}`;
  }

  static async completeOpname(id: string) {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        "SELECT id FROM stock_opnames WHERE id = $1::uuid FOR UPDATE",
        id,
      );

      const opname = await tx.stockOpname.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!opname) throw new OpnameServiceError("Stock opname not found.", 404);
      if (opname.status !== OpnameStatus.DRAFT) {
        throw new OpnameServiceError(
          "Only draft stock opname records can be completed.",
          409,
        );
      }
      if (opname.items.length === 0) {
        throw new OpnameServiceError(
          "At least one counted variant is required before completion.",
        );
      }
      if (opname.items.some((item) => item.countedQty === null)) {
        throw new OpnameServiceError(
          "All variants must be counted before completion.",
        );
      }

      for (const item of opname.items) {
        const countedQty = item.countedQty ?? 0;
        const inventory = await tx.warehouseInventory.findUnique({
          where: {
            variantId_warehouseId: {
              variantId: item.variantId,
              warehouseId: opname.warehouseId,
            },
          },
        });

        if (inventory) {
          await tx.$executeRawUnsafe(
            "SELECT id FROM warehouse_inventories WHERE id = $1::uuid FOR UPDATE",
            inventory.id,
          );
        }

        const currentStock = inventory?.stockOnHand ?? 0;
        const delta = countedQty - currentStock;

        if (delta > 0) {
          let inventoryId = inventory?.id;
          if (!inventoryId) {
            const createdInventory = await tx.warehouseInventory.create({
              data: {
                variantId: item.variantId,
                warehouseId: opname.warehouseId,
                stockOnHand: delta,
                stockReserved: 0,
                costPrice: item.costPrice,
              },
            });
            inventoryId = createdInventory.id;
          } else {
            await tx.warehouseInventory.update({
              where: { id: inventoryId },
              data: { stockOnHand: { increment: delta } },
            });
          }

          await tx.inventoryBatch.create({
            data: {
              inventoryId,
              status: BatchStatus.ACTIVE,
              initialQty: delta,
              remainingQty: delta,
              costPrice: item.costPrice,
              receivedAt: new Date(),
            },
          });
        } else if (delta < 0) {
          await InventoryService.deductStockFIFO(tx, {
            warehouseId: opname.warehouseId,
            variantId: item.variantId,
            qty: -delta,
          });
        }
      }

      const completed = await tx.stockOpname.update({
        where: { id },
        data: { status: OpnameStatus.COMPLETED, completedAt: new Date() },
        include: opnameInclude,
      });

      return formatOpname(completed);
    });
  }

  static async cancelOpname(id: string, notes?: string | null) {
    const current = await prisma.stockOpname.findUnique({ where: { id } });
    if (!current) throw new OpnameServiceError("Stock opname not found.", 404);
    if (current.status !== OpnameStatus.DRAFT) {
      throw new OpnameServiceError(
        "Only draft stock opname records can be cancelled.",
        409,
      );
    }

    const suffix = notes?.trim();
    const mergedNotes = suffix
      ? `${current.notes ? `${current.notes}\n` : ""}${suffix}`
      : current.notes;

    const cancelled = await prisma.stockOpname.update({
      where: { id },
      data: { status: OpnameStatus.CANCELLED, notes: mergedNotes },
      include: opnameInclude,
    });
    return formatOpname(cancelled);
  }

  static async deleteOpname(id: string) {
    const current = await prisma.stockOpname.findUnique({ where: { id } });
    if (!current) throw new OpnameServiceError("Stock opname not found.", 404);
    if (current.status !== OpnameStatus.DRAFT) {
      throw new OpnameServiceError(
        "Only draft stock opname records can be deleted.",
        409,
      );
    }

    await prisma.stockOpname.delete({ where: { id } });
  }

  static async deleteOpnames(ids: string[]) {
    if (ids.length === 0) {
      throw new OpnameServiceError("No stock opname records selected.");
    }

    const result = await prisma.stockOpname.deleteMany({
      where: { id: { in: ids }, status: OpnameStatus.DRAFT },
    });

    if (result.count === 0) {
      throw new OpnameServiceError(
        "Only draft stock opname records can be deleted.",
        409,
      );
    }

    return result.count;
  }
}
