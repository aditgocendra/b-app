import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import {
  IntegrationOverviewResponseSchema,
  ShopeeAuthUrlQuerySchema,
  ShopeeAuthUrlResponseSchema,
  ShopeeCallbackQuerySchema,
  StoreIdParamSchema,
  StoreItemSchema,
  UpdateStoreSettingsBodySchema,
  getShopeeEnv,
} from '../../validations/integration.schema'
import { ApiResponseSchema, ErrorResponseSchema } from '../../validations/auth.schema'
import { IntegrationService, IntegrationError } from '../../services/integration.service'
import type { AuthUser } from '../../services/integration.service'
import { verifyJwt } from '../../middlewares/auth'
import { logger } from '../../utils/logger'

export const integrationRouter = new OpenAPIHono()
export const integrationPublicRouter = new OpenAPIHono()

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 500 | 502

function errorStatus(err: unknown): ErrorStatus {
  if (err instanceof IntegrationError) {
    const code = err.statusCode
    if (code === 400 || code === 401 || code === 403 || code === 404 || code === 409 || code === 502) {
      return code
    }
    return 502
  }
  return 500
}

function buildAuthUser(c: { get: (key: 'user') => { sub: string; role?: string } }): AuthUser {
  const user = c.get('user')
  return {
    id: user.sub,
    isSuperAdmin: user.role?.toLowerCase() === 'super_admin',
  }
}

// --- ROUTE DEFINITIONS ---

