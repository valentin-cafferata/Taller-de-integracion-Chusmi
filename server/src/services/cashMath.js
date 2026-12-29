/**
 * Cálculos puros de la Caja POS: bonificaciones, totales, medios de pago y
 * resumen de turno. No toca base de datos ni EspoCRM.
 */

export const PAYMENT_METHODS = Object.freeze([
  "EFECTIVO",
  "TARJETA_DEBITO",
  "TARJETA_CREDITO",
  "TRANSFERENCIA",
  "QR",
  "COMBINADO",
]);

export const BONIFICATION_TYPES = Object.freeze(["MONTO", "PORCENTAJE"]);

/**
 * Error de validación de los cálculos de caja. El servicio lo traduce a un
 * error HTTP 400 con el mensaje para el usuario.
 */
export class CashMathError extends Error {
  constructor(message) {
    super(message);
    this.name = "CashMathError";
  }
}

/**
 * Redondea un valor monetario a 2 decimales.
 */
export function roundMoney(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Number((Math.round((number + Number.EPSILON) * 100) / 100).toFixed(2));
}

function parseNonNegativeNumber(raw, message) {
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) {
    throw new CashMathError(message);
  }
  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value) || value < 0) {
    throw new CashMathError(message);
  }
  return value;
}

/**
 * Normaliza la bonificación de un ítem.
 *
 * Acepta:
 * - `null` / `undefined` -> sin bonificación.
 * - `{ type: "MONTO", value }` -> monto fijo en pesos (se redondea a 2 decimales).
 * - `{ type: "PORCENTAJE", value }` -> porcentaje entero entre 0 y 100, sin decimales.
 */
export function normalizeBonification(rawBonification) {
  if (rawBonification === undefined || rawBonification === null) return null;

  if (typeof rawBonification !== "object" || Array.isArray(rawBonification)) {
    throw new CashMathError(
      "El descuento debe ser un objeto con 'type' ('MONTO' o 'PORCENTAJE') y 'value'."
    );
  }

  const type = String(rawBonification.type ?? "").trim().toUpperCase();
  if (!BONIFICATION_TYPES.includes(type)) {
    throw new CashMathError("El tipo de descuento debe ser 'MONTO' o 'PORCENTAJE'.");
  }

  const value = parseNonNegativeNumber(
    rawBonification.value,
    "El descuento debe ser un número mayor o igual a 0."
  );

  if (type === "PORCENTAJE") {
    if (!Number.isInteger(value) || value > 100) {
      throw new CashMathError(
        "El porcentaje de descuento debe ser un número entero entre 0 y 100 (sin decimales)."
      );
    }
    return { type, value };
  }

  return { type, value: roundMoney(value) };
}

/**
 * Calcula el bruto, el descuento y el subtotal de una línea del carrito.
 * El precio unitario y la cantidad ya vienen validados por el servicio.
 */
export function calculateLine({ quantity, unitPrice, bonification = null }) {
  const qty = Number(quantity);
  const price = Number(unitPrice);

  if (!Number.isInteger(qty) || qty <= 0) {
    throw new CashMathError("La cantidad debe ser un entero positivo.");
  }
  if (!Number.isFinite(price) || price < 0) {
    throw new CashMathError("El precio unitario debe ser un número mayor o igual a 0.");
  }

  const normalizedBonification = normalizeBonification(bonification);
  const gross = roundMoney(qty * price);

  let discountAmount = 0;
  if (normalizedBonification) {
    if (normalizedBonification.type === "PORCENTAJE") {
      discountAmount = roundMoney((gross * normalizedBonification.value) / 100);
    } else {
      discountAmount = roundMoney(normalizedBonification.value);
    }
  }

  if (discountAmount > gross) {
    throw new CashMathError(
      "El descuento no puede superar el subtotal bruto del ítem."
    );
  }

  return {
    gross,
    bonification: normalizedBonification,
    bonificationAmount: discountAmount,
    subtotal: roundMoney(gross - discountAmount),
  };
}

/**
 * Valida y normaliza el medio de pago contra el total de la venta.
 *
 * - EFECTIVO: `paymentDetail.received` es opcional (por defecto el total);
 *   devuelve `{ received, change }`.
 * - COMBINADO: `paymentDetail.parts` es una lista de al menos dos partes
 *   `{ method, amount }` (sin COMBINADO anidado) cuya suma debe ser el total.
 * - Resto de los medios: no llevan detalle.
 */
