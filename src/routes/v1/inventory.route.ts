import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi'
import {
  CreateWarehouseSchema,
  UpdateWarehouseSchema,
  AddStockBatchSchema,
  DeductStockSchema,
  ActivateInboundBatchSchema,
  CreateStockTransferSchema,
  UpdateStockTransferSchema,
  ApproveStockTransferSchema,
  ListStockTransfersQuerySchema,
  ListWarehouseInventoryQuerySchema,
  ListVariantBatchesQuerySchema,
  CreateStockOpnameSchema,
  UpdateStockOpnameSchema,
  ListStockOpnamesQuerySchema,
  ListOpnameCandidatesQuerySchema,
  CancelStockOpnameSchema,
  BulkDeleteStockOpnamesSchema,
} from '../../validations/inventory.schema'
import { ApiResponseSchema, ErrorResponseSchema } from '../../validations/auth.schema'
import { InventoryService } from '../../services/inventory.service'
import { OpnameService, OpnameServiceError } from '../../services/opname.service'
import { verifyJwt, requirePermission } from '../../middlewares/auth'
import { prisma } from '../../db/prisma'

export const inventoryRouter = new OpenAPIHono()

// 1. List Warehouses
const listWarehousesRoute = createRoute({
  method: 'get',
  path: '/warehouses',
  tags: ['Inventory & Warehouses'],
  summary: 'List Warehouses',
  description: 'Retrieve list of all active and inactive warehouses with inventory counts.',
  middleware: [verifyJwt, requirePermission('warehouse.view')] as const,
  responses: {
    200: {
      description: 'Warehouses list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 2. Create Warehouse
const createWarehouseRoute = createRoute({
  method: 'post',
  path: '/warehouses',
  tags: ['Inventory & Warehouses'],
  summary: 'Create Warehouse',
  description: 'Add a new warehouse facility.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    body: { content: { 'application/json': { schema: CreateWarehouseSchema } } },
  },
  responses: {
    201: {
      description: 'Warehouse created',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3. Get Warehouse Details
const getWarehouseDetailRoute = createRoute({
  method: 'get',
  path: '/warehouses/:id',
  tags: ['Inventory & Warehouses'],
  summary: 'Get Warehouse Details',
  description: 'Retrieve warehouse facility information and active inventory items.',
  middleware: [verifyJwt, requirePermission('warehouse.view')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Warehouse details',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3a. Update Warehouse
const updateWarehouseRoute = createRoute({
  method: 'put',
  path: '/warehouses/:id',
  tags: ['Inventory & Warehouses'],
  summary: 'Update Warehouse',
  description: 'Update warehouse facility details.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: UpdateWarehouseSchema } } },
  },
  responses: {
    200: {
      description: 'Warehouse updated',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 3b. Delete Warehouse
const deleteWarehouseRoute = createRoute({
  method: 'delete',
  path: '/warehouses/:id',
  tags: ['Inventory & Warehouses'],
  summary: 'Delete Warehouse',
  description: 'Delete warehouse facility if no inventory or transfers are attached.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Warehouse deleted',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 4. List Warehouse Inventory (Stock on Hand)
const listStockRoute = createRoute({
  method: 'get',
  path: '/stock',
  tags: ['Inventory & Warehouses'],
  summary: 'List Inventory Stock',
  description: 'List current stock on hand across warehouses with active/inbound batch indicators.',
  middleware: [verifyJwt, requirePermission('warehouse.view')] as const,
  request: {
    query: ListWarehouseInventoryQuerySchema,
  },
  responses: {
    200: {
      description: 'Inventory items list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 4b. List Stock Batches for a Variant in a Warehouse
const listVariantBatchesRoute = createRoute({
  method: 'get',
  path: '/stock/batches',
  tags: ['Inventory & Warehouses'],
  summary: 'List Variant Stock Batches',
  description: 'List FIFO stock batches for a specific variant in a warehouse.',
  middleware: [verifyJwt, requirePermission('warehouse.view')] as const,
  request: {
    query: ListVariantBatchesQuerySchema,
  },
  responses: {
    200: {
      description: 'Variant stock batches retrieved',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 5. Add Stock Batch (e.g. Purchase / Initial Stock)
const addStockBatchRoute = createRoute({
  method: 'post',
  path: '/stock/batch',
  tags: ['Inventory & Warehouses'],
  summary: 'Add Stock Batch',
  description: 'Inject a new inventory batch into a warehouse.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    body: { content: { 'application/json': { schema: AddStockBatchSchema } } },
  },
  responses: {
    201: {
      description: 'Stock batch added',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 6. Deduct Stock (FIFO with Row-Level Lock)
const deductStockRoute = createRoute({
  method: 'post',
  path: '/stock/deduct',
  tags: ['Inventory & Warehouses'],
  summary: 'Deduct Stock FIFO',
  description: 'Deduct inventory using strict FIFO ordering, row lock FOR UPDATE, and auto-check inbound batches when stock hits 0.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    body: { content: { 'application/json': { schema: DeductStockSchema } } },
  },
  responses: {
    200: {
      description: 'Stock deducted',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 7. Activate Inbound Batch
const activateInboundBatchRoute = createRoute({
  method: 'post',
  path: '/stock/activate-inbound',
  tags: ['Inventory & Warehouses'],
  summary: 'Activate Inbound Batch',
  description: 'Promote oldest INBOUND batch to ACTIVE, replenishing stockOnHand and optionally setting new selling price.',
  middleware: [verifyJwt, requirePermission('warehouse.manage')] as const,
  request: {
    body: { content: { 'application/json': { schema: ActivateInboundBatchSchema } } },
  },
  responses: {
    200: {
      description: 'Inbound batch activated',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 8. List Stock Transfers
const listTransfersRoute = createRoute({
  method: 'get',
  path: '/transfers',
  tags: ['Stock Transfers'],
  summary: 'List Stock Transfers',
  description: 'Retrieve paginated inter-warehouse stock transfer requisitions and push shipments.',
  middleware: [verifyJwt, requirePermission('transfer.view')] as const,
  request: {
    query: ListStockTransfersQuerySchema,
  },
  responses: {
    200: {
      description: 'Stock transfers list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 9. Create Stock Transfer (Pull or Push)
const createTransferRoute = createRoute({
  method: 'post',
  path: '/transfers',
  tags: ['Stock Transfers'],
  summary: 'Create Stock Transfer',
  description: 'Create a new stock transfer requisition (pull: REQUESTED) or direct dispatch (push: DRAFT / IN_TRANSIT).',
  middleware: [verifyJwt, requirePermission('transfer.create')] as const,
  request: {
    body: { content: { 'application/json': { schema: CreateStockTransferSchema } } },
  },
  responses: {
    201: {
      description: 'Transfer created',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 9b. Update Stock Transfer (DRAFT / REQUESTED)
const updateTransferRoute = createRoute({
  method: 'put',
  path: '/transfers/:id',
  tags: ['Stock Transfers'],
  summary: 'Update Stock Transfer',
  description: 'Update a DRAFT or REQUESTED stock transfer.',
  middleware: [verifyJwt, requirePermission('transfer.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: UpdateStockTransferSchema } } },
  },
  responses: {
    200: {
      description: 'Stock transfer updated',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 10. Approve Stock Transfer
const approveTransferRoute = createRoute({
  method: 'post',
  path: '/transfers/:id/approve',
  tags: ['Stock Transfers'],
  summary: 'Approve Stock Transfer',
  description: 'Assign origin warehouse to requested transfer and advance status to APPROVED.',
  middleware: [verifyJwt, requirePermission('transfer.approve')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: ApproveStockTransferSchema } } },
  },
  responses: {
    200: {
      description: 'Transfer approved',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 11. Ship Stock Transfer
const shipTransferRoute = createRoute({
  method: 'post',
  path: '/transfers/:id/ship',
  tags: ['Stock Transfers'],
  summary: 'Ship Stock Transfer',
  description: 'Advance transfer to IN_TRANSIT, deduct source warehouse stock using FIFO, and attach batch allocations.',
  middleware: [verifyJwt, requirePermission('transfer.approve')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Transfer shipped',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 12. Receive Stock Transfer
const receiveTransferRoute = createRoute({
  method: 'post',
  path: '/transfers/:id/receive',
  tags: ['Stock Transfers'],
  summary: 'Receive Stock Transfer',
  description: 'Advance transfer to COMPLETED and place inbound batches into destination warehouse inventory.',
  middleware: [verifyJwt, requirePermission('transfer.approve')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Transfer received',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 13. Reject Stock Transfer
const rejectTransferRoute = createRoute({
  method: 'post',
  path: '/transfers/:id/reject',
  tags: ['Stock Transfers'],
  summary: 'Reject Stock Transfer',
  description: 'Reject requested transfer requisition.',
  middleware: [verifyJwt, requirePermission('transfer.approve')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({ notes: z.string().optional() }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Transfer rejected',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 14. Cancel Stock Transfer
const cancelTransferRoute = createRoute({
  method: 'post',
  path: '/transfers/:id/cancel',
  tags: ['Stock Transfers'],
  summary: 'Cancel Stock Transfer',
  description: 'Cancel transfer prior to dispatch.',
  middleware: [verifyJwt, requirePermission('transfer.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: {
      content: {
        'application/json': {
          schema: z.object({ notes: z.string().optional() }),
        },
      },
    },
  },
  responses: {
    200: {
      description: 'Transfer cancelled',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 15. Delete Stock Transfer (DRAFT / REQUESTED / CANCELLED / REJECTED)
const deleteTransferRoute = createRoute({
  method: 'delete',
  path: '/transfers/:id',
  tags: ['Stock Transfers'],
  summary: 'Delete Stock Transfer',
  description: 'Delete a DRAFT, REQUESTED, CANCELLED, or REJECTED stock transfer.',
  middleware: [verifyJwt, requirePermission('transfer.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Transfer deleted',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 16. List Opname Recorders
const listOpnameRecordersRoute = createRoute({
  method: 'get',
  path: '/opnames/recorders',
  tags: ['Stock Opnames'],
  summary: 'List Stock Opname Recorders',
  description: 'List active users that can be assigned as a stock opname recorder.',
  middleware: [verifyJwt, requirePermission('opname.view')] as const,
  responses: {
    200: {
      description: 'Recorders list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    401: { description: 'Unauthorized', content: { 'application/json': { schema: ErrorResponseSchema } } },
    403: { description: 'Forbidden', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 17. List Opname Candidates
const listOpnameCandidatesRoute = createRoute({
  method: 'get',
  path: '/opnames/candidates',
  tags: ['Stock Opnames'],
  summary: 'List Stock Opname Candidates',
  description: 'List warehouse inventory variants available to be counted.',
  middleware: [verifyJwt, requirePermission('opname.view')] as const,
  request: {
    query: ListOpnameCandidatesQuerySchema,
  },
  responses: {
    200: {
      description: 'Opname candidates list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 18. List Stock Opnames
const listOpnamesRoute = createRoute({
  method: 'get',
  path: '/opnames',
  tags: ['Stock Opnames'],
  summary: 'List Stock Opnames',
  description: 'Retrieve paginated physical inventory audit records.',
  middleware: [verifyJwt, requirePermission('opname.view')] as const,
  request: {
    query: ListStockOpnamesQuerySchema,
  },
  responses: {
    200: {
      description: 'Stock opnames list',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 19. Get Stock Opname Detail
const getOpnameRoute = createRoute({
  method: 'get',
  path: '/opnames/:id',
  tags: ['Stock Opnames'],
  summary: 'Get Stock Opname Detail',
  description: 'Retrieve a stock opname record with all audited items.',
  middleware: [verifyJwt, requirePermission('opname.view')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Stock opname detail',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    404: { description: 'Not Found', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 20. Create Stock Opname
const createOpnameRoute = createRoute({
  method: 'post',
  path: '/opnames',
  tags: ['Stock Opnames'],
  summary: 'Create Stock Opname',
  description: 'Create a DRAFT physical inventory audit with counted item snapshots.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    body: { content: { 'application/json': { schema: CreateStockOpnameSchema } } },
  },
  responses: {
    201: {
      description: 'Stock opname created',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 21. Update Stock Opname
const updateOpnameRoute = createRoute({
  method: 'put',
  path: '/opnames/:id',
  tags: ['Stock Opnames'],
  summary: 'Update Stock Opname',
  description: 'Update a DRAFT stock opname and refresh its item snapshots.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: UpdateStockOpnameSchema } } },
  },
  responses: {
    200: {
      description: 'Stock opname updated',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 22. Complete Stock Opname
const completeOpnameRoute = createRoute({
  method: 'post',
  path: '/opnames/:id/complete',
  tags: ['Stock Opnames'],
  summary: 'Complete Stock Opname',
  description: 'Finalize a DRAFT audit and apply stock adjustments for counted discrepancies.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Stock opname completed',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 23. Cancel Stock Opname
const cancelOpnameRoute = createRoute({
  method: 'post',
  path: '/opnames/:id/cancel',
  tags: ['Stock Opnames'],
  summary: 'Cancel Stock Opname',
  description: 'Cancel a DRAFT stock opname record.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
    body: { content: { 'application/json': { schema: CancelStockOpnameSchema } } },
  },
  responses: {
    200: {
      description: 'Stock opname cancelled',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 24. Delete Stock Opname
const deleteOpnameRoute = createRoute({
  method: 'delete',
  path: '/opnames/:id',
  tags: ['Stock Opnames'],
  summary: 'Delete Stock Opname',
  description: 'Delete a DRAFT stock opname record.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    params: z.object({ id: z.string().uuid() }),
  },
  responses: {
    200: {
      description: 'Stock opname deleted',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// 25. Bulk Delete Stock Opnames
const bulkDeleteOpnamesRoute = createRoute({
  method: 'post',
  path: '/opnames/bulk-delete',
  tags: ['Stock Opnames'],
  summary: 'Bulk Delete Stock Opnames',
  description: 'Delete multiple DRAFT stock opname records.',
  middleware: [verifyJwt, requirePermission('opname.create')] as const,
  request: {
    body: { content: { 'application/json': { schema: BulkDeleteStockOpnamesSchema } } },
  },
  responses: {
    200: {
      description: 'Stock opnames deleted',
      content: { 'application/json': { schema: ApiResponseSchema(z.any()) } },
    },
    400: { description: 'Bad Request', content: { 'application/json': { schema: ErrorResponseSchema } } },
  },
})

// --- HANDLERS ---
inventoryRouter.openapi(listWarehousesRoute, async (c) => {
  try {
    const result = await InventoryService.listWarehouses()
    return c.json({ success: true, message: 'Warehouses retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(createWarehouseRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await InventoryService.createWarehouse(body)
    return c.json({ success: true, message: 'Warehouse created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(getWarehouseDetailRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await InventoryService.getWarehouseById(id)
    if (!result) {
      return c.json({ success: false, message: 'Warehouse not found' }, 404)
    }
    return c.json({ success: true, message: 'Warehouse details retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(updateWarehouseRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await InventoryService.updateWarehouse(id, body)
    return c.json({ success: true, message: 'Warehouse updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(deleteWarehouseRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await InventoryService.deleteWarehouse(id)
    return c.json({ success: true, message: 'Warehouse deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(listStockRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await InventoryService.listWarehouseInventory(query)
    return c.json({ success: true, message: 'Stock retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(listVariantBatchesRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await InventoryService.listVariantBatches(query.warehouseId, query.variantId)
    return c.json({ success: true, message: 'Variant batches retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(addStockBatchRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await InventoryService.addStockBatch(body)
    return c.json({ success: true, message: 'Stock batch added successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(deductStockRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await prisma.$transaction((tx) => InventoryService.deductStockFIFO(tx, body))
    return c.json({ success: true, message: 'Stock deducted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(activateInboundBatchRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await InventoryService.activateInboundBatch(body)
    return c.json({ success: true, message: 'Inbound batch activated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(listTransfersRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await InventoryService.listStockTransfers(query)
    return c.json({ success: true, message: 'Transfers retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(createTransferRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await InventoryService.createStockTransfer(body)
    return c.json({ success: true, message: 'Stock transfer created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(updateTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await InventoryService.updateStockTransfer(id, body)
    return c.json({ success: true, message: 'Stock transfer updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(approveTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await InventoryService.approveStockTransfer(id, body)
    return c.json({ success: true, message: 'Transfer approved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(shipTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await InventoryService.shipStockTransfer(id)
    return c.json({ success: true, message: 'Transfer shipped successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(receiveTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await InventoryService.receiveStockTransfer(id)
    return c.json({ success: true, message: 'Transfer received successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(rejectTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await InventoryService.rejectStockTransfer(id, body?.notes)
    return c.json({ success: true, message: 'Transfer rejected successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(cancelTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await InventoryService.cancelStockTransfer(id, body?.notes)
    return c.json({ success: true, message: 'Transfer cancelled successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

inventoryRouter.openapi(deleteTransferRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await InventoryService.deleteStockTransfer(id)
    return c.json({ success: true, message: 'Transfer deleted successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, 400)
  }
})

function opnameErrorStatus(error: unknown): number {
  return error instanceof OpnameServiceError ? error.status : 400
}

inventoryRouter.openapi(listOpnameRecordersRoute, async (c) => {
  try {
    const result = await OpnameService.listRecorders()
    return c.json({ success: true, message: 'Recorders retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(listOpnameCandidatesRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await OpnameService.getCandidates(query.warehouseId, query)
    return c.json({ success: true, message: 'Opname candidates retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(listOpnamesRoute, async (c) => {
  try {
    const query = c.req.valid('query')
    const result = await OpnameService.listOpnames(query)
    return c.json({ success: true, message: 'Stock opnames retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(getOpnameRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await OpnameService.getOpnameById(id)
    return c.json({ success: true, message: 'Stock opname retrieved successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(createOpnameRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const result = await OpnameService.createOpname(body)
    return c.json({ success: true, message: 'Stock opname created successfully', data: result }, 201)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(updateOpnameRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await OpnameService.updateOpname(id, body)
    return c.json({ success: true, message: 'Stock opname updated successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(completeOpnameRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const result = await OpnameService.completeOpname(id)
    return c.json({ success: true, message: 'Stock opname completed successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(cancelOpnameRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    const body = c.req.valid('json')
    const result = await OpnameService.cancelOpname(id, body?.notes)
    return c.json({ success: true, message: 'Stock opname cancelled successfully', data: result }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(deleteOpnameRoute, async (c) => {
  try {
    const { id } = c.req.valid('param')
    await OpnameService.deleteOpname(id)
    return c.json({ success: true, message: 'Stock opname deleted successfully', data: { id } }, 200)
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

inventoryRouter.openapi(bulkDeleteOpnamesRoute, async (c) => {
  try {
    const body = c.req.valid('json')
    const deleted = await OpnameService.deleteOpnames(body.ids)
    return c.json(
      { success: true, message: 'Stock opnames deleted successfully', data: { deleted } },
      200,
    )
  } catch (error: any) {
    return c.json({ success: false, message: error.message }, opnameErrorStatus(error))
  }
})

