import { describe, it, expect, vi, afterEach } from 'vitest'
import { S3Client } from '@aws-sdk/client-s3'
import { StorageService } from '../src/services/storage.service'
import { MAX_IMAGE_SIZE_BYTES } from '../src/validations/upload.schema'

describe('StorageService', () => {
  const originalEnv = process.env.NODE_ENV

  afterEach(() => {
    process.env.NODE_ENV = originalEnv
    vi.restoreAllMocks()
  })

  it('selects "div" bucket in dev/local and "stb" bucket in production', () => {
    process.env.NODE_ENV = 'development'
    expect(StorageService.getTargetBucket()).toBe('div')

    process.env.NODE_ENV = 'test'
    expect(StorageService.getTargetBucket()).toBe('div')

    process.env.NODE_ENV = 'production'
    expect(StorageService.getTargetBucket()).toBe('stb')
  })

  it('allows PNG, JPG/JPEG, and WEBP within 1024 MB', () => {
    expect(StorageService.validateImageFile('image/png', 1024)).toBe('image/png')
    expect(StorageService.validateImageFile('image/jpeg', 2048)).toBe('image/jpeg')
    expect(StorageService.validateImageFile('image/jpg', 2048)).toBe('image/jpeg')
    expect(StorageService.validateImageFile('image/webp', 4096)).toBe('image/webp')
  })

  it('rejects unsupported file types', () => {
    expect(() => StorageService.validateImageFile('image/gif', 1024)).toThrow(
      /Only PNG, JPG, and WEBP are allowed/
    )
    expect(() => StorageService.validateImageFile('application/pdf', 1024)).toThrow(
      /Only PNG, JPG, and WEBP are allowed/
    )
  })

  it('rejects empty files or files exceeding 1024 MB', () => {
    expect(() => StorageService.validateImageFile('image/png', 0)).toThrow(/cannot be empty/)
    expect(() =>
      StorageService.validateImageFile('image/png', MAX_IMAGE_SIZE_BYTES + 1)
    ).toThrow(/exceeds maximum allowed size of 1024 MB/)
  })

  it('uploads gallery image under products/{productId}/gallery/ and variant image under variants/ without duplicate thumb', async () => {
    process.env.NODE_ENV = 'development'
    process.env.S3_PUBLIC_URL = 'https://s3.nevaobjects.id/div'
    const mockSend = vi.fn().mockResolvedValue({})
    const mockClient = { send: mockSend } as unknown as S3Client

    const productId = '01937c8a-0000-7000-8000-000000000001'
    const buffer = Buffer.from('fake-webp-bytes')

    const galleryRes = await StorageService.uploadImage(
      {
        buffer,
        mimeType: 'image/webp',
        size: buffer.length,
        productId,
        scope: 'gallery',
      },
      mockClient
    )

    expect(mockSend).toHaveBeenCalledTimes(1)
    expect(galleryRes.bucket).toBe('div')
    expect(galleryRes.key).toBe(`products/${productId}/gallery/${galleryRes.imageId}.webp`)
    expect(galleryRes.url).toBe(`https://s3.nevaobjects.id/div/${galleryRes.key}`)

    const variantRes = await StorageService.uploadImage(
      {
        buffer,
        mimeType: 'image/webp',
        size: buffer.length,
        productId,
        scope: 'variants',
      },
      mockClient
    )

    expect(mockSend).toHaveBeenCalledTimes(2)
    expect(variantRes.key).toBe(`products/${productId}/variants/${variantRes.imageId}.webp`)
  })

  it('normalizes full S3 URLs to relative paths and resolves relative paths with S3_PUBLIC_URL', () => {
    process.env.NODE_ENV = 'development'
    process.env.S3_PUBLIC_URL = 'https://s3.nevaobjects.id/div'

    const rel = 'products/01937c8a-0000-7000-8000-000000000001/01937c8b-1111-7000-8000-000000000002.webp'
    const full = `https://s3.nevaobjects.id/div/${rel}`

    expect(StorageService.toRelativePath(full)).toBe(rel)
    expect(StorageService.toRelativePath(`/${rel}`)).toBe(rel)
    expect(StorageService.toRelativePath(rel)).toBe(rel)
    expect(StorageService.toPublicUrl(rel)).toBe(full)
    expect(StorageService.toPublicUrl(full)).toBe(full)
  })

  it('deletes all objects under products/{productId}/ prefix in batch', async () => {
    process.env.NODE_ENV = 'development'
    const mockSend = vi
      .fn()
      .mockResolvedValueOnce({
        Contents: [
          { Key: 'products/01937c8a-0000-7000-8000-000000000001/img1.webp' },
          { Key: 'products/01937c8a-0000-7000-8000-000000000001/img1_thumb.webp' },
        ],
        IsTruncated: false,
      })
      .mockResolvedValueOnce({})
    const mockClient = { send: mockSend } as unknown as S3Client

    const deleted = await StorageService.deleteByPrefix(
      'products/01937c8a-0000-7000-8000-000000000001/',
      mockClient
    )

    expect(deleted).toBe(2)
    expect(mockSend).toHaveBeenCalledTimes(2)
  })
})
