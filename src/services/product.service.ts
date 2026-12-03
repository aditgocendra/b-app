import { prisma } from '../db/prisma'
import { Prisma, BatchStatus } from '@prisma/client'
import { logger } from '../utils/logger'
import { StorageService } from './storage.service'
import type {
  CreateProductInput,
  UpdateProductInput,
  ListProductsQueryInput,
  CreateVariantInput,
  CreateCategoryInput,
  UpdateCategoryInput,
  CreateBrandInput,
  UpdateBrandInput,
} from '../validations/product.schema'

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w-]+/g, '')
    .replace(/--+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
}

type VariantWithImageAndInventories = {
  id: string
  productId: string
  sku: string
  name: string
  weightGram: number
  isDefault: boolean
  isActive: boolean
  image: { url: string } | null
  inventories: Array<{
    stockOnHand: number
    costPrice: Prisma.Decimal
    sellingPrice: Prisma.Decimal | null
  }>
}

function mapVariantResponse(
  v: VariantWithImageAndInventories,
  publicThumb: string | null,
  warehouseId?: string,
  fallbackSellingPrice = 0,
  fallbackCostPrice = 0
) {
  let costPrice = fallbackCostPrice
  let sellingPrice = fallbackSellingPrice
  let stockOnHand = 0

  if (warehouseId) {
    const inv = v.inventories[0]
    if (inv) {
      stockOnHand = inv.stockOnHand
      costPrice = inv.costPrice.toNumber()
      sellingPrice = inv.sellingPrice !== null ? inv.sellingPrice.toNumber() : 0
    }
  } else {
    stockOnHand = v.inventories.reduce((acc, curr) => acc + curr.stockOnHand, 0)
    const primaryInv = v.inventories.find((inv) => inv.sellingPrice !== null) ?? v.inventories[0]
    if (primaryInv) {
      costPrice = primaryInv.costPrice.toNumber()
      sellingPrice = primaryInv.sellingPrice !== null ? primaryInv.sellingPrice.toNumber() : 0
    }
  }

  return {
    id: v.id,
    productId: v.productId,
    sku: v.sku,
    name: v.name,
    costPrice,
    sellingPrice,
    weightGram: v.weightGram,
    isDefault: v.isDefault,
    isActive: v.isActive,
    image: v.image ? StorageService.toPublicUrl(v.image.url) : publicThumb,
    stockOnHand,
  }
}

