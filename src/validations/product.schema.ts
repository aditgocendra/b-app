import { z } from '@hono/zod-openapi'

// --- CATEGORY SCHEMAS ---
export const CategorySchema = z.object({
  id: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174000' }),
  parentId: z.string().uuid().nullable().optional().openapi({ example: null }),
  code: z.string().length(3).openapi({ example: 'ELC' }),
  name: z.string().min(2).max(32).openapi({ example: 'Gadgets & Electronics' }),
  createdAt: z.string().datetime().or(z.date()).optional(),
  updatedAt: z.string().datetime().or(z.date()).optional(),
})

export const CreateCategorySchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().length(3).openapi({ example: 'ELC' }),
  name: z.string().min(2).max(32).openapi({ example: 'Gadgets & Electronics' }),
})

export const UpdateCategorySchema = z.object({
  parentId: z.string().uuid().nullable().optional(),
  code: z.string().length(3).optional().openapi({ example: 'ELC' }),
  name: z.string().min(2).max(32).optional().openapi({ example: 'Gadgets & Electronics' }),
})

// --- BRAND SCHEMAS ---
export const BrandSchema = z.object({
  id: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174001' }),
  name: z.string().min(2).max(100).openapi({ example: 'Apple' }),
  slug: z.string().min(2).max(100).openapi({ example: 'apple' }),
  createdAt: z.string().datetime().or(z.date()).optional(),
  updatedAt: z.string().datetime().or(z.date()).optional(),
})

export const CreateBrandSchema = z.object({
  name: z.string().min(2).max(100).openapi({ example: 'Apple' }),
  slug: z.string().min(2).max(100).optional().openapi({ example: 'apple' }),
})

export const UpdateBrandSchema = z.object({
  name: z.string().min(2).max(100).optional().openapi({ example: 'Apple' }),
  slug: z.string().min(2).max(100).optional().openapi({ example: 'apple' }),
})

// --- VARIANT SCHEMAS ---
export const ProductVariantInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().min(1).max(255).default('Default').openapi({ example: 'Natural Titanium - 256GB' }),
  sku: z.string().min(2).max(100).openapi({ example: 'APL-IP15PM-NT-256' }),
  price: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().default(0).openapi({ example: 21999000 }),
  costPrice: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().default(0).openapi({ example: 18500000 }),
  stock: z.number().int().nonnegative().optional().default(0).openapi({ example: 25 }),
  weightGram: z.number().int().nonnegative().default(0).openapi({ example: 221 }),
  isDefault: z.boolean().optional().default(false).openapi({ example: true }),
  imageId: z.string().uuid().nullable().optional().openapi({ example: null }),
  image: z.string().min(1).nullable().optional().openapi({ example: 'products/1795961769912-uuid.webp' }),
})

export const ProductVariantResponseSchema = z.object({
  id: z.string().uuid(),
  productId: z.string().uuid(),
  sku: z.string(),
  name: z.string(),
  costPrice: z.number(),
  sellingPrice: z.number(),
  weightGram: z.number(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
  image: z.string().nullable().optional(),
  stockOnHand: z.number().optional(),
})

// --- PRODUCT SCHEMAS ---
export const ProductImageInputSchema = z.object({
  id: z.string().uuid().optional(),
  url: z.string().min(1).openapi({ example: 'products/01937c8a-xxxx/01937c8b-1111.webp' }),
  altText: z.string().max(255).optional(),
  sortOrder: z.number().int().nonnegative().optional().default(0),
})

export const CreateProductSchema = z.object({
  id: z.string().uuid().optional().openapi({ example: '01937c8a-0000-7000-8000-000000000000' }),
  categoryId: z.string().uuid().openapi({ example: '123e4567-e89b-12d3-a456-426614174000' }),
  brandId: z.string().uuid().nullable().optional().openapi({ example: '123e4567-e89b-12d3-a456-426614174001' }),
  warehouseId: z.string().uuid().nullable().optional().openapi({ example: '123e4567-e89b-12d3-a456-426614174002' }),
  name: z.string().min(2).max(255).openapi({ example: 'Apple iPhone 15 Pro Max' }),
  slug: z.string().min(2).max(255).optional().openapi({ example: 'apple-iphone-15-pro-max' }),
  thumb: z.string().min(1).nullable().optional().openapi({ example: 'products/1795961769912-uuid.webp' }),
  description: z.string().nullable().optional().openapi({ example: 'Latest flagship smartphone by Apple.' }),
  isActive: z.boolean().optional().default(true),
  images: z.array(ProductImageInputSchema).optional(),
  variants: z.array(ProductVariantInputSchema).min(1, 'At least 1 product variant is required').openapi({
    description: 'At least 1 variant is required (Atomic requirement)',
  }),
})

export const UpdateProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  brandId: z.string().uuid().nullable().optional(),
  warehouseId: z.string().uuid().nullable().optional(),
  name: z.string().min(2).max(255).optional(),
  slug: z.string().min(2).max(255).optional(),
  thumb: z.string().min(1).nullable().optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
  images: z.array(ProductImageInputSchema).optional(),
  variants: z.array(ProductVariantInputSchema).min(1).optional(),
})

export const ListProductsQuerySchema = z.object({
  categoryId: z.string().uuid().optional(),
  brandId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  search: z.string().optional(),
  isActive: z.string().optional(),
  page: z.string().regex(/^\d+$/).optional().default('1'),
  limit: z.string().regex(/^\d+$/).optional().default('10'),
})

export const ProductDetailSchema = z.object({
  id: z.string().uuid(),
  categoryId: z.string().uuid(),
  brandId: z.string().uuid().nullable(),
  name: z.string(),
  slug: z.string(),
  thumb: z.string().nullable(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  category: CategorySchema.optional(),
  brand: BrandSchema.nullable().optional(),
  variants: z.array(ProductVariantResponseSchema),
  totalStock: z.number().optional(),
})

export type CreateProductInput = z.input<typeof CreateProductSchema>
export type UpdateProductInput = z.input<typeof UpdateProductSchema>
export type ListProductsQueryInput = z.input<typeof ListProductsQuerySchema>
export type CreateVariantInput = z.input<typeof ProductVariantInputSchema>
export type CreateCategoryInput = z.input<typeof CreateCategorySchema>
export type UpdateCategoryInput = z.input<typeof UpdateCategorySchema>
export type CreateBrandInput = z.input<typeof CreateBrandSchema>
export type UpdateBrandInput = z.input<typeof UpdateBrandSchema>
