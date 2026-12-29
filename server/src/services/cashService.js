import { pool } from "../database/db.js";
import { updateEspoRecord } from "./espocrmClient.js";
import { enqueue, refreshOriginSyncFlag } from "./syncQueueService.js";
import {
  calculateLine,
  calculateSaleStockDeltas,
  calculateShiftSummary,
  calculateTheoreticalCash,
  CashMathError,
  normalizeBonification,
  normalizePayment,
  roundMoney,
} from "./cashMath.js";

const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;
const MAX_CASHIER_LEN = 120;
const MAX_MONEY = 999_999_999.99;

const SHIFT_SELECT = `
  SELECT id_turno, usuario_cajero, fecha_apertura, fecha_cierre,
         monto_inicial, monto_final_teorico, monto_final_real, estado
  FROM TurnoCaja
`;

const SALE_SELECT = `
  SELECT v.id_venta, v.id_turno, v.fecha_hora, v.medio_pago, v.detalle_pago,
         v.monto_total, v.estado, v.sincronizado_crm, v.id_crm,
         (SELECT COUNT(*) FROM DetalleVenta d WHERE d.id_venta = v.id_venta) AS items_count
  FROM VentaPOS v
`;

/**
 * Error de negocio de la Caja POS con status HTTP asociado.
 */
export class CashError extends Error {
  constructor(httpStatus, message) {
    super(message);
    this.name = "CashError";
    this.httpStatus = httpStatus;
  }
}

function parseJsonColumn(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

function toSaleSummaryInput(row) {
  return {
    status: row.estado,
    paymentMethod: row.medio_pago,
    total: Number(row.monto_total) || 0,
    paymentDetail: parseJsonColumn(row.detalle_pago),
  };
}

function parseCashierName(raw) {
  if (typeof raw !== "string") {
    throw new CashError(400, "El nombre del cajero es obligatorio.");
  }
  const name = raw.trim();
  if (name.length === 0) {
    throw new CashError(400, "El nombre del cajero es obligatorio.");
  }
  if (name.length > MAX_CASHIER_LEN) {
    throw new CashError(
      400,
      `El nombre del cajero no puede superar los ${MAX_CASHIER_LEN} caracteres.`
    );
  }
  return name;
}

function parseMoneyField(raw, field, { required = true, defaultValue = 0 } = {}) {
  const isEmpty =
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "");

  if (isEmpty) {
    if (!required) return roundMoney(defaultValue);
    throw new CashError(400, `El campo '${field}' es obligatorio.`);
  }

  const value = typeof raw === "number" ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value) || value < 0) {
    throw new CashError(400, `El campo '${field}' debe ser un número mayor o igual a 0.`);
  }
  if (value > MAX_MONEY) {
    throw new CashError(400, `El campo '${field}' es demasiado grande.`);
  }
  return roundMoney(value);
}

function parseItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
    throw new CashError(400, `La venta debe tener entre 1 y ${MAX_ITEMS} ítems.`);
  }

  return rawItems.map((raw, index) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new CashError(
        400,
        `El ítem ${index + 1} debe ser un objeto con 'productId', 'quantity' y 'bonification' opcional.`
      );
    }

    const productId = typeof raw.productId === "string" ? raw.productId.trim() : "";
    if (!productId || productId.length > 36) {
      throw new CashError(400, `El ítem ${index + 1} debe tener un 'productId' válido.`);
    }

    const quantity =
      typeof raw.quantity === "number"
        ? raw.quantity
        : Number(String(raw.quantity ?? "").trim());
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
      throw new CashError(
        400,
        `La cantidad del ítem ${index + 1} debe ser un entero positivo.`
      );
    }

    let bonification = null;
    try {
      bonification = normalizeBonification(raw.bonification);
    } catch (error) {
      if (error instanceof CashMathError) {
        throw new CashError(400, `Ítem ${index + 1}: ${error.message}`);
      }
      throw error;
    }

    return { productId, quantity, bonification };
  });
}

