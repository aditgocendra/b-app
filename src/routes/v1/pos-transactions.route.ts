import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import {
  CatalogQuerySchema,
  CheckoutSchema,
  PosCatalogSchema,
  PosTransactionDetailSchema,
  PosTransactionReceiptSchema,
  PosTransactionsListSchema,
  PosTransactionsQuerySchema,
} from "../../validations/pos-transaction.schema";
import {
  ApiResponseSchema,
  ErrorResponseSchema,
} from "../../validations/auth.schema";
import { PosTransactionService } from "../../services/pos-transaction.service";
import { verifyJwt, requirePermission } from "../../middlewares/auth";

export const posTransactionsRouter = new OpenAPIHono();

// 1. Get POS Catalog
const getCatalogRoute = createRoute({
  method: "get",
  path: "/catalog",
  tags: ["POS Transactions"],
  summary: "Get POS Catalog",
  description:
    "Retrieve active product variants available in the target warehouse (falls back to POS default warehouse), plus category pills for filtering.",
  middleware: [verifyJwt, requirePermission("pos.transaction.create")] as const,
  request: {
    query: CatalogQuerySchema,
  },
  responses: {
    200: {
      description: "POS catalog",
      content: {
        "application/json": { schema: ApiResponseSchema(PosCatalogSchema) },
      },
    },
    400: {
      description: "Bad Request",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: {
      description: "Forbidden",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    404: {
      description: "Not Found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

// 2. Checkout POS Transaction
const checkoutRoute = createRoute({
  method: "post",
  path: "/checkout",
  tags: ["POS Transactions"],
  summary: "Checkout POS Transaction",
  description:
    "Create a POS transaction atomically: server-side pricing, FIFO stock deduction, tax calculation, and receipt generation.",
  middleware: [verifyJwt, requirePermission("pos.transaction.create")] as const,
  request: {
    body: { content: { "application/json": { schema: CheckoutSchema } } },
  },
  responses: {
    200: {
      description: "Transaction completed",
      content: {
        "application/json": {
          schema: ApiResponseSchema(PosTransactionReceiptSchema),
        },
      },
    },
    400: {
      description: "Bad Request",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: {
      description: "Forbidden",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    404: {
      description: "Not Found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

// 3. List POS Transactions
const getTransactionsRoute = createRoute({
  method: "get",
  path: "/",
  tags: ["POS Transactions"],
  summary: "List POS Transactions",
  description:
    "Paginated POS transaction history with optional search by transaction code or cashier, warehouse filter, and createdAt sorting.",
  middleware: [verifyJwt] as const,
  request: {
    query: PosTransactionsQuerySchema,
  },
  responses: {
    200: {
      description: "POS transactions",
      content: {
        "application/json": {
          schema: ApiResponseSchema(PosTransactionsListSchema),
        },
      },
    },
    400: {
      description: "Bad Request",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

// 4. Get POS Transaction by ID
const getTransactionByIdRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["POS Transactions"],
  summary: "Get POS Transaction by ID",
  description:
    "Retrieve a single POS transaction receipt including its line items.",
  middleware: [verifyJwt] as const,
  request: {
    params: z.object({
      id: z
        .string()
        .min(1)
        .openapi({ example: "b94dbba2-0c15-4fa8-bcf6-13a96860341c" }),
    }),
  },
  responses: {
    200: {
      description: "Transaction receipt",
      content: {
        "application/json": {
          schema: ApiResponseSchema(PosTransactionDetailSchema),
        },
      },
    },
    400: {
      description: "Bad Request",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    401: {
      description: "Unauthorized",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    404: {
      description: "Not Found",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
  },
});

// --- HANDLERS ---
posTransactionsRouter.openapi(getCatalogRoute, async (c) => {
  try {
    const query = c.req.valid("query");
    const result = await PosTransactionService.getCatalog(query);
    return c.json(
      {
        success: true,
        message: "POS catalog retrieved successfully",
        data: result as any,
      },
      200,
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to retrieve POS catalog";
    return c.json({ success: false, message }, posTransactionErrorStatus(err));
  }
});

posTransactionsRouter.openapi(checkoutRoute, async (c) => {
  try {
    const body = c.req.valid("json");
    const user = c.get("user");
    if (!user?.sub) {
      return c.json({ success: false, message: "Unauthorized" }, 401);
    }
    const result = await PosTransactionService.checkout(body, user.sub);
    return c.json(
      {
        success: true,
        message: "Transaction completed successfully",
        data: result as any,
      },
      200,
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to complete transaction";
    return c.json({ success: false, message }, posTransactionErrorStatus(err));
  }
});

posTransactionsRouter.openapi(getTransactionsRoute, async (c) => {
  try {
    const query = c.req.valid("query");
    const result = await PosTransactionService.getTransactions(query);
    return c.json(
      {
        success: true,
        message: "POS transactions retrieved successfully",
        data: result as any,
      },
      200,
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error
        ? err.message
        : "Failed to retrieve POS transactions";
    return c.json({ success: false, message }, 400);
  }
});

posTransactionsRouter.openapi(getTransactionByIdRoute, async (c) => {
  try {
    const { id } = c.req.valid("param");
    const result = await PosTransactionService.getTransactionById(id);
    return c.json(
      {
        success: true,
        message: "POS transaction retrieved successfully",
        data: result as any,
      },
      200,
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to retrieve POS transaction";
    return c.json({ success: false, message }, posTransactionErrorStatus(err));
  }
});

/**
 * Service melempar Error biasa; gudang tidak ditemukan / tidak aktif dikenali
 * dari pesan agar handler merespons 404 alih-alih 400.
 */
function posTransactionErrorStatus(error: unknown): 400 | 404 {
  const message = error instanceof Error ? error.message : "";
  return /(not found|not active)/i.test(message) ? 404 : 400;
}
