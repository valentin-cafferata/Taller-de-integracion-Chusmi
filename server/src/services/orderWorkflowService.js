import { pool, query } from "../database/db.js";
import { updateEspoRecord } from "./espocrmClient.js";

const EDITABLE_STATUS = "REVISION_MANUAL";
const MAX_ITEMS = 100;
const MAX_QUANTITY = 1_000_000;
const MAX_DETECTED_TEXT_LEN = 255;
const MAX_NOTES_LEN = 500;

const ORDER_SUMMARY_SELECT = `
  SELECT p.id_pedido, p.id_contacto,
         c.nombre AS contacto_nombre, c.telefono_wa AS contacto_telefono_wa,
         p.tipo_orden, p.estado, p.monto_total, p.observaciones,
         p.sincronizado_crm, p.id_crm,
         p.fecha_creacion, p.fecha_actualizacion,
         (SELECT COUNT(*) FROM DetallePedido d WHERE d.id_pedido = p.id_pedido) AS items_count
  FROM Pedido p
  LEFT JOIN ContactoCache c ON c.id_contacto = p.id_contacto
`;

/**
 * Error de negocio del flujo de pedidos con status HTTP asociado.
 */
export class OrderError extends Error {
  constructor(httpStatus, message) {
    super(message);
    this.name = "OrderError";
    this.httpStatus = httpStatus;
  }
}

function truncate(value, maxLength) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

function calculateTotal(items) {
  const total = items.reduce(
    (accumulator, item) => accumulator + item.quantity * item.unitPrice,
    0
  );
  return Number(total.toFixed(2));
}

async function loadProductsByIds(executor, productIds, { lock = false } = {}) {
  const uniqueIds = [...new Set(productIds)];
  if (uniqueIds.length === 0) return new Map();

  const placeholders = uniqueIds.map(() => "?").join(", ");
  const [rows] = await executor.query(
    `SELECT id_producto, nombre, precio_venta, stock_actual, activo
     FROM ProductoCache
     WHERE id_producto IN (${placeholders})${lock ? " FOR UPDATE" : ""}`,
    uniqueIds
  );

  return new Map(rows.map((row) => [row.id_producto, row]));
}

/**
 * Valida ítems recibidos por la API (`[{ productId, quantity, detectedText? }]`)
 * y los resuelve contra `ProductoCache` activo. El precio siempre sale de la BD.
 */
async function resolveSuppliedItems(conn, rawItems, { lockProducts = false } = {}) {
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
    throw new OrderError(400, `El pedido debe tener entre 1 y ${MAX_ITEMS} ítems.`);
  }

  const normalized = [];

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") {
      throw new OrderError(400, "Cada ítem debe ser un objeto con 'productId' y 'quantity'.");
    }

    const productId = typeof raw.productId === "string" ? raw.productId.trim() : "";
    if (!productId || productId.length > 36) {
      throw new OrderError(400, "Cada ítem debe tener un 'productId' válido.");
    }

    const quantity =
      typeof raw.quantity === "number"
        ? raw.quantity
        : Number(String(raw.quantity ?? "").trim());
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QUANTITY) {
      throw new OrderError(400, "La cantidad de cada ítem debe ser un entero positivo.");
    }

    if (
      raw.detectedText !== undefined &&
      raw.detectedText !== null &&
      typeof raw.detectedText !== "string"
    ) {
      throw new OrderError(400, "El campo 'detectedText' debe ser texto.");
    }

    normalized.push({ productId, quantity, detectedText: raw.detectedText });
  }

  const productsById = await loadProductsByIds(
    conn,
    normalized.map((item) => item.productId),
    { lock: lockProducts }
  );

  const items = normalized.map((item) => {
    const product = productsById.get(item.productId);
    if (!product || !product.activo) {
      throw new OrderError(400, `Producto inválido o inactivo: ${item.productId}.`);
    }

    const detectedText = truncate(
      String(item.detectedText ?? "").trim() || product.nombre,
      MAX_DETECTED_TEXT_LEN
    );

    return {
      productId: item.productId,
      quantity: item.quantity,
      detectedText,
      unitPrice: Number(product.precio_venta) || 0,
    };
  });

  return { items, productsById };
}

