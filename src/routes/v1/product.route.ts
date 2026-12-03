import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import {
  CreateProductSchema,
  UpdateProductSchema,
  ListProductsQuerySchema,
  CreateCategorySchema,
  UpdateCategorySchema,
  CreateBrandSchema,
  UpdateBrandSchema,
  ProductVariantInputSchema,
} from '../../validations/product.schema'
import { ApiResponseSchema, ErrorResponseSchema } from '../../validations/auth.schema'
import { ProductService } from '../../services/product.service'
import { verifyJwt, requirePermission } from '../../middlewares/auth'

export const productRouter = new OpenAPIHono()

// 1. List Products
const listProductsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Product Catalog'],
  summary: 'List Products',
  description: 'Retrieve lightweight catalog products with filtering by category, brand, or warehouse without joining images or exposing costPrice.',
  middleware: [verifyJwt, requirePermission('product.view')] as const,
  request: {
    query: ListProductsQuerySchema,
  },
  responses: {
    200: {
      description: 'List of products retrieved',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 2. Create Product
const createProductRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['Product Catalog'],
  summary: 'Create Product',
  description: 'Atomically create a product with at least 1 variant and optional images.',
  middleware: [verifyJwt, requirePermission('product.create')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateProductSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Product created successfully',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3. Get Product Detail
const getProductDetailRoute = createRoute({
  method: 'get',
  path: '/:id',
  tags: ['Product Catalog'],
  summary: 'Get Product Details',
  description: 'Get single product details with variants.',
  middleware: [verifyJwt, requirePermission('product.view')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    query: z.object({ warehouseId: z.string().uuid().optional() }),
  },
  responses: {
    200: {
      description: 'Product details',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 4. Update Product
const updateProductRoute = createRoute({
  method: 'put',
  path: '/:id',
  tags: ['Product Catalog'],
  summary: 'Update Product',
  description: 'Update product properties.',
  middleware: [verifyJwt, requirePermission('product.edit')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: UpdateProductSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Product updated',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 5. Delete Product
const deleteProductRoute = createRoute({
  method: 'delete',
  path: '/:id',
  tags: ['Product Catalog'],
  summary: 'Delete Product',
  description: 'Delete a product and its associated variants.',
  middleware: [verifyJwt, requirePermission('product.delete')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Product deleted',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 6. Add Variant to Product
const addVariantRoute = createRoute({
  method: 'post',
  path: '/:id/variants',
  tags: ['Product Catalog'],
  summary: 'Add Product Variant',
  description: 'Add a new variant to an existing product.',
  middleware: [verifyJwt, requirePermission('product.edit')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: ProductVariantInputSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Variant added',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 7. Delete Product Variant
const deleteVariantRoute = createRoute({
  method: 'delete',
  path: '/:id/variants/:variantId',
  tags: ['Product Catalog'],
  summary: 'Delete Product Variant',
  description: 'Delete a variant. Invariant: Rejected if it is the only remaining variant on the product.',
  middleware: [verifyJwt, requirePermission('product.edit')] as const,
  request: {
    params: z.object({
      id: z.string().uuid(),
      variantId: z.string().uuid(),
    }),
  },
  responses: {
    200: {
      description: 'Variant deleted',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 8. Categories
const listCategoriesRoute = createRoute({
  method: 'get',
  path: '/taxonomy/categories',
  tags: ['Product Catalog'],
  summary: 'List Categories',
  description: 'List all categories with hierarchical child trees and product counts.',
  middleware: [verifyJwt, requirePermission('category.view')] as const,
  responses: {
    200: {
      description: 'Categories list',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const createCategoryRoute = createRoute({
  method: 'post',
  path: '/taxonomy/categories',
  tags: ['Product Catalog'],
  summary: 'Create Category',
  description: 'Add a new taxonomy category.',
  middleware: [verifyJwt, requirePermission('category.create')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateCategorySchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Category created',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const updateCategoryRoute = createRoute({
  method: 'put',
  path: '/taxonomy/categories/:id',
  tags: ['Product Catalog'],
  summary: 'Update Category',
  description: 'Update category code, name, or parent.',
  middleware: [verifyJwt, requirePermission('category.edit')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: UpdateCategorySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Category updated',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const deleteCategoryRoute = createRoute({
  method: 'delete',
  path: '/taxonomy/categories/:id',
  tags: ['Product Catalog'],
  summary: 'Delete Category',
  description: 'Delete category if not attached to active products.',
  middleware: [verifyJwt, requirePermission('category.delete')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Category deleted',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 9. Brands
const listBrandsRoute = createRoute({
  method: 'get',
  path: '/taxonomy/brands',
  tags: ['Product Catalog'],
  summary: 'List Brands',
  description: 'List all brand taxonomies.',
  middleware: [verifyJwt, requirePermission('merk.view')] as const,
  responses: {
    200: {
      description: 'Brands list',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const createBrandRoute = createRoute({
  method: 'post',
  path: '/taxonomy/brands',
  tags: ['Product Catalog'],
  summary: 'Create Brand',
  description: 'Create a brand taxonomy record.',
  middleware: [verifyJwt, requirePermission('merk.create')] as const,
  request: {
    body: {
      content: {
        'application/json': {
          schema: CreateBrandSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Brand created',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const updateBrandRoute = createRoute({
  method: 'put',
  path: '/taxonomy/brands/:id',
  tags: ['Product Catalog'],
  summary: 'Update Brand',
  description: 'Update brand name or slug.',
  middleware: [verifyJwt, requirePermission('merk.edit')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: UpdateBrandSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Brand updated',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

const deleteBrandRoute = createRoute({
  method: 'delete',
  path: '/taxonomy/brands/:id',
  tags: ['Product Catalog'],
  summary: 'Delete Brand',
  description: 'Delete brand record.',
  middleware: [verifyJwt, requirePermission('merk.delete')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Brand deleted',
      content: {
        'application/json': {
          schema: ApiResponseSchema(z.any()),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// --- HANDLERS ---
productRouter.openapi(listProductsRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await ProductService.listProducts(query)
    return c.json({ success: true, message: 'Products retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(createProductRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await ProductService.createProduct(body)
    return c.json({ success: true, message: 'Product created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(getProductDetailRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const { warehouseId } = c.req.valid('query')
    const result = await ProductService.getProductById(id, warehouseId)
    return c.json({ success: true, message: 'Product details retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(updateProductRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await ProductService.updateProduct(id, body)
    return c.json({ success: true, message: 'Product updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(deleteProductRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await ProductService.deleteProduct(id)
    return c.json({ success: true, message: 'Product deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(addVariantRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await ProductService.addVariant(id, body)
    return c.json({ success: true, message: 'Variant added successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(deleteVariantRoute, async (c) => {
  try {
    const { id, variantId } = c.req.valid('param')
    const result = await ProductService.deleteProductVariant(id, variantId)
    return c.json({ success: true, message: 'Variant deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(listCategoriesRoute, async (c) => {
  try {
    const result = await ProductService.listCategories()
    return c.json({ success: true, message: 'Categories retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(createCategoryRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await ProductService.createCategory(body)
    return c.json({ success: true, message: 'Category created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(updateCategoryRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await ProductService.updateCategory(id, body)
    return c.json({ success: true, message: 'Category updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(deleteCategoryRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await ProductService.deleteCategory(id)
    return c.json({ success: true, message: 'Category deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(listBrandsRoute, async (c) => {
  try {
    const result = await ProductService.listBrands()
    return c.json({ success: true, message: 'Brands retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(createBrandRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await ProductService.createBrand(body)
    return c.json({ success: true, message: 'Brand created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(updateBrandRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await ProductService.updateBrand(id, body)
    return c.json({ success: true, message: 'Brand updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

productRouter.openapi(deleteBrandRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await ProductService.deleteBrand(id)
    return c.json({ success: true, message: 'Brand deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})