/**
 * Aplica un cambio de stock en `ProductoCache` y en EspoCRM vía API REST.
 *
 * Resiliencia offline: si EspoCRM falla, en vez de abortar la venta/anulación
 * se encola un trabajo `VENTA_POS / ACTUALIZAR_STOCK` por producto con el stock
 * objetivo absoluto (`newStock`), dentro de la misma transacción local. Una vez
 * caído Espo en esta pasada no se insiste con los demás productos (se encolan
 * todos) para no sumar timeouts.
 *
 * Registra cada producto ya actualizado en Espo en `applied` para poder revertir
 * si falla un paso posterior de la transacción. Al terminar recalcula
 * `VentaPOS.sincronizado_crm` según si quedan trabajos pendientes.
 */
async function applyStockDeltas(conn, productsById, deltasByProduct, applied, { saleId } = {}) {
  // El stock objetivo es absoluto: si esta venta ya tenía trabajos pendientes
  // (por ejemplo, una venta creada offline que ahora se anula), los nuevos
  // valores los reemplazan. Se descartan antes de aplicar/encolar los actuales.
  if (saleId !== undefined) {
    await conn.execute(
      `DELETE FROM ColaSincronizacion
       WHERE entidad = 'VENTA_POS'
         AND id_referencia = ?
         AND operacion = 'ACTUALIZAR_STOCK'
         AND estado = 'PENDIENTE'`,
      [String(saleId)]
    );
  }

  let espoDown = false;

  for (const [productId, delta] of deltasByProduct) {
    const product = productsById.get(productId);
    const previousStock = Number(product.stock_actual) || 0;
    const newStock = previousStock + delta;

    if (!espoDown) {
      try {
        await updateEspoRecord("CProduct", productId, { currentStock: newStock });
        applied.push({ productId, previousStock });
      } catch (error) {
        espoDown = true;
        console.warn(
          `[Cash] EspoCRM no disponible al actualizar stock de "${product.nombre}"; ` +
            `se encola la sincronización (${error?.message ?? error})`
        );
      }
    }

    if (espoDown) {
      if (!saleId) {
        throw new CashError(
          502,
          `No se pudo actualizar el stock en EspoCRM para "${product.nombre}" y no hay venta para encolar el reintento.`
        );
      }

      await enqueue(conn, {
        entity: "VENTA_POS",
        referenceId: String(saleId),
        operation: "ACTUALIZAR_STOCK",
        payload: {
          productId,
          currentStock: newStock,
          productName: product.nombre ?? null,
          saleId,
        },
      });
    }

    await conn.execute(
      `UPDATE ProductoCache
       SET stock_actual = ?, ultima_sincronizacion = NOW()
       WHERE id_producto = ?`,
      [newStock, productId]
    );
  }

  if (saleId !== undefined) {
    await refreshOriginSyncFlag(conn, "VENTA_POS", String(saleId));
  }
}

/**
 * Revierte en EspoCRM el stock de los productos ya actualizados cuando falla
 * el resto de la operación. Best-effort: si una reversión falla, se registra
 * el error para no ocultar la causa original.
 */
async function restoreStockDeltas(applied) {
  for (const done of [...applied].reverse()) {
    try {
      await updateEspoRecord("CProduct", done.productId, {
        currentStock: done.previousStock,
      });
    } catch (restoreError) {
      console.warn(
        `[Cash] No se pudo revertir el stock en EspoCRM para ${done.productId}: ${
          restoreError?.message ?? restoreError
        }`
      );
    }
  }
}

function buildShiftDetail(shiftRow, salesRows) {
  return {
    shiftRow,
    summary: calculateShiftSummary(salesRows.map(toSaleSummaryInput)),
    salesRows,
  };
}

