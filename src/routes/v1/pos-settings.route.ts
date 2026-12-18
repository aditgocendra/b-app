import { OpenAPIHono, createRoute } from '@hono/zod-openapi'
import {
  PosSettingSchema,
  UpdatePosSettingSchema,
  ResetPosSettingSchema,
} from '../../validations/pos-settings.schema'
import { ApiResponseSchema, ErrorResponseSchema } from '../../validations/auth.schema'
import { PosSettingsService } from '../../services/pos-settings.service'
import { verifyJwt, requirePermission } from '../../middlewares/auth'

export const posSettingsRouter = new OpenAPIHono()

// 1. Get POS Settings
const getPosSettingsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['POS Settings'],
  summary: 'Get POS Settings',
  description: 'Retrieve the singleton POS settings. Falls back to defaults when not yet configured.',
  middleware: [verifyJwt, requirePermission('pos.settings.view')] as const,
  responses: {
    200: {
      description: 'POS settings',
      content: { 'application/json': { schema: ApiResponseSchema(PosSettingSchema) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 2. Update POS Settings
const updatePosSettingsRoute = createRoute({
  method: 'put',
  path: '/',
  tags: ['POS Settings'],
  summary: 'Update POS Settings',
  description: 'Update POS settings (upsert singleton) including transaction code format and defaults.',
  middleware: [verifyJwt, requirePermission('pos.settings.manage')] as const,
  request: {
    body: { content: { 'application/json': { schema: UpdatePosSettingSchema } } },
  },
  responses: {
    200: {
      description: 'POS settings updated',
      content: { 'application/json': { schema: ApiResponseSchema(PosSettingSchema) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3. Reset POS Settings
const resetPosSettingsRoute = createRoute({
  method: 'post',
  path: '/reset',
  tags: ['POS Settings'],
  summary: 'Reset POS Settings',
  description: 'Reset POS settings to their default values. Transaction sequence counter is preserved.',
  middleware: [verifyJwt, requirePermission('pos.settings.manage')] as const,
  request: {
    body: {
      required: false,
      content: { 'application/json': { schema: ResetPosSettingSchema } },
    },
  },
  responses: {
    200: {
      description: 'POS settings reset',
      content: { 'application/json': { schema: ApiResponseSchema(PosSettingSchema) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// --- HANDLERS ---
posSettingsRouter.openapi(getPosSettingsRoute, async (c) => {
  try {
    const result = await PosSettingsService.getSettings()
    return c.json(
      { success: true, message: 'POS settings retrieved successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to retrieve POS settings'
    return c.json({ success: false, message }, 400)
  }
})

posSettingsRouter.openapi(updatePosSettingsRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const user = c.get('user')
    const result = await PosSettingsService.updateSettings(body, user?.sub)
    return c.json(
      { success: true, message: 'POS settings updated successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to update POS settings'
    return c.json({ success: false, message }, posSettingsErrorStatus(err))
  }
})

posSettingsRouter.openapi(resetPosSettingsRoute, async (c) => {
  try {
    const user = c.get('user')
    const result = await PosSettingsService.resetSettings(user?.sub)
    return c.json(
      { success: true, message: 'POS settings reset successfully', data: result as any },
      200,
    )
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to reset POS settings'
    return c.json({ success: false, message }, 400)
  }
})

/**
 * Service melempar Error biasa; warehouse tidak ditemukan dikenali dari pesan
 * agar handler bisa merespons 404 alih-alih 400.
 */
function posSettingsErrorStatus(error: unknown): 400 | 404 {
  const message = error instanceof Error ? error.message : ''
  return /warehouse not found/i.test(message) ? 404 : 400
}