async function resolveExistingItems(conn, pedidoId) {
  const [rows] = await conn.query(
    `SELECT id_producto, texto_detectado, cantidad, precio_unitario
     FROM DetallePedido
     WHERE id_pedido = ?
     ORDER BY id_detalle ASC`,
    [pedidoId]
  );

  if (rows.length === 0) {
    throw new OrderError(400, "El pedido no tiene ítems para procesar.");
  }

  if (rows.some((row) => !row.id_producto)) {
    throw new OrderError(
      400,
      "Asigná un producto a todos los ítems antes de aprobar el pedido."
    );
  }

  const productsById = await loadProductsByIds(
    conn,
    rows.map((row) => row.id_producto),
    { lock: true }
  );

  const items = rows.map((row) => {
    const product = productsById.get(row.id_producto);
    if (!product || !product.activo) {
      throw new OrderError(400, `Producto inválido o inactivo: ${row.id_producto}.`);
    }

    const quantity = Number(row.cantidad);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new OrderError(400, "Hay ítems con cantidad inválida.");
    }

    return {
      productId: row.id_producto,
      quantity,
      detectedText: row.texto_detectado ?? null,
      unitPrice: Number(row.precio_unitario) || 0,
    };
  });

  return { items, productsById };
}

async function replaceOrderItems(conn, pedidoId, items) {
  await conn.execute("DELETE FROM DetallePedido WHERE id_pedido = ?", [pedidoId]);

  for (const item of items) {
    await conn.execute(
      `INSERT INTO DetallePedido
         (id_pedido, id_producto, texto_detectado, cantidad, precio_unitario)
       VALUES (?, ?, ?, ?, ?)`,
      [
        pedidoId,
        item.productId,
        truncate(item.detectedText, MAX_DETECTED_TEXT_LEN),
        item.quantity,
        item.unitPrice,
      ]
    );
  }
}

/**
 * Lista pedidos con datos resumidos del contacto y cantidad de ítems.
 * Filtro opcional por estado (`REVISION_MANUAL`, `PENDIENTE_RECEPCION`, etc.).
 */
export async function listOrders({ status } = {}) {
  const params = [];
  let whereClause = "";

  if (status) {
    whereClause = "WHERE p.estado = ?";
    params.push(status);
  }

  return query(
    `${ORDER_SUMMARY_SELECT} ${whereClause}
     ORDER BY p.fecha_creacion DESC, p.id_pedido DESC`,
    params
  );
}

/**
 * Devuelve el detalle completo de un pedido: fila resumen, ítems y último
 * `LogMensaje` asociado (mensaje original de WhatsApp).
 */
export async function getOrderDetail(id) {
  const orderRows = await query(
    `${ORDER_SUMMARY_SELECT} WHERE p.id_pedido = ? LIMIT 1`,
    [id]
  );
  if (orderRows.length === 0) return null;

  const itemsRows = await query(
    `SELECT d.id_detalle, d.id_producto, pr.nombre AS producto_nombre,
            d.texto_detectado, d.cantidad, d.precio_unitario
     FROM DetallePedido d
     LEFT JOIN ProductoCache pr ON pr.id_producto = d.id_producto
     WHERE d.id_pedido = ?
     ORDER BY d.id_detalle ASC`,
    [id]
  );

  const messageRows = await query(
    `SELECT id_log, wa_message_id, telefono_remitente, texto_raw,
            estado, detalle_error, fecha_hora
     FROM LogMensaje
     WHERE id_pedido = ?
     ORDER BY id_log DESC
     LIMIT 1`,
    [id]
  );

  return {
    orderRow: orderRows[0],
    itemsRows,
    messageRow: messageRows[0] ?? null,
  };
}

/**
 * Guarda cambios de ítems de un pedido en `REVISION_MANUAL`.
 * Recalcula `monto_total` con los precios actuales de `ProductoCache`.
 */
