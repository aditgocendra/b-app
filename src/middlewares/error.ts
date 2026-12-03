import type { ErrorHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { Prisma } from '@prisma/client'
import { logger } from '../utils/logger'

export const globalErrorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    return err.getResponse()
  }

  logger.error(err, 'Global Error Handler Caught Exception')

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = Array.isArray(err.meta?.target)
        ? err.meta.target.join(', ')
        : String(err.meta?.target || '')
      const message = target.includes('sku')
        ? 'Duplicate SKU detected. Each product variant must have a unique SKU.'
        : target.includes('slug')
          ? 'A product with a similar name or slug already exists.'
          : target
            ? `A record with this ${target} already exists.`
            : 'Duplicate value detected. This record already exists.'
      return c.json({ success: false, message }, 409)
    }
    if (err.code === 'P2003') {
      return c.json(
        { success: false, message: 'Referenced record does not exist or is still in use.' },
        400,
      )
    }
    if (err.code === 'P2025') {
      return c.json({ success: false, message: 'Requested record was not found.' }, 404)
    }
    return c.json(
      { success: false, message: 'A database request error occurred. Please verify your input.' },
      400,
    )
  }

  if (err instanceof Prisma.PrismaClientValidationError) {
    return c.json(
      { success: false, message: 'Invalid data format submitted. Please check your input fields.' },
      400,
    )
  }

  if (
    err instanceof Prisma.PrismaClientInitializationError ||
    err instanceof Prisma.PrismaClientUnknownRequestError ||
    err instanceof Prisma.PrismaClientRustPanicError
  ) {
    return c.json(
      { success: false, message: 'Database service is temporarily unavailable. Please try again later.' },
      500,
    )
  }

  if (err instanceof SyntaxError) {
    return c.json({ success: false, message: 'Invalid JSON request payload.' }, 400)
  }

  // Never expose raw internal error messages, stack traces, or code to the client
  return c.json({
    success: false,
    message: 'An unexpected server error occurred. Please try again later.',
  }, 500)
}
