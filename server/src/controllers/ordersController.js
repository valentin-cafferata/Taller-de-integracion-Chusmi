import {
  toOrderDetailDto,
  toOrderSummaryDto,
} from "../mappers/apiMappers.js";
import {
  approveOrder,
  cancelOrder,
  getOrderDetail,
  listOrders as listOrdersFromDb,
  OrderError,
  receiveOrder,
  updateOrderItems,
} from "../services/orderWorkflowService.js";

const VALID_ORDER_STATUSES = new Set([
  "REVISION_MANUAL",
  "PENDIENTE_RECEPCION",
  "RECIBIDO",
  "CONFIRMADO",
  "CANCELADO",
]);

/**
 * Convierte el `:id` de la ruta a un entero positivo. Devuelve `null` si no es
 * un id válido, para responder 400 sin llegar a la base.
 */
function parseOrderId(rawId) {
  const text = String(rawId ?? "").trim();
  if (!/^\d+$/.test(text)) return null;

  const id = Number(text);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

/**
 * Traduce los errores de negocio del flujo de pedidos (`OrderError`) al
 * contrato de la API. Cualquier otro error se registra y devuelve 500.
 */
function respondOrderError(res, error) {
  if (error instanceof OrderError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Orders]", error);
  return res.status(500).json({
    ok: false,
    error: error?.message || "Error interno al procesar el pedido.",
  });
}

/**
 * GET /api/orders
 * Lista pedidos, opcionalmente filtrados por `?status=REVISION_MANUAL`.
 */
async function listOrders(req, res) {
  try {
    const status =
      typeof req.query?.status === "string" ? req.query.status.trim().toUpperCase() : "";

    if (status !== "" && !VALID_ORDER_STATUSES.has(status)) {
      return res.status(400).json({
        ok: false,
        error: `El parámetro 'status' debe ser uno de: ${[...VALID_ORDER_STATUSES].join(", ")}.`,
      });
    }

    const rows = await listOrdersFromDb({ status: status || undefined });
    const items = rows.map(toOrderSummaryDto);
    return res.json({ ok: true, total: items.length, items });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

/**
 * GET /api/orders/:id
 * Detalle completo: resumen, ítems y último `LogMensaje` asociado.
 */
async function getOrder(req, res) {
  try {
    const id = parseOrderId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de pedido inválido." });
    }

    const detail = await getOrderDetail(id);
    if (!detail) {
      return res.status(404).json({ ok: false, error: "Pedido no encontrado." });
    }

    return res.json({ ok: true, item: toOrderDetailDto(detail) });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

/**
 * PUT /api/orders/:id/items
 * Reemplaza los ítems de un pedido no cancelado (`REVISION_MANUAL`,
 * `PENDIENTE_RECEPCION`, `CONFIRMADO` o `RECIBIDO`) y recalcula el total.
 * En `CONFIRMADO`/`RECIBIDO` aplica la diferencia de stock en EspoCRM.
 * Body: `{ items: [{ productId, quantity, detectedText? }], notes? }`.
 */
async function updateItems(req, res) {
  try {
    const id = parseOrderId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de pedido inválido." });
    }

    const body = req.body ?? {};
    if (!Array.isArray(body.items)) {
      return res.status(400).json({
        ok: false,
        error: "El campo 'items' debe ser una lista de ítems.",
      });
    }
    if (body.notes !== undefined && typeof body.notes !== "string") {
      return res.status(400).json({
        ok: false,
        error: "El campo 'notes' debe ser texto.",
      });
    }

    const detail = await updateOrderItems(id, body.items, { notes: body.notes });
    return res.json({ ok: true, item: toOrderDetailDto(detail) });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

/**
 * POST /api/orders/:id/approve
 * Aprueba un pedido en `REVISION_MANUAL`.
 * Body opcional: `{ items: [{ productId, quantity, detectedText? }] }` para
 * guardar la edición y aprobar en la misma operación.
 */
async function approve(req, res) {
  try {
    const id = parseOrderId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de pedido inválido." });
    }

    const body = req.body ?? {};
    if (body.items !== undefined && !Array.isArray(body.items)) {
      return res.status(400).json({
        ok: false,
        error: "El campo 'items' debe ser una lista de ítems.",
      });
    }

    const detail = await approveOrder(id, { items: body.items });
    return res.json({ ok: true, item: toOrderDetailDto(detail) });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

/**
 * POST /api/orders/:id/cancel
 * Cancela un pedido en cualquier estado distinto de `CANCELADO`. Si ya tenía
 * stock aplicado (`CONFIRMADO`/`RECIBIDO`), lo revierte vía API REST.
 * Body opcional: `{ reason }`.
 */
async function cancel(req, res) {
  try {
    const id = parseOrderId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de pedido inválido." });
    }

    const body = req.body ?? {};
    if (body.reason !== undefined && typeof body.reason !== "string") {
      return res.status(400).json({
        ok: false,
        error: "El campo 'reason' debe ser texto.",
      });
    }

    const detail = await cancelOrder(id, { reason: body.reason });
    return res.json({ ok: true, item: toOrderDetailDto(detail) });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

/**
 * POST /api/orders/:id/receive
 * Confirma la recepción total de un pedido `COMPRA_PROVEEDOR` en
 * `PENDIENTE_RECEPCION`: suma stock en EspoCRM vía API REST y lo marca `RECIBIDO`.
 */
async function receive(req, res) {
  try {
    const id = parseOrderId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de pedido inválido." });
    }

    const detail = await receiveOrder(id);
    return res.json({ ok: true, item: toOrderDetailDto(detail) });
  } catch (error) {
    return respondOrderError(res, error);
  }
}

export {
  listOrders,
  getOrder,
  updateItems,
  approve,
  cancel,
  receive,
};