export async function updateOrderItems(id, rawItems, { notes } = {}) {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [orders] = await conn.execute(
      "SELECT id_pedido, estado FROM Pedido WHERE id_pedido = ? FOR UPDATE",
      [id]
    );
    if (orders.length === 0) {
      throw new OrderError(404, "Pedido no encontrado.");
    }
    if (orders[0].estado !== EDITABLE_STATUS) {
      throw new OrderError(409, "Solo se pueden editar pedidos en revisión manual.");
    }

    const { items } = await resolveSuppliedItems(conn, rawItems);
    await replaceOrderItems(conn, id, items);
    const total = calculateTotal(items);

    if (notes !== undefined) {
      const normalizedNotes = String(notes).trim();
      await conn.execute(
        "UPDATE Pedido SET monto_total = ?, observaciones = ? WHERE id_pedido = ?",
        [total, normalizedNotes ? truncate(normalizedNotes, MAX_NOTES_LEN) : null, id]
      );
    } else {
      await conn.execute(
        "UPDATE Pedido SET monto_total = ? WHERE id_pedido = ?",
        [total, id]
      );
    }

    await conn.commit();
    return getOrderDetail(id);
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Aplica un cambio de stock (delta negativo para ventas, positivo para
 * recepciones) en EspoCRM vía API REST y luego en `ProductoCache`.
 * Registra cada producto ya actualizado en `applied` para poder revertir si
 * falla un paso posterior.
 */
async function applyStockDeltas(conn, productsById, deltasByProduct, applied) {
  for (const [productId, delta] of deltasByProduct) {
    const product = productsById.get(productId);
    const previousStock = Number(product.stock_actual) || 0;
    const newStock = previousStock + delta;

    try {
      await updateEspoRecord("CProduct", productId, { currentStock: newStock });
    } catch (error) {
      throw new OrderError(
        502,
        `No se pudo actualizar el stock en EspoCRM para "${product.nombre}": ${error?.message ?? error}`
      );
    }

    applied.push({ productId, previousStock });
    await conn.execute(
      `UPDATE ProductoCache
       SET stock_actual = ?, ultima_sincronizacion = NOW()
       WHERE id_producto = ?`,
      [newStock, productId]
    );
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
        `[Orders] No se pudo revertir el stock en EspoCRM para ${done.productId}: ${
          restoreError?.message ?? restoreError
        }`
      );
    }
  }
}

/**
 * Aprueba un pedido en `REVISION_MANUAL`.
 * - `COMPRA_PROVEEDOR` -> `PENDIENTE_RECEPCION` (sin stock todavía).
 * - `VENTA_MAYORISTA` -> `CONFIRMADO`, descontando stock en EspoCRM vía API REST
 *   y en `ProductoCache`. Si EspoCRM falla, revierte lo ya actualizado y no aprueba.
 *
 * Si se recibe `items`, primero reemplaza el detalle del pedido (edición + aprobación
 * en una misma transacción). Si no, usa los ítems guardados.
 */