export function normalizePayment({ paymentMethod, paymentDetail, total }) {
  const method = String(paymentMethod ?? "").trim().toUpperCase();
  if (!PAYMENT_METHODS.includes(method)) {
    throw new CashMathError(
      `El medio de pago debe ser uno de: ${PAYMENT_METHODS.join(", ")}.`
    );
  }

  const saleTotal = roundMoney(parseNonNegativeNumber(total, "El total de la venta es inválido."));

  if (method === "COMBINADO") {
    const partsRaw = paymentDetail?.parts;
    if (!Array.isArray(partsRaw) || partsRaw.length < 2) {
      throw new CashMathError("El pago combinado requiere al menos dos partes.");
    }

    const parts = partsRaw.map((rawPart, index) => {
      if (!rawPart || typeof rawPart !== "object" || Array.isArray(rawPart)) {
        throw new CashMathError(`La parte ${index + 1} del pago combinado es inválida.`);
      }

      const partMethod = String(rawPart.method ?? "").trim().toUpperCase();
      if (!PAYMENT_METHODS.includes(partMethod) || partMethod === "COMBINADO") {
        throw new CashMathError(
          `La parte ${index + 1} tiene un medio de pago inválido (no se admite COMBINADO dentro de COMBINADO).`
        );
      }

      const rawAmount = rawPart.amount;
      const amount = parseNonNegativeNumber(
        typeof rawAmount === "string" && rawAmount.trim() === "" ? undefined : rawAmount,
        `El monto de la parte ${index + 1} debe ser mayor a 0.`
      );
      if (amount <= 0) {
        throw new CashMathError(`El monto de la parte ${index + 1} debe ser mayor a 0.`);
      }

      return { method: partMethod, amount: roundMoney(amount) };
    });

    const partsSum = roundMoney(parts.reduce((accumulator, part) => accumulator + part.amount, 0));
    if (partsSum !== saleTotal) {
      throw new CashMathError(
        `La suma de las partes del pago combinado (${partsSum.toFixed(2)}) debe coincidir con el total (${saleTotal.toFixed(2)}).`
      );
    }

    return { paymentMethod: method, paymentDetail: { parts } };
  }

  if (method === "EFECTIVO") {
    const rawReceived = paymentDetail?.received;
    const received =
      rawReceived === undefined || rawReceived === null || rawReceived === ""
        ? saleTotal
        : roundMoney(
            parseNonNegativeNumber(
              typeof rawReceived === "string" && rawReceived.trim() === "" ? undefined : rawReceived,
              "El monto recibido debe ser un número mayor o igual a 0."
            )
          );

    if (received + 0.005 < saleTotal) {
      throw new CashMathError(
        `El monto recibido (${received.toFixed(2)}) es insuficiente para cubrir el total (${saleTotal.toFixed(2)}).`
      );
    }

    return {
      paymentMethod: method,
      paymentDetail: {
        received,
        change: roundMoney(received - saleTotal),
      },
    };
  }

  return { paymentMethod: method, paymentDetail: null };
}

/**
 * Resume las ventas de un turno.
 *
 * Input: `[{ status, paymentMethod, total, paymentDetail }]`.
 * - Las ventas `ANULADA` no suman a totales ni efectivo; solo cuentan en `voidedCount`.
 * - `byPaymentMethod` separa las partes de `COMBINADO` en su medio real.
 */
export function calculateShiftSummary(sales = []) {
  const byPaymentMethod = Object.fromEntries(PAYMENT_METHODS.map((method) => [method, 0]));

  let salesCount = 0;
  let voidedCount = 0;
  let totalAmount = 0;
  let cashTotal = 0;

  for (const sale of sales) {
    if (!sale || sale.status !== "COMPLETADA") {
      if (sale?.status === "ANULADA") voidedCount += 1;
      continue;
    }

    salesCount += 1;
    const total = roundMoney(sale.total);
    totalAmount = roundMoney(totalAmount + total);

    if (sale.paymentMethod === "COMBINADO") {
      const parts = Array.isArray(sale.paymentDetail?.parts) ? sale.paymentDetail.parts : [];
      for (const part of parts) {
        const method = String(part?.method ?? "").trim().toUpperCase();
        const amount = roundMoney(part?.amount);
        if (!Object.prototype.hasOwnProperty.call(byPaymentMethod, method)) continue;
        byPaymentMethod[method] = roundMoney(byPaymentMethod[method] + amount);
        if (method === "EFECTIVO") {
          cashTotal = roundMoney(cashTotal + amount);
        }
      }
      continue;
    }

    if (Object.prototype.hasOwnProperty.call(byPaymentMethod, sale.paymentMethod)) {
      byPaymentMethod[sale.paymentMethod] = roundMoney(
        byPaymentMethod[sale.paymentMethod] + total
      );
    }
    if (sale.paymentMethod === "EFECTIVO") {
      cashTotal = roundMoney(cashTotal + total);
    }
  }

  return {
    salesCount,
    voidedCount,
    totalAmount,
    cashTotal,
    byPaymentMethod,
  };
}

/**
 * Monto teórico al cierre del turno: monto inicial + efectivo de ventas
 * completadas (incluye la parte en efectivo de los pagos combinados).
 */
export function calculateTheoreticalCash(initialAmount, sales = []) {
  const initial = roundMoney(initialAmount);
  const summary = calculateShiftSummary(sales);
  return roundMoney(initial + summary.cashTotal);
}

/**
 * Delta de stock por producto al modificar los ítems de una venta existente.
 * Input: listas `[{ productId, quantity }]`. Devuelve `Map<productId, delta>`
 * donde delta > 0 restituye stock (se vendió de menos) y delta < 0 descuenta
 * stock adicional (se vendió de más).
 */
export function calculateSaleStockDeltas(previousItems = [], nextItems = []) {
  const totals = new Map();

  for (const item of previousItems) {
    const productId = item?.productId;
    const quantity = Number(item?.quantity);
    if (!productId || !Number.isFinite(quantity)) continue;
    totals.set(productId, (totals.get(productId) ?? 0) + quantity);
  }

  for (const item of nextItems) {
    const productId = item?.productId;
    const quantity = Number(item?.quantity);
    if (!productId || !Number.isFinite(quantity)) continue;
    totals.set(productId, (totals.get(productId) ?? 0) - quantity);
  }

  const deltas = new Map();
  for (const [productId, delta] of totals) {
    if (delta !== 0) deltas.set(productId, delta);
  }
  return deltas;
}
