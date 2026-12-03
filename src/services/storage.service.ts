import {
  S3Client,
  PutObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
  type ListObjectsV2CommandOutput,
} from '@aws-sdk/client-s3'
import crypto from 'node:crypto'
import { logger } from '../utils/logger'
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_IMAGE_SIZE_BYTES,
  type UploadImageResult,
} from '../validations/upload.schema'

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type UploadScope = 'gallery' | 'variants'

export interface UploadImageInput {
  buffer: Buffer | Uint8Array
  mimeType: string
  size: number
  productId?: string
  scope?: UploadScope
}

export class StorageService {
  private static createS3Client(): S3Client {
    const endpoint = process.env.S3_ENDPOINT || 'https://s3.nevaobjects.id'
    const region = process.env.S3_REGION || 'us-east-1'
    const accessKeyId = process.env.S3_ACCESS_KEY || ''
    const secretAccessKey = process.env.S3_SECRET_KEY || ''

    if (!accessKeyId || !secretAccessKey) {
      throw new Error('S3 storage credentials are not configured')
    }

    return new S3Client({
      endpoint,
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      forcePathStyle: true,
    })
  }

  /**
   * Resolves target S3 bucket based on environment:
   * - production -> 'stb'
   * - development / local / test -> 'div'
   */
  static getTargetBucket(): string {
    const isProduction = process.env.NODE_ENV === 'production'
    return isProduction
      ? process.env.S3_BUCKET_PROD || 'stb'
      : process.env.S3_BUCKET_DEV || 'div'
  }

  /**
   * Resolves public base URL for S3 assets (e.g. https://s3.nevaobjects.id/div).
   */
  static getPublicBaseUrl(): string {
    if (process.env.S3_PUBLIC_URL) {
      return process.env.S3_PUBLIC_URL.replace(/\/+$/, '')
    }
    const endpoint = (process.env.S3_ENDPOINT || 'https://s3.nevaobjects.id').replace(/\/+$/, '')
    return `${endpoint}/${this.getTargetBucket()}`
  }

  /**
   * Normalizes a full S3 URL or relative path into a clean relative key for database storage
   * (e.g. "products/01937c8a-xxxx/01937c8b-1111.webp").
   */
  static toRelativePath(pathOrUrl?: string | null): string | null {
    if (!pathOrUrl) return null
    const trimmed = pathOrUrl.trim()
    if (!trimmed) return null

    const publicBase = this.getPublicBaseUrl()
    if (trimmed.startsWith(`${publicBase}/`)) {
      return trimmed.slice(publicBase.length + 1)
    }

    const endpoint = (process.env.S3_ENDPOINT || 'https://s3.nevaobjects.id').replace(/\/+$/, '')
    const bucketPrefix = `${endpoint}/${this.getTargetBucket()}/`
    if (trimmed.startsWith(bucketPrefix)) {
      return trimmed.slice(bucketPrefix.length)
    }

    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return trimmed.replace(/^\/+/, '')
    }

    return trimmed
  }

  /**
   * Resolves a stored relative path into a full public URL ready for <img> rendering.
   */
  static toPublicUrl(pathOrUrl?: string | null): string | null {
    if (!pathOrUrl) return null
    const trimmed = pathOrUrl.trim()
    if (!trimmed) return null

    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed
    }

    return `${this.getPublicBaseUrl()}/${trimmed.replace(/^\/+/, '')}`
  }

  /**
   * Normalizes MIME type (e.g. image/jpg -> image/jpeg) and validates type and max size.
   */
  static validateImageFile(mimeType: string, size: number): string {
    const lower = mimeType.trim().toLowerCase()
    const normalizedMime = lower === 'image/jpg' ? 'image/jpeg' : lower

    const isAllowed = (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(normalizedMime)
    if (!isAllowed) {
      throw new Error('Invalid image file type. Only PNG, JPG, and WEBP are allowed.')
    }

    if (size <= 0) {
      throw new Error('Image file cannot be empty.')
    }

    if (size > MAX_IMAGE_SIZE_BYTES) {
      throw new Error('Image file exceeds maximum allowed size of 1024 MB.')
    }

    return normalizedMime
  }

  private static async putObjectWithAclFallback(
    client: S3Client,
    bucket: string,
    key: string,
    body: Buffer | Uint8Array,
    contentType: string
  ): Promise<void> {
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ACL: 'public-read',
        })
      )
    } catch (err: unknown) {
      const errorName = err instanceof Error ? err.name : ''
      if (errorName === 'AccessControlListNotSupported') {
        await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
          })
        )
      } else {
        throw err
      }
    }
  }

  /**
   * Uploads a validated image to S3-compatible storage using safe UUID object keys:
   * - products/{productId}/gallery/{imageId}.{ext}
   * - products/{productId}/variants/{imageId}.{ext}
   */
  static async uploadImage(
    input: UploadImageInput,
    clientOverride?: S3Client
  ): Promise<UploadImageResult> {
    const normalizedMime = this.validateImageFile(input.mimeType, input.size)
    const ext = MIME_EXTENSION_MAP[normalizedMime] || 'webp'
    const bucket = this.getTargetBucket()

    // Sanitize productId to strict UUID to prevent path traversal; fallback to generated UUID if omitted
    const safeProductId =
      input.productId && UUID_REGEX.test(input.productId.trim())
        ? input.productId.trim()
        : crypto.randomUUID()

    const safeScope: UploadScope = input.scope === 'variants' ? 'variants' : 'gallery'
    const imageId = crypto.randomUUID()
    const key = `products/${safeProductId}/${safeScope}/${imageId}.${ext}`

    const client = clientOverride ?? this.createS3Client()

    try {
      await this.putObjectWithAclFallback(client, bucket, key, input.buffer, normalizedMime)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'S3 upload failed'
      logger.error({ error: message, bucket, key }, 'Failed to upload image to S3 storage')
      throw new Error(`Failed to upload image to storage: ${message}`)
    }

    const url = this.toPublicUrl(key) || `${this.getPublicBaseUrl()}/${key}`
    logger.info(
      { bucket, key, size: input.size, mimeType: normalizedMime },
      'Image uploaded to S3 storage'
    )

    return {
      imageId,
      url,
      key,
      bucket,
      mimeType: normalizedMime,
      size: input.size,
    }
  }

  /**
   * Deletes all objects under a given prefix (e.g. "products/{productId}/") in 1 prefix batch.
   */
  static async deleteByPrefix(prefix: string, clientOverride?: S3Client): Promise<number> {
    const cleanPrefix = prefix.replace(/^\/+/, '')
    if (!cleanPrefix || cleanPrefix.includes('..')) {
      throw new Error('Invalid S3 prefix')
    }

    const bucket = this.getTargetBucket()
    const client = clientOverride ?? this.createS3Client()
    let deletedCount = 0
    let continuationToken: string | undefined = undefined

    do {
      const listRes: ListObjectsV2CommandOutput = await client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: cleanPrefix,
          ContinuationToken: continuationToken,
        })
      )

      const objects = (listRes.Contents ?? [])
        .map((obj) => obj.Key)
        .filter((k): k is string => Boolean(k))

      if (objects.length > 0) {
        await client.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: {
              Objects: objects.map((Key) => ({ Key })),
              Quiet: true,
            },
          })
        )
        deletedCount += objects.length
      }

      continuationToken = listRes.IsTruncated ? listRes.NextContinuationToken : undefined
    } while (continuationToken)

    if (deletedCount > 0) {
      logger.info({ bucket, prefix: cleanPrefix, deletedCount }, 'Deleted S3 objects by prefix')
    }

    return deletedCount
  }
}