export async function approveOrder(id, { items: rawItems } = {}) {
  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [orders] = await conn.execute(
      `SELECT id_pedido, id_contacto, tipo_orden, estado
       FROM Pedido
       WHERE id_pedido = ?
       FOR UPDATE`,
      [id]
    );
    if (orders.length === 0) {
      throw new OrderError(404, "Pedido no encontrado.");
    }

    const order = orders[0];
    if (order.estado !== EDITABLE_STATUS) {
      throw new OrderError(
        409,
        `El pedido ya no está en revisión manual (estado actual: ${order.estado}).`
      );
    }

    let resolved;
    let replaceItems = false;

    if (rawItems !== undefined) {
      resolved = await resolveSuppliedItems(conn, rawItems, { lockProducts: true });
      replaceItems = true;
    } else {
      resolved = await resolveExistingItems(conn, id);
    }

    const { items, productsById } = resolved;
    const total = calculateTotal(items);

    if (order.tipo_orden === "VENTA_MAYORISTA") {
      const quantitiesByProduct = new Map();
      for (const item of items) {
        quantitiesByProduct.set(
          item.productId,
          (quantitiesByProduct.get(item.productId) ?? 0) + item.quantity
        );
      }

      for (const [productId, quantity] of quantitiesByProduct) {
        const product = productsById.get(productId);
        const stock = Number(product?.stock_actual) || 0;
        if (!product || stock < quantity) {
          throw new OrderError(
            409,
            `Stock insuficiente para "${product?.nombre ?? productId}" (disponible ${stock}, pedido ${quantity}).`
          );
        }
      }

      const deltasByProduct = new Map(
        [...quantitiesByProduct].map(([productId, quantity]) => [productId, -quantity])
      );
      await applyStockDeltas(conn, productsById, deltasByProduct, espoUpdates);
    }

    if (replaceItems) {
      await replaceOrderItems(conn, id, items);
    }

    const nextStatus =
      order.tipo_orden === "VENTA_MAYORISTA" ? "CONFIRMADO" : "PENDIENTE_RECEPCION";

    await conn.execute(
      "UPDATE Pedido SET estado = ?, monto_total = ? WHERE id_pedido = ?",
      [nextStatus, total, id]
    );

    await conn.commit();
    espoUpdates = [];
    return getOrderDetail(id);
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
 * Confirma la recepción total de un pedido `COMPRA_PROVEEDOR` en
 * `PENDIENTE_RECEPCION`: suma las cantidades de todos los ítems al stock en
 * EspoCRM vía API REST y en `ProductoCache`, y marca el pedido `RECIBIDO`.
 * Si EspoCRM falla, revierte lo ya actualizado y no cambia el estado.
 */
export async function receiveOrder(id) {
  const conn = await pool.getConnection();
  let espoUpdates = [];

  try {
    await conn.beginTransaction();

    const [orders] = await conn.execute(
      `SELECT id_pedido, id_contacto, tipo_orden, estado
       FROM Pedido
       WHERE id_pedido = ?
       FOR UPDATE`,
      [id]
    );
    if (orders.length === 0) {
      throw new OrderError(404, "Pedido no encontrado.");
    }

    const order = orders[0];
    if (order.estado !== "PENDIENTE_RECEPCION") {
      throw new OrderError(
        409,
        `Solo se pueden recepcionar pedidos pendientes de recepción (estado actual: ${order.estado}).`
      );
    }
    if (order.tipo_orden !== "COMPRA_PROVEEDOR") {
      throw new OrderError(
        409,
        "Solo los pedidos de compra a proveedor pueden recepcionarse."
      );
    }

    const { items, productsById } = await resolveExistingItems(conn, id);
    const quantitiesByProduct = new Map();
    for (const item of items) {
      quantitiesByProduct.set(
        item.productId,
        (quantitiesByProduct.get(item.productId) ?? 0) + item.quantity
      );
    }

    await applyStockDeltas(conn, productsById, quantitiesByProduct, espoUpdates);

    await conn.execute(
      "UPDATE Pedido SET estado = 'RECIBIDO' WHERE id_pedido = ?",
      [id]
    );

    await conn.commit();
    espoUpdates = [];
    return getOrderDetail(id);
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
 * Descarta un pedido en `REVISION_MANUAL` marcándolo `CANCELADO`.
 * Conserva el historial y el `LogMensaje` asociado.
 */
export async function cancelOrder(id, { reason } = {}) {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [orders] = await conn.execute(
      "SELECT id_pedido, estado, observaciones FROM Pedido WHERE id_pedido = ? FOR UPDATE",
      [id]
    );
    if (orders.length === 0) {
      throw new OrderError(404, "Pedido no encontrado.");
    }
    if (orders[0].estado !== EDITABLE_STATUS) {
      throw new OrderError(409, "Solo se pueden descartar pedidos en revisión manual.");
    }

    const currentNotes = String(orders[0].observaciones ?? "").trim();
    const cancelReason = typeof reason === "string" ? reason.trim() : "";
    const nextNotes = [currentNotes, cancelReason ? `Descarte: ${cancelReason}` : ""]
      .filter(Boolean)
      .join(" | ");

    await conn.execute(
      "UPDATE Pedido SET estado = 'CANCELADO', observaciones = ? WHERE id_pedido = ?",
      [nextNotes ? truncate(nextNotes, MAX_NOTES_LEN) : null, id]
    );

    await conn.commit();
    return getOrderDetail(id);
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}
