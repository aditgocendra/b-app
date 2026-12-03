import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import { ApiResponseSchema, ErrorResponseSchema } from '../../validations/auth.schema'
import { UploadImageResponseSchema } from '../../validations/upload.schema'
import { StorageService } from '../../services/storage.service'
import { verifyJwt, requirePermission } from '../../middlewares/auth'

export const uploadRouter = new OpenAPIHono()

const uploadImageRoute = createRoute({
  method: 'post',
  path: '/image',
  tags: ['Storage & Upload'],
  summary: 'Upload Product or Variant Image',
  description:
    'Validates image file type (PNG, JPG, WEBP) and size (max 1024 MB), then uploads to S3-compatible storage under products/{productId}/{scope}/{imageId}.webp.',
  middleware: [verifyJwt, requirePermission('product.create')] as const,
  request: {
    body: {
      content: {
        'multipart/form-data': {
          schema: z.object({
            file: z.any().openapi({
              type: 'string',
              format: 'binary',
              description: 'Image file (PNG, JPG, or WEBP, max 1024 MB)',
            }),
            productId: z.string().uuid().optional().openapi({
              example: '01937c8a-0000-7000-8000-000000000000',
            }),
            scope: z.enum(['gallery', 'variants']).optional().openapi({
              example: 'gallery',
              description: 'Target folder inside products/{productId}/ ("gallery" or "variants")',
            }),
          }),
        },
      },
    },
  },
  responses: {
    201: {
      description: 'Image uploaded successfully',
      content: {
        'application/json': {
          schema: ApiResponseSchema(UploadImageResponseSchema),
        },
      },
    },
    400: {
      description: 'Validation failed or upload error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
    401: {
      description: 'Unauthorized',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
    403: {
      description: 'Forbidden',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
})

uploadRouter.openapi(uploadImageRoute, async (c) => {
  try {
    const body = await c.req.parseBody()
    const rawFile = body['file']
    const rawProductId = body['productId']
    const rawScope = body['scope']

    if (!(rawFile instanceof File)) {
      return c.json({ success: false, message: 'Image file is required in "file" field.' }, 400)
    }

    const productId =
      typeof rawProductId === 'string' && rawProductId.trim() ? rawProductId.trim() : undefined
    const scope = rawScope === 'variants' ? 'variants' : 'gallery'

    // Validate image before reading buffer into memory
    StorageService.validateImageFile(rawFile.type, rawFile.size)

    const buffer = Buffer.from(await rawFile.arrayBuffer())

    const result = await StorageService.uploadImage({
      buffer,
      mimeType: rawFile.type,
      size: rawFile.size,
      productId,
      scope,
    })

    return c.json(
      {
        success: true,
        message: 'Image uploaded successfully',
        data: result,
      },
      201
    )
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to upload image'
    return c.json({ success: false, message }, 400)
  }
})
