import {
  toCashSaleDetailDto,
  toCashShiftDetailDto,
  toCashShiftSummaryDto,
} from "../mappers/apiMappers.js";
import {
  CashError,
  closeShift as closeShiftService,
  createSale as createSaleService,
  getCurrentShift as getCurrentShiftService,
  getSaleDetail,
  getShiftDetail,
  listShifts as listShiftsService,
  openShift as openShiftService,
  reactivateSale as reactivateSaleService,
  updateSale as updateSaleService,
  voidSale as voidSaleService,
} from "../services/cashService.js";

/**
 * Convierte el `:id` de la ruta a un entero positivo. Devuelve `null` si no es
 * un id válido, para responder 400 sin llegar a la base.
 */
function parseCashId(rawId) {
  const text = String(rawId ?? "").trim();
  if (!/^\d+$/.test(text)) return null;

  const id = Number(text);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

/**
 * Traduce los errores de negocio de Caja (`CashError`) al contrato de la API.
 */
function respondCashError(res, error) {
  if (error instanceof CashError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Cash]", error);
  return res.status(500).json({
    ok: false,
    error: error?.message || "Error interno al procesar la operación de caja.",
  });
}

/**
 * GET /api/cash/shifts/current
 * Turno abierto actual con resumen de ventas (`null` si no hay turno abierto).
 */
async function getCurrentShift(req, res) {
  try {
    const detail = await getCurrentShiftService();
    return res.json({ ok: true, item: toCashShiftSummaryDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * GET /api/cash/shifts
 * Lista los últimos turnos (abiertos y cerrados) con su resumen.
 */
async function listShifts(req, res) {
  try {
    const details = await listShiftsService();
    const items = details.map(toCashShiftSummaryDto);
    return res.json({ ok: true, total: items.length, items });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * GET /api/cash/shifts/:id
 * Detalle de un turno con su resumen y sus ventas (sin ítems).
 */
async function getShift(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de turno inválido." });
    }

    const detail = await getShiftDetail(id);
    if (!detail) {
      return res.status(404).json({ ok: false, error: "Turno de caja no encontrado." });
    }

    return res.json({ ok: true, item: toCashShiftDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * POST /api/cash/shifts
 * Abre un turno de caja. Body: `{ cashierName, initialAmount }`.
 */
async function openShift(req, res) {
  try {
    const body = req.body ?? {};
    const detail = await openShiftService({
      cashierName: body.cashierName,
      initialAmount: body.initialAmount,
    });
    return res.status(201).json({ ok: true, item: toCashShiftSummaryDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * POST /api/cash/shifts/:id/close
 * Cierra un turno abierto con el monto real contado y devuelve el arqueo.
 * Body: `{ finalRealAmount }`.
 */
async function closeShift(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de turno inválido." });
    }

    const body = req.body ?? {};
    const detail = await closeShiftService(id, {
      finalRealAmount: body.finalRealAmount,
    });
    return res.json({ ok: true, item: toCashShiftSummaryDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * POST /api/cash/sales
 * Registra una venta en el turno abierto. Body:
 * `{ shiftId?, items: [{ productId, quantity, bonification? }], paymentMethod, paymentDetail? }`.
 */
async function createSale(req, res) {
  try {
    const body = req.body ?? {};
    const detail = await createSaleService(body);
    return res.status(201).json({ ok: true, item: toCashSaleDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * GET /api/cash/sales/:id
 * Detalle de una venta con sus ítems (para comprobante/reimpresión).
 */
async function getSale(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de venta inválido." });
    }

    const detail = await getSaleDetail(id);
    if (!detail) {
      return res.status(404).json({ ok: false, error: "Venta no encontrada." });
    }

    return res.json({ ok: true, item: toCashSaleDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * PUT /api/cash/sales/:id
 * Modifica ítems, cantidades, descuentos y pago de una venta completada de un
 * turno abierto. Body igual a `POST /api/cash/sales`: `{ items, paymentMethod, paymentDetail? }`.
 */
async function updateSale(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de venta inválido." });
    }

    const body = req.body ?? {};
    const detail = await updateSaleService(id, body);
    return res.json({ ok: true, item: toCashSaleDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * POST /api/cash/sales/:id/reactivate
 * Reactiva una venta anulada de un turno abierto y vuelve a descontar stock.
 */
async function reactivateSale(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de venta inválido." });
    }

    const detail = await reactivateSaleService(id);
    return res.json({ ok: true, item: toCashSaleDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

/**
 * POST /api/cash/sales/:id/void
 * Anula una venta completada de un turno abierto y restituye stock.
 */
async function voidSale(req, res) {
  try {
    const id = parseCashId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de venta inválido." });
    }

    const detail = await voidSaleService(id);
    return res.json({ ok: true, item: toCashSaleDetailDto(detail) });
  } catch (error) {
    return respondCashError(res, error);
  }
}

export {
  closeShift,
  createSale,
  getCurrentShift,
  getSale,
  getShift,
  listShifts,
  openShift,
  reactivateSale,
  updateSale,
  voidSale,
};
