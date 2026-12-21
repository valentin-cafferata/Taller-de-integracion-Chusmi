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
