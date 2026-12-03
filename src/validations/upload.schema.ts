import { z } from '@hono/zod-openapi'

export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const

export const MAX_IMAGE_SIZE_BYTES = 1024 * 1024 * 1024 // 1024 MB

export const UploadImageResponseSchema = z.object({
  imageId: z.string().uuid().openapi({
    example: '01937c8b-1111-7000-8000-000000000001',
  }),
  url: z.string().url().openapi({
    example: 'https://s3.nevaobjects.id/div/products/01937c8a-xxxx/gallery/01937c8b-1111.webp',
  }),
  key: z.string().openapi({
    example: 'products/01937c8a-xxxx/gallery/01937c8b-1111.webp',
  }),
  bucket: z.string().openapi({
    example: 'div',
  }),
  mimeType: z.string().openapi({
    example: 'image/webp',
  }),
  size: z.number().int().positive().openapi({
    example: 145230,
  }),
})

export type UploadImageResult = z.infer<typeof UploadImageResponseSchema>