async function loadShiftDetail(executor, id) {
  const [shiftRows] = await executor.query(
    `${SHIFT_SELECT} WHERE id_turno = ? LIMIT 1`,
    [id]
  );
  if (shiftRows.length === 0) return null;

  const [salesRows] = await executor.query(
    `${SALE_SELECT} WHERE v.id_turno = ? ORDER BY v.fecha_hora DESC, v.id_venta DESC`,
    [id]
  );

  return buildShiftDetail(shiftRows[0], salesRows);
}

async function loadSaleDetail(executor, id) {
  const [saleRows] = await executor.query(
    `${SALE_SELECT} WHERE v.id_venta = ? LIMIT 1`,
    [id]
  );
  if (saleRows.length === 0) return null;

  const [itemsRows] = await executor.query(
    `SELECT d.id_detalle_venta, d.id_producto, p.nombre AS producto_nombre,
            p.codigo_ean13 AS producto_ean13,
            d.cantidad, d.precio_unitario, d.bonificacion
     FROM DetalleVenta d
     LEFT JOIN ProductoCache p ON p.id_producto = d.id_producto
     WHERE d.id_venta = ?
     ORDER BY d.id_detalle_venta ASC`,
    [id]
  );

  return { saleRow: saleRows[0], itemsRows };
}

/**
 * Turno abierto actual (`null` si no hay ninguno) con resumen de ventas.
 */
export async function getCurrentShift() {
  const [shiftRows] = await pool.query(
    `${SHIFT_SELECT}
     WHERE estado = 'ABIERTO'
     ORDER BY fecha_apertura DESC, id_turno DESC
     LIMIT 1`
  );
  if (shiftRows.length === 0) return null;
  return loadShiftDetail(pool, shiftRows[0].id_turno);
}

/**
 * Lista los últimos turnos (abiertos y cerrados) con su resumen.
 */
export async function listShifts() {
  const [shiftRows] = await pool.query(
    `${SHIFT_SELECT}
     ORDER BY fecha_apertura DESC, id_turno DESC
     LIMIT 50`
  );

  const details = [];
  for (const shiftRow of shiftRows) {
    const [salesRows] = await pool.query(
      `${SALE_SELECT} WHERE v.id_turno = ? ORDER BY v.fecha_hora DESC, v.id_venta DESC`,
      [shiftRow.id_turno]
    );
    details.push(buildShiftDetail(shiftRow, salesRows));
  }
  return details;
}

/**
 * Detalle completo de un turno (resumen + ventas). `null` si no existe.
 */
export async function getShiftDetail(id) {
  return loadShiftDetail(pool, id);
}

/**
 * Abre un turno de caja. Solo puede haber un turno `ABIERTO` a la vez.
 */
