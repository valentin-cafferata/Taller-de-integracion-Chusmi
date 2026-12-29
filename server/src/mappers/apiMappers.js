/**
 * Traducción entre la base local y el contrato público de la API.
 *
 * La base `sakura_middleware` usa nombres en español (trazabilidad con el modelo
 * de datos de la especificación del taller), mientras que la API expone el
 * vocabulario de EspoCRM en camelCase. Toda la traducción entre ambos mundos vive
 * en este archivo: los controladores solo consultan la BD y delegan el formateo
 * acá. Así, renombrar una columna no rompe el contrato con el cliente.
 *
 * Regla: identificadores en inglés (como en EspoCRM), valores de enum en español
 * (`PROVEEDOR` / `CLIENTE`), porque son términos del dominio.
 */

/**
 * Convierte un DATETIME de MariaDB a ISO 8601.
 * Devuelve null si el valor falta o no es una fecha válida.
 */
function toIsoString(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Convierte un DECIMAL de MariaDB (que mysql2 devuelve como string) a número.
 * Devuelve null si el valor falta o no es numérico.
 */
function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Convierte una columna JSON de MariaDB a objeto/arreglo. MySQL puede devolver
 * el valor ya parseado o como texto según la versión/driver.
 */
function toJsonValue(value) {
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

/**
 * Fila de `ContactoCache` -> contacto del contrato de la API.
 *
 * Equivalencias: `id_contacto`/`nombre`/`telefono_wa`/`tipo`/`en_whitelist` ->
 * `id`/`name`/`phoneWA`/`type`/`inWhitelist` (los mismos nombres que usa `CContact`).
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toContactDto(row) {
  if (!row) return null;

  return {
    id: row.id_contacto,
    name: row.nombre,
    phoneWA: row.telefono_wa,
    type: row.tipo,
    inWhitelist: Boolean(row.en_whitelist),
    active: Boolean(row.activo),
    lastSyncedAt: toIsoString(row.ultima_sincronizacion),
  };
}

/**
 * Fila de `ProductoCache` -> producto del contrato de la API.
 *
 * Equivalencias: `id_producto`/`codigo_ean13`/`nombre`/`precio_venta`/
 * `stock_actual`/`stock_minimo` -> `id`/`ean13Code`/`name`/`salePrice`/
 * `currentStock`/`minStock` (los mismos nombres que usa `CProduct`).
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toProductDto(row) {
  if (!row) return null;

  return {
    id: row.id_producto,
    ean13Code: row.codigo_ean13,
    name: row.nombre,
    salePrice: toNumber(row.precio_venta),
    currentStock: toNumber(row.stock_actual),
    minStock: toNumber(row.stock_minimo),
    active: Boolean(row.activo),
    lastSyncedAt: toIsoString(row.ultima_sincronizacion),
  };
}

/**
 * Fila de `DetallePedido` -> ítem del pedido en el contrato de la API.
 *
 * Equivalencias: `id_detalle`/`id_producto`/`texto_detectado`/`cantidad`/
 * `precio_unitario` -> `id`/`productId`/`detectedText`/`quantity`/`unitPrice`.
 * `subtotal` se calcula acá para que el cliente no repita la cuenta.
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toOrderItemDto(row) {
  if (!row) return null;

  const quantity = toNumber(row.cantidad);
  const unitPrice = toNumber(row.precio_unitario);

  return {
    id: row.id_detalle,
    productId: row.id_producto,
    productName: row.producto_nombre ?? null,
    detectedText: row.texto_detectado ?? null,
    quantity,
    unitPrice,
    subtotal:
      quantity !== null && unitPrice !== null
        ? Number((quantity * unitPrice).toFixed(2))
        : null,
  };
}

/**
 * Fila resumen de `Pedido` -> pedido del contrato de la API.
 *
 * Equivalencias: `id_pedido`/`tipo_orden`/`estado`/`monto_total`/`observaciones`/
 * `fecha_creacion` -> `id`/`orderType`/`status`/`total`/`notes`/`createdAt`.
 * El contacto se expone anidado (`contact`) para no mezclar sus campos con los
 * del pedido. Los enums (`COMPRA_PROVEEDOR`, `REVISION_MANUAL`, ...) se mantienen
 * en español porque son términos del dominio.
 *
 * @param {object} row Fila cruda de MariaDB con los alias de `ORDER_SUMMARY_SELECT`.
 * @returns {object|null}
 */
export function toOrderSummaryDto(row) {
  if (!row) return null;

  return {
    id: row.id_pedido,
    contact: {
      id: row.id_contacto,
      name: row.contacto_nombre ?? null,
      phoneWA: row.contacto_telefono_wa ?? null,
    },
    orderType: row.tipo_orden,
    status: row.estado,
    total: toNumber(row.monto_total),
    notes: row.observaciones ?? null,
    itemsCount: toNumber(row.items_count) ?? 0,
    syncedToCrm: Boolean(row.sincronizado_crm),
    crmId: row.id_crm ?? null,
    createdAt: toIsoString(row.fecha_creacion),
    updatedAt: toIsoString(row.fecha_actualizacion),
  };
}

/**
 * Fila de `LogMensaje` -> mensaje original asociado al pedido.
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toOrderMessageDto(row) {
  if (!row) return null;

  return {
    id: row.id_log,
    waMessageId: row.wa_message_id ?? null,
    senderPhone: row.telefono_remitente,
    rawText: row.texto_raw,
    status: row.estado,
    detail: row.detalle_error ?? null,
    createdAt: toIsoString(row.fecha_hora),
  };
}

/**
 * Detalle completo de un pedido: resumen + ítems + mensaje original.
 *
 * @param {{ orderRow: object, itemsRows?: object[], messageRow?: object|null }} detail
 * @returns {object|null}
 */
export function toOrderDetailDto(detail = {}) {
  const { orderRow, itemsRows = [], messageRow = null } = detail ?? {};
  const summary = toOrderSummaryDto(orderRow);
  if (!summary) return null;

  return {
    ...summary,
    items: itemsRows.map(toOrderItemDto),
    message: toOrderMessageDto(messageRow),
  };
}

// ----------------------------------------------------------------------------
// Caja POS (`TurnoCaja`, `VentaPOS`, `DetalleVenta`)
// ----------------------------------------------------------------------------

function roundToCents(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

/**
 * Fila de `TurnoCaja` -> turno del contrato de la API.
 */
export function toCashShiftDto(row) {
  if (!row) return null;

  const theoretical = toNumber(row.monto_final_teorico);
  const real = toNumber(row.monto_final_real);

  return {
    id: row.id_turno,
    cashierName: row.usuario_cajero,
    status: row.estado,
    openedAt: toIsoString(row.fecha_apertura),
    closedAt: toIsoString(row.fecha_cierre),
    initialAmount: toNumber(row.monto_inicial),
    theoreticalFinalAmount: theoretical,
    realFinalAmount: real,
    difference:
      theoretical !== null && real !== null
        ? roundToCents(real - theoretical)
        : null,
  };
}

/**
 * Turno + resumen de ventas (sin la lista de ventas).
 */
export function toCashShiftSummaryDto(detail) {
  const shift = toCashShiftDto(detail?.shiftRow);
  if (!shift) return null;

  return {
    ...shift,
    summary: detail?.summary ?? null,
  };
}

/**
 * Fila resumen de `VentaPOS` -> venta del contrato de la API.
 */
export function toCashSaleSummaryDto(row) {
  if (!row) return null;

  return {
    id: row.id_venta,
    shiftId: row.id_turno,
    createdAt: toIsoString(row.fecha_hora),
    paymentMethod: row.medio_pago,
    paymentDetail: toJsonValue(row.detalle_pago),
    total: toNumber(row.monto_total),
    status: row.estado,
    syncedToCrm: Boolean(row.sincronizado_crm),
    crmId: row.id_crm ?? null,
    itemsCount: toNumber(row.items_count) ?? 0,
  };
}

/**
 * Fila de `DetalleVenta` con nombre/EAN del producto -> ítem de la venta.
 */
export function toCashSaleItemDto(row) {
  if (!row) return null;

  const quantity = toNumber(row.cantidad);
  const unitPrice = toNumber(row.precio_unitario);
  const bonification = toNumber(row.bonificacion) ?? 0;
  const grossSubtotal =
    quantity !== null && unitPrice !== null
      ? roundToCents(quantity * unitPrice)
      : null;

  return {
    id: row.id_detalle_venta,
    productId: row.id_producto,
    productName: row.producto_nombre ?? null,
    ean13Code: row.producto_ean13 ?? null,
    quantity,
    unitPrice,
    bonification,
    grossSubtotal,
    subtotal:
      grossSubtotal !== null ? roundToCents(grossSubtotal - bonification) : null,
  };
}

/**
 * Detalle completo de una venta: resumen + ítems + totales calculados.
 */
export function toCashSaleDetailDto(detail = {}) {
  const { saleRow, itemsRows = [] } = detail ?? {};
  const summary = toCashSaleSummaryDto(saleRow);
  if (!summary) return null;

  const items = itemsRows.map(toCashSaleItemDto);
  const subtotal = roundToCents(
    items.reduce((accumulator, item) => accumulator + (item.grossSubtotal ?? 0), 0)
  );
  const totalBonification = roundToCents(
    items.reduce((accumulator, item) => accumulator + (item.bonification ?? 0), 0)
  );

  return {
    ...summary,
    items,
    subtotal,
    totalBonification,
  };
}

/**
 * Detalle de turno con resumen + ventas.
 */
export function toCashShiftDetailDto(detail = {}) {
  const shift = toCashShiftDto(detail?.shiftRow);
  if (!shift) return null;

  return {
    ...shift,
    summary: detail?.summary ?? null,
    sales: (detail?.salesRows ?? []).map(toCashSaleSummaryDto),
  };
}