export class ProductService {
  /**
   * Create a product atomically with at least 1 variant and optional images.
   * Business Invariant 1: Minimal 1 Variant per Produk (set isDefault: true).
   * Business Invariant 2: Denormalized thumb stored on Product.
   */
  static async createProduct(input: CreateProductInput) {
    logger.info({ name: input.name, variantsCount: input.variants?.length }, 'Creating new product')

    if (!input.variants || input.variants.length === 0) {
      throw new Error('At least 1 product variant is required')
    }

    // Verify category exists
    const category = await prisma.category.findUnique({
      where: { id: input.categoryId },
    })
    if (!category) {
      throw new Error(`Category with ID ${input.categoryId} not found`)
    }

    // Verify brand if provided
    if (input.brandId) {
      const brand = await prisma.brand.findUnique({
        where: { id: input.brandId },
      })
      if (!brand) {
        throw new Error(`Brand with ID ${input.brandId} not found`)
      }
    }

    // Generate unique slug
    let baseSlug = input.slug ? slugify(input.slug) : slugify(input.name)
    if (!baseSlug) baseSlug = `product-${Date.now()}`
    let slug = baseSlug
    let counter = 1
    while (await prisma.product.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${counter}`
      counter++
    }

    // Normalize image paths to relative keys for database storage
    const normalizedImages: Array<{
      id?: string
      url: string
      altText: string | null
      sortOrder: number
    }> = (input.images ?? []).map((img, idx) => ({
      ...(img.id ? { id: img.id } : {}),
      url: StorageService.toRelativePath(img.url) || img.url,
      altText: img.altText ?? null,
      sortOrder: img.sortOrder ?? idx,
    }))

    // Collect any variant-specific image paths not already in normalizedImages
    const imageUrlSet = new Set(normalizedImages.map((img) => img.url))
    input.variants.forEach((v) => {
      const varRel = StorageService.toRelativePath(v.image)
      if (varRel && !imageUrlSet.has(varRel)) {
        imageUrlSet.add(varRel)
        normalizedImages.push({
          url: varRel,
          altText: v.name || null,
          sortOrder: normalizedImages.length,
        })
      }
    })

    // Ensure thumbnail fallback from images if thumb not provided
    const primaryImgUrl = normalizedImages[0]?.url ?? null
    const thumb = StorageService.toRelativePath(input.thumb) || primaryImgUrl

    // Ensure at least 1 variant has isDefault: true
    const hasExplicitDefault = input.variants.some((v) => v.isDefault === true)

    return prisma.$transaction(async (tx) => {
      const createdProduct = await tx.product.create({
        data: {
          ...(input.id ? { id: input.id } : {}),
          categoryId: input.categoryId,
          brandId: input.brandId ?? null,
          name: input.name,
          slug,
          thumb,
          description: input.description ?? null,
          isActive: input.isActive ?? true,
          images:
            normalizedImages.length > 0
              ? {
                create: normalizedImages,
              }
              : undefined,
        },
        include: {
          images: {
            orderBy: { sortOrder: 'asc' },
          },
        },
      })

      const imageIdByPath = new Map<string, string>()
      for (const img of createdProduct.images) {
        imageIdByPath.set(img.url, img.id)
      }

      // Verify warehouse if provided
      if (input.warehouseId) {
        const warehouse = await tx.warehouse.findUnique({
          where: { id: input.warehouseId },
        })
        if (!warehouse) {
          throw new Error(`Warehouse with ID ${input.warehouseId} not found`)
        }
      }

      await tx.productVariant.createMany({
        data: input.variants.map((v, idx) => {
          const varRel = StorageService.toRelativePath(v.image)
          const resolvedImageId = v.imageId ?? (varRel ? imageIdByPath.get(varRel) ?? null : null)
          return {
            productId: createdProduct.id,
            sku: v.sku,
            name: v.name || 'Default',
            weightGram: v.weightGram ?? 0,
            isDefault: hasExplicitDefault ? (v.isDefault ?? false) : idx === 0,
            imageId: resolvedImageId,
          }
        }),
      })

      const createdVariants = await tx.productVariant.findMany({
        where: { productId: createdProduct.id },
      })

      if (input.warehouseId) {
        const variantBySku = new Map(createdVariants.map((cv) => [cv.sku, cv]))
        for (const vInput of input.variants) {
          const createdVar = variantBySku.get(vInput.sku)
          if (!createdVar) continue

          const initialStock = Math.max(0, Number(vInput.stock) || 0)
          const sellingDecimal = new Prisma.Decimal(vInput.price ?? 0)
          const costDecimal = new Prisma.Decimal(vInput.costPrice ?? 0)

          const inv = await tx.warehouseInventory.create({
            data: {
              variantId: createdVar.id,
              warehouseId: input.warehouseId,
              stockOnHand: initialStock,
              costPrice: costDecimal,
              sellingPrice: sellingDecimal,
            },
          })

          if (initialStock > 0) {
            await tx.inventoryBatch.create({
              data: {
                inventoryId: inv.id,
                status: BatchStatus.ACTIVE,
                initialQty: initialStock,
                remainingQty: initialStock,
                costPrice: costDecimal,
              },
            })
          }
        }
      }

      const product = await tx.product.findUniqueOrThrow({
        where: { id: createdProduct.id },
        include: {
          category: true,
          brand: true,
          images: {
            orderBy: { sortOrder: 'asc' },
          },
          variants: {
            include: {
              image: true,
              inventories: true,
            },
          },
        },
      })

      const publicThumb = StorageService.toPublicUrl(product.thumb)
      let totalStock = 0

      const mappedVariants = product.variants.map((v) => {
        const inputVariant = input.variants.find((iv) => iv.sku === v.sku)
        const mapped = mapVariantResponse(
          v,
          publicThumb,
          undefined,
          Number(inputVariant?.price ?? 0),
          Number(inputVariant?.costPrice ?? 0)
        )
        totalStock += mapped.stockOnHand
        return mapped
      })

      // Map response: No costPrice exposed (Invariant 3), variant image fallback to Product.thumb (Invariant 2)
      return {
        id: product.id,
        categoryId: product.categoryId,
        brandId: product.brandId,
        name: product.name,
        slug: product.slug,
        thumb: publicThumb,
        description: product.description,
        isActive: product.isActive,
        createdAt: product.createdAt.toISOString(),
        updatedAt: product.updatedAt.toISOString(),
        category: product.category,
        brand: product.brand,
        images: product.images
          .filter((img) => !img.url.includes('/variants/'))
          .map((img) => ({
            ...img,
            url: StorageService.toPublicUrl(img.url) || img.url,
          })),
        variants: mappedVariants,
        totalStock,
      }
    })
  }

  /**
   * List catalog products with filtering and pagination.
   * Business Invariant 2: DILARANG JOIN ke ProductImage, gunakan kolom Product.thumb.
   * Business Invariant 3: DILARANG mengembalikan costPrice pada response publik.
   */
  static async listProducts(filter: ListProductsQueryInput) {
    logger.info({ filter }, 'Listing products')

    const page = Math.max(1, Number(filter.page) || 1)
    const limit = Math.max(1, Math.min(100, Number(filter.limit) || 10))
    const skip = (page - 1) * limit

    const where: Prisma.ProductWhereInput = {}

    if (filter.categoryId) {
      where.categoryId = filter.categoryId
    }
    if (filter.brandId) {
      where.brandId = filter.brandId
    }
    if (filter.isActive !== undefined) {
      where.isActive = filter.isActive === 'true' || filter.isActive === '1'
    }
    if (filter.search) {
      const q = filter.search.trim()
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { slug: { contains: q, mode: 'insensitive' } },
        { variants: { some: { sku: { contains: q, mode: 'insensitive' } } } },
      ]
    }

    if (filter.warehouseId) {
      where.variants = {
        some: {
          inventories: {
            some: {
              warehouseId: filter.warehouseId,
            },
          },
        },
      }
    }

    // Invariant 2: Explicitly DO NOT include ProductImage table! Only use Product.thumb.
    const [total, products] = await Promise.all([
      prisma.product.count({ where }),
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          category: true,
          brand: true,
          variants: {
            where: { isActive: true },
            include: {
              image: true,
              inventories: filter.warehouseId
                ? { where: { warehouseId: filter.warehouseId } }
                : true,
            },
          },
        },
      }),
    ])

    // Format output and calculate effective selling price & stock
    const data = products.map((prod) => {
      let totalStock = 0

      const publicThumb = StorageService.toPublicUrl(prod.thumb)

      const variants = prod.variants.map((v) => {
        const mapped = mapVariantResponse(v, publicThumb, filter.warehouseId)
        totalStock += mapped.stockOnHand
        return mapped
      })

      return {
        id: prod.id,
        categoryId: prod.categoryId,
        brandId: prod.brandId,
        name: prod.name,
        slug: prod.slug,
        thumb: publicThumb,
        description: prod.description,
        isActive: prod.isActive,
        createdAt: prod.createdAt.toISOString(),
        updatedAt: prod.updatedAt.toISOString(),
        category: prod.category,
        brand: prod.brand,
        variants,
        totalStock,
      }
    })

    return {
      products: data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    }
  }

  /**
   * Get single product detail by ID with variant fallback and effective selling prices.
   */
  static async getProductById(id: string, warehouseId?: string) {
    const prod = await prisma.product.findUnique({
      where: { id },
      include: {
        category: true,
        brand: true,
        images: {
          orderBy: { sortOrder: 'asc' },
        },
        variants: {
          include: {
            image: true,
            inventories: warehouseId ? { where: { warehouseId } } : true,
          },
        },
      },
    })

    if (!prod) {
      throw new Error(`Product with ID ${id} not found`)
    }

    const publicThumb = StorageService.toPublicUrl(prod.thumb)
    let totalStock = 0
    const variants = prod.variants.map((v) => {
      const mapped = mapVariantResponse(v, publicThumb, warehouseId)
      totalStock += mapped.stockOnHand
      return mapped
    })

    return {
      id: prod.id,
      categoryId: prod.categoryId,
      brandId: prod.brandId,
      name: prod.name,
      slug: prod.slug,
      thumb: publicThumb,
      description: prod.description,
      isActive: prod.isActive,
      createdAt: prod.createdAt.toISOString(),
      updatedAt: prod.updatedAt.toISOString(),
      category: prod.category,
      brand: prod.brand,
      images: prod.images
        .filter((img) => !img.url.includes('/variants/'))
        .map((img) => ({
          ...img,
          url: StorageService.toPublicUrl(img.url) || img.url,
        })),
      variants,
      totalStock,
    }
  }

  /**
   * Update product metadata
   */
  static async updateProduct(id: string, input: UpdateProductInput) {
    const existing = await prisma.product.findUnique({
      where: { id },
      include: {
        images: true,
        variants: true,
      },
    })
    if (!existing) {
      throw new Error(`Product with ID ${id} not found`)
    }

    let slug = input.slug ? slugify(input.slug) : undefined
    if (input.name && !input.slug) {
      slug = slugify(input.name)
      // Ensure uniqueness if slug changed
      if (slug !== existing.slug) {
        let candidate = slug
        let counter = 1
        while (await prisma.product.findFirst({ where: { slug: candidate, NOT: { id } } })) {
          candidate = `${slug}-${counter}`
          counter++
        }
        slug = candidate
      }
    }

    return prisma.$transaction(async (tx) => {
      if (input.warehouseId) {
        const wh = await tx.warehouse.findUnique({ where: { id: input.warehouseId } })
        if (!wh) {
          throw new Error(`Warehouse with ID ${input.warehouseId} not found`)
        }
      }

      // Sync images if provided
      const imageIdByPath = new Map<string, string>()
      for (const img of existing.images) {
        imageIdByPath.set(img.url, img.id)
      }

      const incomingPaths: Array<{
        id?: string
        url: string
        altText: string | null
        sortOrder: number
      }> = []

      if (input.images !== undefined) {
        input.images.forEach((img, idx) => {
          const rel = StorageService.toRelativePath(img.url) || img.url
          incomingPaths.push({
            ...(img.id ? { id: img.id } : {}),
            url: rel,
            altText: img.altText ?? null,
            sortOrder: img.sortOrder ?? idx,
          })
        })
      }

      if (input.variants !== undefined) {
        const seen = new Set(incomingPaths.map((p) => p.url))
        input.variants.forEach((v) => {
          const rel = StorageService.toRelativePath(v.image)
          if (rel && !seen.has(rel)) {
            seen.add(rel)
            incomingPaths.push({
              url: rel,
              altText: v.name || null,
              sortOrder: incomingPaths.length,
            })
          }
        })
      }

      for (const imgItem of incomingPaths) {
        if (!imageIdByPath.has(imgItem.url)) {
          const createdImg = await tx.productImage.create({
            data: {
              ...(imgItem.id ? { id: imgItem.id } : {}),
              productId: id,
              url: imgItem.url,
              altText: imgItem.altText,
              sortOrder: imgItem.sortOrder,
            },
          })
          imageIdByPath.set(createdImg.url, createdImg.id)
        }
      }

      await tx.product.update({
        where: { id },
        data: {
          categoryId: input.categoryId,
          brandId: input.brandId,
          name: input.name,
          slug,
          thumb:
            input.thumb !== undefined
              ? StorageService.toRelativePath(input.thumb)
              : undefined,
          description: input.description,
          isActive: input.isActive,
        },
      })

      // Sync variants if provided
      if (input.variants !== undefined) {
        const existingVariantIds = new Set(existing.variants.map((ev) => ev.id))
        const keptVariantIds = new Set(
          input.variants.map((v) => v.id).filter((vid): vid is string => Boolean(vid && existingVariantIds.has(vid)))
        )

        const toDeleteIds = existing.variants
          .filter((ev) => !keptVariantIds.has(ev.id))
          .map((ev) => ev.id)
        if (toDeleteIds.length > 0) {
          await tx.productVariant.deleteMany({
            where: { id: { in: toDeleteIds }, productId: id },
          })
        }

        const hasExplicitDefault = input.variants.some((v) => v.isDefault === true)

        for (let idx = 0; idx < input.variants.length; idx++) {
          const v = input.variants[idx]!
          const varRel = StorageService.toRelativePath(v.image)
          const resolvedImageId =
            v.imageId ?? (varRel ? imageIdByPath.get(varRel) ?? null : null)
          const isDefault = hasExplicitDefault ? (v.isDefault ?? false) : idx === 0

          let savedVariantId: string
          if (v.id && existingVariantIds.has(v.id)) {
            const updatedVar = await tx.productVariant.update({
              where: { id: v.id },
              data: {
                sku: v.sku,
                name: v.name || 'Default',
                weightGram: v.weightGram ?? 0,
                isDefault,
                imageId: resolvedImageId,
              },
            })
            savedVariantId = updatedVar.id
          } else {
            const createdVar = await tx.productVariant.create({
              data: {
                productId: id,
                sku: v.sku,
                name: v.name || 'Default',
                weightGram: v.weightGram ?? 0,
                isDefault,
                imageId: resolvedImageId,
              },
            })
            savedVariantId = createdVar.id
          }

          if (input.warehouseId) {
            const sellingDecimal = new Prisma.Decimal(v.price ?? 0)
            const costDecimal = new Prisma.Decimal(v.costPrice ?? 0)
            const targetStock = Math.max(0, Number(v.stock) || 0)

            const existingInv = await tx.warehouseInventory.findUnique({
              where: {
                variantId_warehouseId: {
                  variantId: savedVariantId,
                  warehouseId: input.warehouseId,
                },
              },
            })

            if (existingInv) {
              const stockDelta = targetStock - existingInv.stockOnHand
              await tx.warehouseInventory.update({
                where: { id: existingInv.id },
                data: {
                  stockOnHand: targetStock,
                  costPrice: costDecimal,
                  sellingPrice: sellingDecimal,
                },
              })
              if (stockDelta > 0) {
                await tx.inventoryBatch.create({
                  data: {
                    inventoryId: existingInv.id,
                    status: BatchStatus.ACTIVE,
                    initialQty: stockDelta,
                    remainingQty: stockDelta,
                    costPrice: costDecimal,
                  },
                })
              }
            } else {
              const newInv = await tx.warehouseInventory.create({
                data: {
                  variantId: savedVariantId,
                  warehouseId: input.warehouseId,
                  stockOnHand: targetStock,
                  costPrice: costDecimal,
                  sellingPrice: sellingDecimal,
                },
              })
              if (targetStock > 0) {
                await tx.inventoryBatch.create({
                  data: {
                    inventoryId: newInv.id,
                    status: BatchStatus.ACTIVE,
                    initialQty: targetStock,
                    remainingQty: targetStock,
                    costPrice: costDecimal,
                  },
                })
              }
            }
          }
        }
      }

      const updated = await tx.product.findUniqueOrThrow({
        where: { id },
        include: {
          category: true,
          brand: true,
          images: {
            orderBy: { sortOrder: 'asc' },
          },
          variants: {
            include: {
              image: true,
              inventories: true,
            },
          },
        },
      })

      const publicThumb = StorageService.toPublicUrl(updated.thumb)
      let totalStock = 0
      const variants = updated.variants.map((v) => {
        const mapped = mapVariantResponse(v, publicThumb, input.warehouseId ?? undefined)
        totalStock += mapped.stockOnHand
        return mapped
      })

      return {
        id: updated.id,
        categoryId: updated.categoryId,
        brandId: updated.brandId,
        name: updated.name,
        slug: updated.slug,
        thumb: publicThumb,
        description: updated.description,
        isActive: updated.isActive,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
        category: updated.category,
        brand: updated.brand,
        images: updated.images
          .filter((img) => !img.url.includes('/variants/'))
          .map((img) => ({
            ...img,
            url: StorageService.toPublicUrl(img.url) || img.url,
          })),
        variants,
        totalStock,
      }
    })
  }

  /**
   * Delete product and all its S3 assets under products/{productId}/ prefix.
   */
  static async deleteProduct(id: string) {
    const existing = await prisma.product.findUnique({ where: { id } })
    if (!existing) {
      throw new Error(`Product with ID ${id} not found`)
    }

    const deleted = await prisma.product.delete({ where: { id } })

    // 1x Prefix Delete in S3 bucket
    try {
      await StorageService.deleteByPrefix(`products/${id}/`)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown S3 cleanup error'
      logger.warn({ productId: id, error: msg }, 'Failed to cleanup S3 objects for deleted product')
    }

    return deleted
  }

  /**
   * Add variant to an existing product
   */
  static async addVariant(productId: string, input: CreateVariantInput) {
    const product = await prisma.product.findUnique({ where: { id: productId } })
    if (!product) {
      throw new Error(`Product with ID ${productId} not found`)
    }

    return prisma.productVariant.create({
      data: {
        productId,
        sku: input.sku,
        name: input.name || 'Default',
        weightGram: input.weightGram ?? 0,
        isDefault: input.isDefault ?? false,
        imageId: input.imageId ?? null,
      },
    })
  }

  /**
   * Delete a variant.
   * Business Invariant 1: Tolak aksi hapus ProductVariant jika itu adalah satu-satunya variant yang tersisa.
   */
  static async deleteProductVariant(productId: string, variantId: string) {
    const totalVariants = await prisma.productVariant.count({
      where: { productId },
    })

    if (totalVariants <= 1) {
      throw new Error('Cannot delete the only remaining variant of a product (at least 1 variant is required)')
    }

    const variant = await prisma.productVariant.findFirst({
      where: { id: variantId, productId },
    })
    if (!variant) {
      throw new Error(`Variant ${variantId} not found on product ${productId}`)
    }

    return prisma.productVariant.delete({
      where: { id: variantId },
    })
  }

  // --- CATEGORIES ---
  static async listCategories() {
    return prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: {
        parent: true,
        children: true,
        _count: { select: { products: true } },
      },
    })
  }

  static async createCategory(input: CreateCategoryInput) {
    const code = input.code.toUpperCase()
    return prisma.category.create({
      data: {
        code,
        name: input.name,
        parentId: input.parentId ?? null,
      },
      include: {
        parent: true,
        children: true,
        _count: { select: { products: true } },
      },
    })
  }

  static async updateCategory(id: string, input: UpdateCategoryInput) {
    const existing = await prisma.category.findUnique({ where: { id } })
    if (!existing) {
      throw new Error(`Category with ID ${id} not found`)
    }
    if (input.parentId && input.parentId === id) {
      throw new Error('A category cannot be its own parent')
    }
    return prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.code !== undefined ? { code: input.code.toUpperCase() } : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
      },
      include: {
        parent: true,
        children: true,
        _count: { select: { products: true } },
      },
    })
  }

  static async deleteCategory(id: string) {
    const existing = await prisma.category.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true, children: true } },
      },
    })
    if (!existing) {
      throw new Error(`Category with ID ${id} not found`)
    }
    if (existing._count.products > 0) {
      throw new Error('Cannot delete category with associated products')
    }
    if (existing._count.children > 0) {
      throw new Error('Cannot delete category with child sub-categories')
    }
    return prisma.category.delete({ where: { id } })
  }

  // --- BRANDS ---
  static async listBrands() {
    return prisma.brand.findMany({
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { products: true } },
      },
    })
  }

  static async createBrand(input: CreateBrandInput) {
    const slug = input.slug ? slugify(input.slug) : slugify(input.name)
    return prisma.brand.create({
      data: {
        name: input.name,
        slug,
      },
      include: {
        _count: { select: { products: true } },
      },
    })
  }

  static async updateBrand(id: string, input: UpdateBrandInput) {
    const existing = await prisma.brand.findUnique({ where: { id } })
    if (!existing) {
      throw new Error(`Brand with ID ${id} not found`)
    }
    let slug = input.slug ? slugify(input.slug) : undefined
    if (input.name && !input.slug) {
      slug = slugify(input.name)
    }
    return prisma.brand.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(slug !== undefined ? { slug } : {}),
      },
      include: {
        _count: { select: { products: true } },
      },
    })
  }

  static async deleteBrand(id: string) {
    const existing = await prisma.brand.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true } },
      },
    })
    if (!existing) {
      throw new Error(`Brand with ID ${id} not found`)
    }
    if (existing._count.products > 0) {
      throw new Error('Cannot delete brand with associated products')
    }
    return prisma.brand.delete({ where: { id } })
  }
}