export async function openShift({ cashierName, initialAmount } = {}) {
  const name = parseCashierName(cashierName);
  const initial = parseMoneyField(initialAmount, "initialAmount", {
    required: false,
    defaultValue: 0,
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [openRows] = await conn.query(
      `SELECT id_turno
       FROM TurnoCaja
       WHERE estado = 'ABIERTO'
       ORDER BY fecha_apertura DESC, id_turno DESC
       LIMIT 1
       FOR UPDATE`
    );
    if (openRows.length > 0) {
      throw new CashError(
        409,
        `Ya hay un turno de caja abierto (#${openRows[0].id_turno}). Cerralo antes de abrir otro.`
      );
    }

    const [result] = await conn.execute(
      `INSERT INTO TurnoCaja (usuario_cajero, monto_inicial, estado)
       VALUES (?, ?, 'ABIERTO')`,
      [name, initial]
    );

    await conn.commit();
    return await loadShiftDetail(pool, result.insertId);
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Cierra un turno abierto: calcula el teórico en el servidor (monto inicial +
 * efectivo de ventas completadas, incluyendo la parte en efectivo de pagos
 * combinados), guarda el real contado y devuelve el arqueo.
 */
export async function closeShift(id, { finalRealAmount } = {}) {
  const real = parseMoneyField(finalRealAmount, "finalRealAmount");

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [shiftRows] = await conn.query(
      `${SHIFT_SELECT} WHERE id_turno = ? FOR UPDATE`,
      [id]
    );
    if (shiftRows.length === 0) {
      throw new CashError(404, "Turno de caja no encontrado.");
    }

    const shift = shiftRows[0];
    if (shift.estado !== "ABIERTO") {
      throw new CashError(409, "Solo se pueden cerrar turnos abiertos.");
    }

    const [salesRows] = await conn.query(
      `${SALE_SELECT} WHERE v.id_turno = ? ORDER BY v.fecha_hora DESC, v.id_venta DESC`,
      [id]
    );
    const summaryInputs = salesRows.map(toSaleSummaryInput);
    const theoretical = calculateTheoreticalCash(
      Number(shift.monto_inicial) || 0,
      summaryInputs
    );

    await conn.execute(
      `UPDATE TurnoCaja
       SET estado = 'CERRADO',
           fecha_cierre = NOW(),
           monto_final_teorico = ?,
           monto_final_real = ?
       WHERE id_turno = ?`,
      [theoretical, real, id]
    );

    await conn.commit();
    return await loadShiftDetail(pool, id);
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Registra una venta en el turno abierto:
 * - valida ítems, bonificaciones, stock y medio de pago en el servidor;
 * - toma precios de `ProductoCache` (nunca del cliente);
 * - inserta `VentaPOS` + `DetalleVenta` en la misma transacción;
 * - descuenta stock en `ProductoCache` y en `CProduct` vía API REST de EspoCRM;
 * - si EspoCRM falla, la venta se completa igual y el stock objetivo se encola
 *   en `ColaSincronizacion` (`VENTA_POS / ACTUALIZAR_STOCK`) para reintentar en
 *   segundo plano; si falla un paso local posterior, revierte Espo y la transacción.
 */
export async function createSale(payload = {}) {
  const rawItems = payload?.items;
  const normalizedItems = parseItems(rawItems);

  let requestedShiftId = null;
  if (
    payload?.shiftId !== undefined &&
    payload?.shiftId !== null &&
    payload?.shiftId !== ""
  ) {
    const parsedShiftId = Number(payload.shiftId);
    if (!Number.isInteger(parsedShiftId) || parsedShiftId <= 0) {
      throw new CashError(400, "El campo 'shiftId' debe ser un entero positivo.");
    }
    requestedShiftId = parsedShiftId;
  }

  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [openRows] = await conn.query(
      `${SHIFT_SELECT}
       WHERE estado = 'ABIERTO'
       ORDER BY fecha_apertura DESC, id_turno DESC
       LIMIT 1
       FOR UPDATE`
    );
    if (openRows.length === 0) {
      throw new CashError(
        409,
        "No hay un turno de caja abierto. Abrí la caja antes de vender."
      );
    }

    const shift = openRows[0];
    if (requestedShiftId !== null && requestedShiftId !== shift.id_turno) {
      throw new CashError(
        409,
        `El turno #${requestedShiftId} no es el turno abierto actual (#${shift.id_turno}).`
      );
    }

    const productIds = [...new Set(normalizedItems.map((item) => item.productId))];
    const placeholders = productIds.map(() => "?").join(", ");
    const [productRows] = await conn.query(
      `SELECT id_producto, nombre, precio_venta, stock_actual, activo
       FROM ProductoCache
       WHERE id_producto IN (${placeholders})
       ORDER BY id_producto
       FOR UPDATE`,
      productIds
    );
    const productsById = new Map(
      productRows.map((row) => [row.id_producto, row])
    );

    const lines = normalizedItems.map((item) => {
      const product = productsById.get(item.productId);
      if (!product || !product.activo) {
        throw new CashError(400, `Producto inválido o inactivo: ${item.productId}.`);
      }

      const unitPrice = Number(product.precio_venta) || 0;
      let calculated;
      try {
        calculated = calculateLine({
          quantity: item.quantity,
          unitPrice,
          bonification: item.bonification,
        });
      } catch (error) {
        if (error instanceof CashMathError) {
          throw new CashError(400, `"${product.nombre}": ${error.message}`);
        }
        throw error;
      }

      return {
        productId: item.productId,
        productName: product.nombre,
        quantity: item.quantity,
        unitPrice: roundMoney(unitPrice),
        bonificationAmount: calculated.bonificationAmount,
        subtotal: calculated.subtotal,
      };
    });

    const quantitiesByProduct = new Map();
    for (const line of lines) {
      quantitiesByProduct.set(
        line.productId,
        (quantitiesByProduct.get(line.productId) ?? 0) + line.quantity
      );
    }

    for (const [productId, quantity] of quantitiesByProduct) {
      const product = productsById.get(productId);
      const stock = Number(product?.stock_actual) || 0;
      if (!product || stock < quantity) {
        throw new CashError(
          409,
          `Stock insuficiente para "${product?.nombre ?? productId}" (disponible ${stock}, solicitado ${quantity}).`
        );
      }
    }

    const total = roundMoney(
      lines.reduce((accumulator, line) => accumulator + line.subtotal, 0)
    );
    if (total > MAX_MONEY) {
      throw new CashError(400, "El total de la venta supera el máximo permitido.");
    }

    let payment;
    try {
      payment = normalizePayment({
        paymentMethod: payload?.paymentMethod,
        paymentDetail: payload?.paymentDetail,
        total,
      });
    } catch (error) {
      if (error instanceof CashMathError) {
        throw new CashError(400, error.message);
      }
      throw error;
    }

    const [saleResult] = await conn.execute(
      `INSERT INTO VentaPOS
         (id_turno, medio_pago, detalle_pago, monto_total, estado, sincronizado_crm)
       VALUES (?, ?, ?, ?, 'COMPLETADA', FALSE)`,
      [
        shift.id_turno,
        payment.paymentMethod,
        payment.paymentDetail ? JSON.stringify(payment.paymentDetail) : null,
        total,
      ]
    );
    const saleId = saleResult.insertId;

    for (const line of lines) {
      await conn.execute(
        `INSERT INTO DetalleVenta
           (id_venta, id_producto, cantidad, precio_unitario, bonificacion)
         VALUES (?, ?, ?, ?, ?)`,
        [
          saleId,
          line.productId,
          line.quantity,
          line.unitPrice,
          line.bonificationAmount,
        ]
      );
    }

    const stockDeltas = new Map(
      [...quantitiesByProduct].map(([productId, quantity]) => [productId, -quantity])
    );
    await applyStockDeltas(conn, productsById, stockDeltas, espoUpdates, { saleId });

    await conn.commit();
    espoUpdates = [];
    return await loadSaleDetail(pool, saleId);
  } catch (error) {
    if (espoUpdates.length > 0) {
      await restoreStockDeltas(espoUpdates);
    }
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Detalle de una venta con sus ítems. `null` si no existe.
 */
export async function getSaleDetail(id) {
  return loadSaleDetail(pool, id);
}

/**
 * Modifica los ítems/cantidades/descuentos y el pago de una venta `COMPLETADA`
 * de un turno `ABIERTO`:
 * - recalcula precios con `ProductoCache` (nunca con los del cliente);
 * - ajusta stock en `CProduct` vía API REST y en `ProductoCache` solo por la
 *   diferencia contra el detalle anterior; si EspoCRM falla, encola el stock
 *   objetivo en `ColaSincronizacion` y la modificación se completa igual;
 * - reemplaza `DetalleVenta` y actualiza `VentaPOS` (medio/detalle de pago y total).
 */
export async function updateSale(id, payload = {}) {
  const normalizedItems = parseItems(payload?.items);

  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [saleRows] = await conn.query(
      `SELECT id_venta, id_turno, medio_pago, detalle_pago, estado
       FROM VentaPOS
       WHERE id_venta = ?
       FOR UPDATE`,
      [id]
    );
    if (saleRows.length === 0) {
      throw new CashError(404, "Venta no encontrada.");
    }
    const sale = saleRows[0];
    if (sale.estado !== "COMPLETADA") {
      throw new CashError(409, "Solo se pueden modificar ventas completadas.");
    }

    const [shiftRows] = await conn.query(
      `${SHIFT_SELECT} WHERE id_turno = ? FOR UPDATE`,
      [sale.id_turno]
    );
    if (shiftRows.length === 0) {
      throw new CashError(404, "Turno de la venta no encontrado.");
    }
    if (shiftRows[0].estado !== "ABIERTO") {
      throw new CashError(
        409,
        "Solo se pueden modificar ventas de un turno abierto."
      );
    }

    const [oldItemRows] = await conn.query(
      `SELECT id_producto, SUM(cantidad) AS cantidad
       FROM DetalleVenta
       WHERE id_venta = ?
       GROUP BY id_producto`,
      [id]
    );
    if (oldItemRows.length === 0) {
      throw new CashError(409, "La venta no tiene ítems para modificar.");
    }

    const oldQuantities = new Map(
      oldItemRows.map((row) => [row.id_producto, Number(row.cantidad) || 0])
    );
    const productIds = [
      ...new Set([
        ...oldQuantities.keys(),
        ...normalizedItems.map((item) => item.productId),
      ]),
    ];
    const placeholders = productIds.map(() => "?").join(", ");
    const [productRows] = await conn.query(
      `SELECT id_producto, nombre, precio_venta, stock_actual, activo
       FROM ProductoCache
       WHERE id_producto IN (${placeholders})
       ORDER BY id_producto
       FOR UPDATE`,
      productIds
    );
    const productsById = new Map(
      productRows.map((row) => [row.id_producto, row])
    );

    for (const productId of oldQuantities.keys()) {
      if (!productsById.has(productId)) {
        throw new CashError(
          409,
          `Producto de la venta no encontrado en la caché local: ${productId}.`
        );
      }
    }

    const lines = normalizedItems.map((item) => {
      const product = productsById.get(item.productId);
      if (!product || !product.activo) {
        throw new CashError(400, `Producto inválido o inactivo: ${item.productId}.`);
      }

      const unitPrice = Number(product.precio_venta) || 0;
      let calculated;
      try {
        calculated = calculateLine({
          quantity: item.quantity,
          unitPrice,
          bonification: item.bonification,
        });
      } catch (error) {
        if (error instanceof CashMathError) {
          throw new CashError(400, `"${product.nombre}": ${error.message}`);
        }
        throw error;
      }

      return {
        productId: item.productId,
        productName: product.nombre,
        quantity: item.quantity,
        unitPrice: roundMoney(unitPrice),
        bonificationAmount: calculated.bonificationAmount,
        subtotal: calculated.subtotal,
      };
    });

    const newQuantities = new Map();
    for (const line of lines) {
      newQuantities.set(
        line.productId,
        (newQuantities.get(line.productId) ?? 0) + line.quantity
      );
    }

    const total = roundMoney(
      lines.reduce((accumulator, line) => accumulator + line.subtotal, 0)
    );
    if (total > MAX_MONEY) {
      throw new CashError(400, "El total de la venta supera el máximo permitido.");
    }

    const paymentMethod =
      payload?.paymentMethod !== undefined
        ? payload.paymentMethod
        : sale.medio_pago;
    const paymentDetail =
      payload?.paymentDetail !== undefined
        ? payload.paymentDetail
        : parseJsonColumn(sale.detalle_pago);

    let payment;
    try {
      payment = normalizePayment({
        paymentMethod,
        paymentDetail,
        total,
      });
    } catch (error) {
      if (error instanceof CashMathError) {
        throw new CashError(400, error.message);
      }
      throw error;
    }

    const stockDeltas = calculateSaleStockDeltas(
      [...oldQuantities].map(([productId, quantity]) => ({ productId, quantity })),
      [...newQuantities].map(([productId, quantity]) => ({ productId, quantity }))
    );

    for (const [productId, delta] of stockDeltas) {
      if (delta < 0) {
        const product = productsById.get(productId);
        const stock = Number(product?.stock_actual) || 0;
        if (stock + delta < 0) {
          throw new CashError(
            409,
            `Stock insuficiente para "${product?.nombre ?? productId}" (disponible ${stock}, adicional requerido ${Math.abs(delta)}).`
          );
        }
      }
    }

    await applyStockDeltas(conn, productsById, stockDeltas, espoUpdates, {
      saleId: id,
    });

    await conn.execute("DELETE FROM DetalleVenta WHERE id_venta = ?", [id]);
    for (const line of lines) {
      await conn.execute(
        `INSERT INTO DetalleVenta
           (id_venta, id_producto, cantidad, precio_unitario, bonificacion)
         VALUES (?, ?, ?, ?, ?)`,
        [
          id,
          line.productId,
          line.quantity,
          line.unitPrice,
          line.bonificationAmount,
        ]
      );
    }

    await conn.execute(
      `UPDATE VentaPOS
       SET medio_pago = ?, detalle_pago = ?, monto_total = ?
       WHERE id_venta = ?`,
      [
        payment.paymentMethod,
        payment.paymentDetail ? JSON.stringify(payment.paymentDetail) : null,
        total,
        id,
      ]
    );

    await conn.commit();
    espoUpdates = [];
    return await loadSaleDetail(pool, id);
  } catch (error) {
    if (espoUpdates.length > 0) {
      await restoreStockDeltas(espoUpdates);
    }
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Anula una venta `COMPLETADA` de un turno `ABIERTO`: restituye stock en
 * `ProductoCache` y en EspoCRM vía API REST, y marca la venta `ANULADA`
 * conservándola para auditoría. Si EspoCRM falla, la anulación se completa
 * igual y el stock objetivo se encola en `ColaSincronizacion`.
 * Ventas de turnos cerrados -> 409.
 */
export async function voidSale(id) {
  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [saleRows] = await conn.query(
      `SELECT id_venta, id_turno, estado
       FROM VentaPOS
       WHERE id_venta = ?
       FOR UPDATE`,
      [id]
    );
    if (saleRows.length === 0) {
      throw new CashError(404, "Venta no encontrada.");
    }

    const sale = saleRows[0];
    if (sale.estado !== "COMPLETADA") {
      throw new CashError(409, "Solo se pueden anular ventas completadas.");
    }

    const [shiftRows] = await conn.query(
      `${SHIFT_SELECT} WHERE id_turno = ? FOR UPDATE`,
      [sale.id_turno]
    );
    if (shiftRows.length === 0) {
      throw new CashError(404, "Turno de la venta no encontrado.");
    }
    if (shiftRows[0].estado !== "ABIERTO") {
      throw new CashError(
        409,
        "Solo se pueden anular ventas de un turno abierto."
      );
    }

    const [itemRows] = await conn.query(
      `SELECT id_producto, SUM(cantidad) AS cantidad
       FROM DetalleVenta
       WHERE id_venta = ?
       GROUP BY id_producto`,
      [id]
    );
    if (itemRows.length === 0) {
      throw new CashError(409, "La venta no tiene ítems para restituir.");
    }

    const productIds = itemRows.map((row) => row.id_producto);
    const placeholders = productIds.map(() => "?").join(", ");
    const [productRows] = await conn.query(
      `SELECT id_producto, nombre, precio_venta, stock_actual, activo
       FROM ProductoCache
       WHERE id_producto IN (${placeholders})
       ORDER BY id_producto
       FOR UPDATE`,
      productIds
    );
    const productsById = new Map(
      productRows.map((row) => [row.id_producto, row])
    );

    const stockDeltas = new Map();
    for (const row of itemRows) {
      const product = productsById.get(row.id_producto);
      if (!product) {
        throw new CashError(
          409,
          `Producto de la venta no encontrado en la caché local: ${row.id_producto}.`
        );
      }
      const quantity = Number(row.cantidad);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new CashError(409, "La venta tiene cantidades inválidas para restituir.");
      }
      stockDeltas.set(row.id_producto, quantity);
    }

    await applyStockDeltas(conn, productsById, stockDeltas, espoUpdates, {
      saleId: sale.id_venta,
    });
    await conn.execute(
      "UPDATE VentaPOS SET estado = 'ANULADA' WHERE id_venta = ?",
      [id]
    );

    await conn.commit();
    espoUpdates = [];
    return await loadSaleDetail(pool, id);
  } catch (error) {
    if (espoUpdates.length > 0) {
      await restoreStockDeltas(espoUpdates);
    }
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Reactiva una venta `ANULADA` de un turno `ABIERTO`: vuelve a `COMPLETADA`
 * descontando nuevamente el stock en `CProduct` vía API REST y en
 * `ProductoCache` dentro de la transacción. Si no hay stock suficiente -> 409;
 * si EspoCRM falla, encola el stock objetivo en `ColaSincronizacion` y la
 * reactivación se completa igual.
 */
export async function reactivateSale(id) {
  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [saleRows] = await conn.query(
      `SELECT id_venta, id_turno, estado
       FROM VentaPOS
       WHERE id_venta = ?
       FOR UPDATE`,
      [id]
    );
    if (saleRows.length === 0) {
      throw new CashError(404, "Venta no encontrada.");
    }

    const sale = saleRows[0];
    if (sale.estado !== "ANULADA") {
      throw new CashError(409, "Solo se pueden reactivar ventas anuladas.");
    }

    const [shiftRows] = await conn.query(
      `${SHIFT_SELECT} WHERE id_turno = ? FOR UPDATE`,
      [sale.id_turno]
    );
    if (shiftRows.length === 0) {
      throw new CashError(404, "Turno de la venta no encontrado.");
    }
    if (shiftRows[0].estado !== "ABIERTO") {
      throw new CashError(
        409,
        "Solo se pueden reactivar ventas de un turno abierto."
      );
    }

    const [itemRows] = await conn.query(
      `SELECT id_producto, SUM(cantidad) AS cantidad
       FROM DetalleVenta
       WHERE id_venta = ?
       GROUP BY id_producto`,
      [id]
    );
    if (itemRows.length === 0) {
      throw new CashError(409, "La venta no tiene ítems para reactivar.");
    }

    const productIds = itemRows.map((row) => row.id_producto);
    const placeholders = productIds.map(() => "?").join(", ");
    const [productRows] = await conn.query(
      `SELECT id_producto, nombre, precio_venta, stock_actual, activo
       FROM ProductoCache
       WHERE id_producto IN (${placeholders})
       ORDER BY id_producto
       FOR UPDATE`,
      productIds
    );
    const productsById = new Map(
      productRows.map((row) => [row.id_producto, row])
    );

    const stockDeltas = new Map();
    for (const row of itemRows) {
      const product = productsById.get(row.id_producto);
      if (!product) {
        throw new CashError(
          409,
          `Producto de la venta no encontrado en la caché local: ${row.id_producto}.`
        );
      }
      const quantity = Number(row.cantidad);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        throw new CashError(409, "La venta tiene cantidades inválidas para reactivar.");
      }
      const stock = Number(product.stock_actual) || 0;
      if (stock < quantity) {
        throw new CashError(
          409,
          `Stock insuficiente para "${product.nombre}" (disponible ${stock}, necesario ${quantity}).`
        );
      }
      stockDeltas.set(row.id_producto, -quantity);
    }

    await applyStockDeltas(conn, productsById, stockDeltas, espoUpdates, {
      saleId: id,
    });
    await conn.execute(
      "UPDATE VentaPOS SET estado = 'COMPLETADA' WHERE id_venta = ?",
      [id]
    );

    await conn.commit();
    espoUpdates = [];
    return await loadSaleDetail(pool, id);
  } catch (error) {
    if (espoUpdates.length > 0) {
      await restoreStockDeltas(espoUpdates);
    }
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}
