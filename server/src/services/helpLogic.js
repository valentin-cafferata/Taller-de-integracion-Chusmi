/**
 * Lógica pura del módulo de Ayuda/Documentación (Fase 4).
 *
 * No toca la base ni servicios externos: define la guía de estados de
 * mensajes, valida filtros, resume estados de WhatsApp y arma las alertas
 * visibles para el usuario ante fallas de conexión o sincronización.
 */

export const HELP_MESSAGE_STATUSES = [
  "PROCESADO",
  "REVISION_MANUAL",
  "IGNORADO",
  "ERROR",
];

export const MESSAGE_STATUS_GUIDE = [
  {
    status: "PROCESADO",
    label: "Procesado",
    title: "Interceptado y procesado",
    description:
      "Mensaje de un contacto autorizado que el parser interpretó con certeza y generó un pedido pendiente de recepción.",
  },
  {
    status: "REVISION_MANUAL",
    label: "Revisión manual",
    title: "Interceptado para revisión",
    description:
      "Mensaje interceptado con datos dudosos o de un cliente (venta mayorista). Quedó en la Bandeja de Conciliación para revisión.",
  },
  {
    status: "IGNORADO",
    label: "Ignorado",
    title: "Interceptado pero ignorado",
    description:
      "Mensaje de un contacto autorizado que no contenía productos ni cantidades reconocibles. Se registró solo para auditoría.",
  },
  {
    status: "ERROR",
    label: "Error",
    title: "Error al procesar",
    description:
      "Mensaje interceptado que falló al procesarse (base de datos, parser u otro error). Revisá el detalle para recuperarlo.",
  },
];

export const WHITELIST_NOTE =
  "Los mensajes de remitentes fuera de la whitelist, grupos, estados y canales se descartan sin generar pedidos.";

const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 100;
const MAX_SEARCH_LEN = 120;

/**
 * Error de validación del módulo de ayuda con status HTTP asociado.
 */
export class HelpError extends Error {
  constructor(httpStatus, message) {
    super(message);
    this.name = "HelpError";
    this.httpStatus = httpStatus;
  }
}

function firstQueryValue(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

/**
 * Valida y normaliza los filtros del listado de mensajes.
 * Lanza `HelpError(400)` ante un estado o límite inválido.
 */
export function normalizeHelpMessageFilters(rawQuery = {}) {
  const rawStatus = firstQueryValue(rawQuery.status);
  let status = null;
  if (rawStatus !== undefined && rawStatus !== null && rawStatus !== "") {
    const normalized = String(rawStatus).trim().toUpperCase();
    if (normalized) {
      if (!HELP_MESSAGE_STATUSES.includes(normalized)) {
        throw new HelpError(
          400,
          `El parámetro 'status' debe ser uno de: ${HELP_MESSAGE_STATUSES.join(", ")}.`
        );
      }
      status = normalized;
    }
  }

  const rawSearch = firstQueryValue(rawQuery.q);
  const q =
    typeof rawSearch === "string" && rawSearch.trim()
      ? rawSearch.trim().slice(0, MAX_SEARCH_LEN)
      : null;

  const rawLimit = firstQueryValue(rawQuery.limit);
  let limit = DEFAULT_MESSAGE_LIMIT;
  if (rawLimit !== undefined && rawLimit !== null && rawLimit !== "") {
    const text = String(rawLimit).trim();
    if (!/^\d+$/.test(text)) {
      throw new HelpError(
        400,
        `El parámetro 'limit' debe ser un entero entre 1 y ${MAX_MESSAGE_LIMIT}.`
      );
    }
    limit = Number(text);
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MESSAGE_LIMIT) {
      throw new HelpError(
        400,
        `El parámetro 'limit' debe ser un entero entre 1 y ${MAX_MESSAGE_LIMIT}.`
      );
    }
  }

  return { status, q, limit };
}

/**
 * Convierte filas agrupadas de `LogMensaje` (`estado`, `total`) en contadores
 * completos por estado, incluyendo ceros para los estados sin mensajes.
 */
export function normalizeMessageCounts(rows = []) {
  const counts = {
    total: 0,
    PROCESADO: 0,
    REVISION_MANUAL: 0,
    IGNORADO: 0,
    ERROR: 0,
  };

  for (const row of rows) {
    const status = String(row?.estado ?? "").trim().toUpperCase();
    const count = Number(row?.total) || 0;
    if (status in counts && status !== "total") {
      counts[status] += count;
      counts.total += count;
    }
  }

  return counts;
}

/**
 * Deriva un estado legible de la conexión de WhatsApp a partir del snapshot
 * de `whatsappService.getStatus()`.
 */
export function deriveWhatsAppState(status = {}) {
  if (status.connected) return "CONECTADO";
  if (status.qrAvailable) return "ESPERANDO_QR";
  if (status.active) return "CONECTANDO";
  return "DESCONECTADO";
}

/**
 * Arma las notificaciones de fallas de conexión o sincronización que la
 * interfaz debe mostrar al usuario (CU-05). Devuelve un array vacío si todo
 * está operativo.
 */
export function buildSystemAlerts({
  whatsapp = {},
  queue = {},
  unsyncedOrders = 0,
  unsyncedSales = 0,
} = {}) {
  const alerts = [];
  const whatsappState = deriveWhatsAppState(whatsapp);

  if (whatsapp.enabled) {
    if (whatsapp.lastError) {
      alerts.push({
        id: "whatsapp-error",
        level: "error",
        title: "Falla de conexión con WhatsApp",
        message: String(whatsapp.lastError),
      });
    } else if (whatsappState === "ESPERANDO_QR") {
      alerts.push({
        id: "whatsapp-qr",
        level: "warning",
        title: "WhatsApp esperando vinculación",
        message:
          "El escuchador está activo pero la cuenta todavía no está vinculada. Escaneá el código QR desde Ayuda para empezar a recibir pedidos.",
      });
    } else if (!whatsapp.active && !whatsapp.connected) {
      alerts.push({
        id: "whatsapp-inactive",
        level: "warning",
        title: "Escuchador de WhatsApp inactivo",
        message:
          "El escuchador está apagado; no se recibirán pedidos nuevos hasta activarlo.",
      });
    }
  }

  const pending = Number(queue.pending) || 0;
  const error = Number(queue.error) || 0;
  const orders = Number(unsyncedOrders) || 0;
  const sales = Number(unsyncedSales) || 0;
  const unsynced = orders + sales;

  if (error > 0) {
    alerts.push({
      id: "sync-error",
      level: "error",
      title: "Errores de sincronización con EspoCRM",
      message: `${error} trabajo(s) de la cola agotaron los reintentos. Revisá el detalle en Ayuda o en Reportes y reintentá la sincronización.`,
    });
  }

  if (pending > 0) {
    const originDetail =
      unsynced > 0
        ? ` Hay ${orders} pedido(s) y ${sales} venta(s) POS esperando quedar sincronizados.`
        : "";
    alerts.push({
      id: "sync-pending",
      level: "warning",
      title: "Sincronización pendiente con EspoCRM",
      message: `${pending} trabajo(s) están en espera de reintento; la operación local ya quedó guardada.${originDetail}`,
    });
  }

  if (pending === 0 && error === 0 && unsynced > 0) {
    alerts.push({
      id: "sync-unsynced",
      level: "warning",
      title: "Operaciones sin sincronizar con EspoCRM",
      message: `Hay ${orders} pedido(s) y ${sales} venta(s) POS marcados sin sincronizar, pero la cola no tiene trabajos pendientes. Revisá el estado en Reportes.`,
    });
  }

  return alerts;
}
