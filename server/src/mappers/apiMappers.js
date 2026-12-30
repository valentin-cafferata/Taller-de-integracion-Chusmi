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

import { parsePreferences } from "../services/authLogic.js";
import { computeSupplierMetrics } from "../services/reportLogic.js";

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
    receivedAt: toIsoString(row.fecha_recepcion),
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
 * Fila de `LogMensaje` con pedido asociado -> detalle del mensaje de origen
 * para el módulo de Ayuda/Documentación (CU-02).
 */
export function toHelpMessageDetailDto(row) {
  const base = toMessageAuditDto(row);
  if (!base) return null;

  return {
    ...base,
    waMessageId: row.wa_message_id ?? null,
    order: row.id_pedido
      ? {
          id: row.id_pedido,
          status: row.pedido_estado ?? null,
          orderType: row.pedido_tipo_orden ?? null,
          createdAt: toIsoString(row.pedido_fecha_creacion),
        }
      : null,
  };
}

/**
 * Fila de `ColaSincronizacion` -> trabajo de la cola en el contrato de la API.
 *
 * Equivalencias: `id_cola`/`entidad`/`id_referencia`/`operacion`/`estado`/
 * `intentos`/`ultimo_error` -> `id`/`entity`/`referenceId`/`operation`/`status`/
 * `attempts`/`lastError`. El `payload` JSON se devuelve como objeto.
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toSyncQueueItemDto(row) {
  if (!row) return null;

  let payload = row.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = null;
    }
  }

  return {
    id: Number(row.id_cola),
    entity: row.entidad,
    referenceId: row.id_referencia,
    operation: row.operacion,
    payload: payload ?? null,
    status: row.estado,
    attempts: Number(row.intentos) || 0,
    lastError: row.ultimo_error ?? null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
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

// ---------------------------------------------------------------------------
// Reportes y estadísticas (Fase 4)
// ---------------------------------------------------------------------------

/**
 * Fila de `LogMensaje` con contacto -> fila del reporte de auditoría.
 *
 * Equivalencias: `id_log`/`contacto_nombre`/`telefono_remitente`/`estado`/
 * `id_pedido`/`texto_raw`/`detalle_error`/`fecha_hora` ->
 * `id`/`senderName`/`senderPhone`/`status`/`orderId`/`rawText`/`errorDetail`/
 * `createdAt`.
 */
export function toMessageAuditDto(row) {
  if (!row) return null;

  return {
    id: Number(row.id_log),
    createdAt: toIsoString(row.fecha_hora),
    contactId: row.id_contacto ?? null,
    senderName: row.contacto_nombre ?? null,
    senderPhone: row.telefono_remitente ?? null,
    status: row.estado,
    orderId: row.id_pedido ?? null,
    rawText: row.texto_raw ?? null,
    errorDetail: row.detalle_error ?? null,
  };
}

/**
 * Fila de `ColaSincronizacion` -> fila del reporte de estado de sincronización.
 * `origen_nombre` es la etiqueta legible armada en SQL (pedido/venta/producto).
 */
export function toSyncStatusReportDto(row) {
  if (!row) return null;

  return {
    id: Number(row.id_cola),
    entity: row.entidad,
    referenceId: row.id_referencia,
    operation: row.operacion,
    status: row.estado,
    attempts: Number(row.intentos) || 0,
    lastError: row.ultimo_error ?? null,
    originName: row.origen_nombre ?? null,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

/**
 * Fila de `AliasProducto` + `ProductoCache` -> fila del reporte de alias.
 */
export function toAliasReportDto(row) {
  if (!row) return null;

  return {
    id: Number(row.id_alias),
    alias: row.texto_alias,
    productId: row.id_producto,
    productName: row.producto_nombre ?? null,
    ean13Code: row.codigo_ean13 ?? null,
    certaintyThreshold: toNumber(row.umbral_certeza),
    productActive: Boolean(row.producto_activo),
    createdAt: toIsoString(row.created_at),
  };
}

/**
 * Fila unificada del log de errores (mensajes + cola CRM) -> contrato API.
 */
export function toErrorLogDto(row) {
  if (!row) return null;

  return {
    createdAt: toIsoString(row.fecha_hora),
    source: row.origen,
    category: row.categoria,
    referenceId: String(row.id_referencia ?? ""),
    contactName: row.contacto_nombre ?? null,
    detail: row.detalle ?? null,
    attempts:
      row.intentos === null || row.intentos === undefined ? null : Number(row.intentos),
  };
}

/**
 * Fila agregada de proveedor -> métricas del reporte.
 */
export function toSupplierMetricsDto(row) {
  if (!row) return null;

  const metrics = computeSupplierMetrics(row);

  return {
    supplierId: row.id_contacto,
    supplierName: row.proveedor_nombre,
    phoneWA: row.telefono_wa ?? null,
    orderCount: metrics.orderCount,
    totalAmount: toNumber(row.monto_total) ?? 0,
    receivedCount: metrics.receivedCount,
    pendingCount: metrics.pendingCount,
    cancelledCount: metrics.cancelledCount,
    failureRate: metrics.failureRate,
    averageDeliveryHours: metrics.averageDeliveryHours,
    lastOrderAt: toIsoString(row.ultimo_pedido),
  };
}

/**
 * Fila de `Pedido` con ítems resumidos -> fila del reporte de historial.
 */
export function toOrderReportDto(row) {
  if (!row) return null;

  return {
    id: row.id_pedido,
    createdAt: toIsoString(row.fecha_creacion),
    receivedAt: toIsoString(row.fecha_recepcion),
    orderType: row.tipo_orden,
    status: row.estado,
    contactName: row.contacto_nombre ?? null,
    contactPhone: row.contacto_telefono_wa ?? null,
    itemsSummary: row.items_resumen ?? null,
    itemsCount: Number(row.items_count) || 0,
    total: toNumber(row.monto_total) ?? 0,
    syncedToCrm: Boolean(row.sincronizado_crm),
    crmId: row.id_crm ?? null,
    notes: row.observaciones ?? null,
  };
}

// ----------------------------------------------------------------------------
// Caja POS (`TurnoCaja`, `VentaPOS`, `DetalleVenta`)
// ----------------------------------------------------------------------------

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

/**
 * Usuario autenticado / gestión de usuarios.
 */
export function toUserDto(row) {
  if (!row) return null;
  return {
    id: row.id_usuario,
    name: row.nombre,
    email: row.email,
    picture: row.foto_url ?? null,
    role: row.rol ?? "ADMIN",
    active: Boolean(row.activo),
    hasPassword: Boolean(row.password_hash),
    hasGoogle: Boolean(row.google_sub),
    preferences: parsePreferences(row.preferencias),
    lastLoginAt: toIsoString(row.ultimo_acceso),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

/**
 * Backup manual (Configuración → Backups).
 */
export function toBackupDto(backup) {
  if (!backup) return null;
  const createdAt =
    backup.createdAt instanceof Date
      ? backup.createdAt.toISOString()
      : backup.createdAt ?? null;

  return {
    id: backup.id,
    filename: backup.filename,
    sizeBytes: toNumber(backup.sizeBytes) ?? 0,
    createdAt,
  };
}