// 1. Overview Integrasi
const getOverviewRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['Integrations'],
  summary: 'Get Integrations Overview',
  description: 'Retrieve connected stores and summary per marketplace platform.',
  middleware: [verifyJwt] as const,
  responses: {
    200: {
      description: 'Integration overview',
      content: {
        'application/json': {
          schema: ApiResponseSchema(IntegrationOverviewResponseSchema),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
    409: { description: 'Conflict', content: { 'application/json': { schema: ErrorResponseSchema } } },
    500: { description: 'Internal Server Error', content: { 'application/json': { schema: ErrorResponseSchema } } },
    502: { description: 'Bad Gateway', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 2. Shopee Auth URL
const getShopeeAuthUrlRoute = createRoute({
  method: 'get',
  path: '/shopee/auth-url',
  tags: ['Integrations'],
  summary: 'Get Shopee OAuth URL',
  description: 'Build Shopee authorization URL and store a one-time OAuth state.',
  middleware: [verifyJwt] as const,
  request: {
    query: ShopeeAuthUrlQuerySchema,
  },
  responses: {
    200: {
      description: 'Shopee authorization URL',
      content: {
        'application/json': {
          schema: ApiResponseSchema(ShopeeAuthUrlResponseSchema),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
    409: { description: 'Conflict', content: { 'application/json': { schema: ErrorResponseSchema } } },
    500: { description: 'Internal Server Error', content: { 'application/json': { schema: ErrorResponseSchema } } },
    502: { description: 'Bad Gateway', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3. Resync Store
const resyncStoreRoute = createRoute({
  method: 'post',
  path: '/:id/resync',
  tags: ['Integrations'],
  summary: 'Resync Store',
  description: 'Manually resync a connected Shopee store.',
  middleware: [verifyJwt] as const,
  request: {
    params: StoreIdParamSchema,
  },
  responses: {
    200: {
      description: 'Store resynced',
      content: {
        'application/json': {
          schema: ApiResponseSchema(StoreItemSchema),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
    409: { description: 'Conflict', content: { 'application/json': { schema: ErrorResponseSchema } } },
    500: { description: 'Internal Server Error', content: { 'application/json': { schema: ErrorResponseSchema } } },
    502: { description: 'Bad Gateway', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 4. Update Store Settings
const updateStoreSettingsRoute = createRoute({
  method: 'patch',
  path: '/:id',
  tags: ['Integrations'],
  summary: 'Update Store Settings',
  description: 'Update sync flags, account label, or store ownership.',
  middleware: [verifyJwt] as const,
  request: {
    params: StoreIdParamSchema,
    body: {
      content: {
        'application/json': {
          schema: UpdateStoreSettingsBodySchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Store settings updated',
      content: {
        'application/json': {
          schema: ApiResponseSchema(StoreItemSchema),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
    409: { description: 'Conflict', content: { 'application/json': { schema: ErrorResponseSchema } } },
    500: { description: 'Internal Server Error', content: { 'application/json': { schema: ErrorResponseSchema } } },
    502: { description: 'Bad Gateway', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 5. Disconnect Store
const disconnectStoreRoute = createRoute({
  method: 'post',
  path: '/:id/disconnect',
  tags: ['Integrations'],
  summary: 'Disconnect Store',
  description: 'Disconnect a store integration and clear stored tokens.',
  middleware: [verifyJwt] as const,
  request: {
    params: StoreIdParamSchema,
  },
  responses: {
    200: {
      description: 'Store disconnected',
      content: {
        'application/json': {
          schema: ApiResponseSchema(StoreItemSchema),
        },
      },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
    409: { description: 'Conflict', content: { 'application/json': { schema: ErrorResponseSchema } } },
    500: { description: 'Internal Server Error', content: { 'application/json': { schema: ErrorResponseSchema } } },
    502: { description: 'Bad Gateway', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 6. Shopee OAuth Callback (public)
const shopeeCallbackRoute = createRoute({
  method: 'get',
  path: '/shopee/callback',
  tags: ['Integrations'],
  summary: 'Shopee OAuth Callback',
  description: 'Public OAuth callback from Shopee; redirects to frontend integration page.',
  request: {
    query: ShopeeCallbackQuerySchema,
  },
  responses: {
    302: {
      description: 'Redirect to frontend integration page',
    },
  },
})


// --- HANDLERS ---

integrationRouter.openapi(getOverviewRoute, async (c) => {
  try {
    const result = await IntegrationService.getOverview(buildAuthUser(c))
    return c.json(
      { success: true, message: 'Integrations overview retrieved successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve integrations overview'
    return c.json({ success: false, message }, errorStatus(err))
  }
})

integrationRouter.openapi(getShopeeAuthUrlRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await IntegrationService.getShopeeAuthUrl(
      buildAuthUser(c),
      query.warehouseId,
      query.userId,
    )
    return c.json(
      { success: true, message: 'Shopee authorization URL generated successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate Shopee authorization URL'
    return c.json({ success: false, message }, errorStatus(err))
  }
})

integrationRouter.openapi(resyncStoreRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await IntegrationService.resyncStore(buildAuthUser(c), id)
    return c.json(
      { success: true, message: 'Store resynced successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to resync store'
    return c.json({ success: false, message }, errorStatus(err))
  }
})

integrationRouter.openapi(updateStoreSettingsRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await IntegrationService.updateStoreSettings(buildAuthUser(c), id, body)
    return c.json(
      { success: true, message: 'Store settings updated successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update store settings'
    return c.json({ success: false, message }, errorStatus(err))
  }
})

integrationRouter.openapi(disconnectStoreRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await IntegrationService.disconnectStore(buildAuthUser(c), id)
    return c.json(
      { success: true, message: 'Store disconnected successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to disconnect store'
    return c.json({ success: false, message }, errorStatus(err))
  }
})

integrationPublicRouter.openapi(shopeeCallbackRoute, async (c) => {
  const query = c.req.valid('query')
  const frontendUrl = getShopeeEnv().FRONTEND_INTEGRATION_URL

  try {
    await IntegrationService.handleShopeeCallback({
      code: query.code,
      shop_id: query.shop_id,
      state: query.state,
    })
    const redirectUrl = new URL(frontendUrl)
    redirectUrl.searchParams.set('connected', '1')
    return c.redirect(redirectUrl.toString(), 302)
  } catch (err: unknown) {
    logger.error(
      { err, shopId: query.shop_id, hasState: Boolean(query.state) },
      'Shopee OAuth callback failed',
    )
    const redirectUrl = new URL(frontendUrl)
    redirectUrl.searchParams.set('error', toSafeCallbackErrorCode(err))
    return c.redirect(redirectUrl.toString(), 302)
  }
})

function toSafeCallbackErrorCode(err: unknown): string {
  if (err instanceof IntegrationError) {
    if (err.statusCode === 400) return 'invalid_request'
    if (err.statusCode === 403) return 'forbidden'
    if (err.statusCode === 404) return 'not_found'
    if (err.statusCode === 409) return 'conflict'
    return 'upstream_error'
  }
  return 'callback_failed'
}
