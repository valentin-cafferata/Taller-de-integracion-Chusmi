/**
 * Lógica pura del módulo de reportes y estadísticas (Fase 4).
 *
 * No toca la base ni el sistema de archivos: valida filtros, define columnas
 * y arma las exportaciones `.csv` / `.xls` (HTML compatible con Excel, con
 * logo embebido) a partir de filas ya mapeadas al contrato camelCase.
 */

export const REPORT_CATEGORIES = [
  {
    key: "ESCUCHADOR",
    title: "Escuchador",
    description: "Reportes de mensajes, pedidos, proveedores y sincronización del escuchador.",
  },
  {
    key: "VENTAS",
    title: "Ventas",
    description: "Reportes de ventas de mostrador y caja.",
  },
];

export const REPORT_CATEGORY_KEYS = new Set(
  REPORT_CATEGORIES.map((category) => category.key)
);

export const REPORT_DEFINITIONS = [
  {
    key: "messages",
    category: "ESCUCHADOR",
    title: "Auditoría de mensajes",
    description:
      "Registro de mensajes interceptados por el escuchador, su estado y el pedido asociado.",
    useCase: "CU-02",
  },
  {
    key: "sync-status",
    category: "ESCUCHADOR",
    title: "Estado de sincronización",
    description:
      "Trabajos de la cola offline, reintentos y estado de sincronización de pedidos y ventas con EspoCRM.",
    useCase: "CU-03",
  },
  {
    key: "aliases",
    category: "ESCUCHADOR",
    title: "Equivalencias y diccionario de alias",
    description:
      "Alias de productos interpretados por el parser, con umbral de certeza y equivalencia en el catálogo.",
    useCase: "CU-04",
  },
  {
    key: "errors",
    category: "ESCUCHADOR",
    title: "Log de errores",
    description:
      "Errores ocurridos al extraer información de los mensajes o al comunicarse con EspoCRM.",
    useCase: "CU-05",
  },
  {
    key: "suppliers",
    category: "ESCUCHADOR",
    title: "Métricas de proveedores",
    description:
      "Frecuencia de pedidos, demora promedio de entrega y tasa de fallo por proveedor.",
    useCase: "CU-06",
  },
  {
    key: "orders",
    category: "ESCUCHADOR",
    title: "Historial de pedidos",
    description:
      "Pedidos con ítems, estados, totales, fechas de recepción y estado de sincronización.",
    useCase: "CU-07",
  },
];

export const REPORT_KEYS = new Set(REPORT_DEFINITIONS.map((definition) => definition.key));

const REPORT_COLUMNS = {
  messages: [
    { key: "id", label: "ID" },
    { key: "createdAt", label: "Fecha y hora" },
    { key: "senderName", label: "Contacto" },
    { key: "senderPhone", label: "Teléfono" },
    { key: "status", label: "Estado" },
    { key: "orderId", label: "Pedido" },
    { key: "rawText", label: "Texto original" },
    { key: "errorDetail", label: "Detalle" },
  ],
  "sync-status": [
    { key: "id", label: "ID" },
    { key: "createdAt", label: "Creado" },
    { key: "updatedAt", label: "Actualizado" },
    { key: "entity", label: "Entidad" },
    { key: "referenceId", label: "Referencia" },
    { key: "operation", label: "Operación" },
    { key: "status", label: "Estado" },
    { key: "attempts", label: "Intentos" },
    { key: "originName", label: "Origen" },
    { key: "lastError", label: "Último error" },
  ],
  aliases: [
    { key: "id", label: "ID" },
    { key: "alias", label: "Alias" },
    { key: "productName", label: "Producto" },
    { key: "ean13Code", label: "EAN-13" },
    { key: "certaintyThreshold", label: "Umbral de certeza" },
    { key: "productActive", label: "Producto activo" },
    { key: "createdAt", label: "Creado" },
  ],
  errors: [
    { key: "createdAt", label: "Fecha y hora" },
    { key: "source", label: "Origen" },
    { key: "category", label: "Categoría" },
    { key: "referenceId", label: "Referencia" },
    { key: "contactName", label: "Contacto" },
    { key: "detail", label: "Detalle del error" },
    { key: "attempts", label: "Intentos" },
  ],
  suppliers: [
    { key: "supplierName", label: "Proveedor" },
    { key: "phoneWA", label: "Teléfono" },
    { key: "orderCount", label: "Pedidos" },
    { key: "totalAmount", label: "Monto total" },
    { key: "receivedCount", label: "Recibidos" },
    { key: "pendingCount", label: "Pendientes" },
    { key: "cancelledCount", label: "Cancelados" },
    { key: "failureRate", label: "Tasa de fallo (%)" },
    { key: "averageDeliveryHours", label: "Demora promedio (hs)" },
    { key: "lastOrderAt", label: "Último pedido" },
  ],
  orders: [
    { key: "id", label: "Nº pedido" },
    { key: "createdAt", label: "Fecha creación" },
    { key: "receivedAt", label: "Fecha recepción" },
    { key: "orderType", label: "Tipo" },
    { key: "status", label: "Estado" },
    { key: "contactName", label: "Contacto" },
    { key: "contactPhone", label: "Teléfono" },
    { key: "itemsSummary", label: "Ítems" },
    { key: "itemsCount", label: "Cantidad de ítems" },
    { key: "total", label: "Total" },
    { key: "syncedToCrm", label: "Sincronizado CRM" },
    { key: "crmId", label: "ID CRM" },
    { key: "notes", label: "Observaciones" },
  ],
};

const VALID_LOG_STATUSES = ["PROCESADO", "REVISION_MANUAL", "IGNORADO", "ERROR"];
const VALID_QUEUE_STATUSES = ["PENDIENTE", "PROCESADO", "ERROR"];
const VALID_QUEUE_ENTITIES = ["PRODUCTO", "PEDIDO", "VENTA_POS"];
const VALID_ERROR_SOURCES = ["MENSAJE", "CRM"];
const VALID_ORDER_STATUSES = [
  "REVISION_MANUAL",
  "PENDIENTE_RECEPCION",
  "RECIBIDO",
  "CONFIRMADO",
  "CANCELADO",
];
const VALID_ORDER_TYPES = ["COMPRA_PROVEEDOR", "VENTA_MAYORISTA"];
const MAX_SEARCH_LEN = 120;

/**
 * Error de validación de reportes con status HTTP asociado.
 */
export class ReportError extends Error {
  constructor(httpStatus, message) {
    super(message);
    this.name = "ReportError";
    this.httpStatus = httpStatus;
  }
}

/** Devuelve la definición de un reporte por su clave o `null`. */
export function getReportDefinition(reportKey) {
  return REPORT_DEFINITIONS.find((definition) => definition.key === reportKey) ?? null;
}

/** Devuelve las columnas (clave camelCase + etiqueta) de un reporte. */
export function getReportColumns(reportKey) {
  const columns = REPORT_COLUMNS[reportKey];
  if (!columns) {
    throw new ReportError(404, "Reporte no encontrado.");
  }
  return columns.map((column) => ({ ...column }));
}

function firstQueryValue(value) {
  if (Array.isArray(value)) return value[0];
  return value;
}

function normalizeStringParam(raw, fieldLabel, allowed, { required = false } = {}) {
  const value = firstQueryValue(raw);
  if (value === undefined || value === null || value === "") return null;

  const text = String(value).trim().toUpperCase();
  if (!text) return null;

  if (allowed && !allowed.includes(text)) {
    throw new ReportError(
      400,
      `El parámetro '${fieldLabel}' debe ser uno de: ${allowed.join(", ")}.`
    );
  }
  if (required && !text) {
    throw new ReportError(400, `El parámetro '${fieldLabel}' es obligatorio.`);
  }
  return text;
}

function normalizeDateParam(raw, fieldLabel) {
  const value = firstQueryValue(raw);
  if (value === undefined || value === null || value === "") return null;

  const text = String(value).trim();
  if (!text) return null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new ReportError(
      400,
      `El parámetro '${fieldLabel}' debe tener formato YYYY-MM-DD.`
    );
  }

  const parsed = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new ReportError(400, `El parámetro '${fieldLabel}' no es una fecha válida.`);
  }
  return text;
}

/**
 * Valida y normaliza los filtros de un reporte según su tipo.
 * Lanza `ReportError(400)` ante un parámetro inválido.
 */
export function normalizeReportFilters(reportKey, rawQuery = {}) {
  const definition = getReportDefinition(reportKey);
  if (!definition) {
    throw new ReportError(404, "Reporte no encontrado.");
  }

  const from = normalizeDateParam(rawQuery.from, "from");
  const to = normalizeDateParam(rawQuery.to, "to");
  if (from && to && from > to) {
    throw new ReportError(400, "La fecha 'from' no puede ser posterior a 'to'.");
  }

  const rawSearch = firstQueryValue(rawQuery.q);
  const q =
    typeof rawSearch === "string" && rawSearch.trim()
      ? rawSearch.trim().slice(0, MAX_SEARCH_LEN)
      : null;

  const filters = { from, to, q };

  if (reportKey === "messages") {
    filters.status = normalizeStringParam(rawQuery.status, "status", VALID_LOG_STATUSES);
  } else if (reportKey === "sync-status") {
    filters.status = normalizeStringParam(rawQuery.status, "status", VALID_QUEUE_STATUSES);
    filters.entity = normalizeStringParam(rawQuery.entity, "entity", VALID_QUEUE_ENTITIES);
  } else if (reportKey === "errors") {
    filters.source = normalizeStringParam(rawQuery.source, "source", VALID_ERROR_SOURCES);
  } else if (reportKey === "orders") {
    filters.status = normalizeStringParam(rawQuery.status, "status", VALID_ORDER_STATUSES);
    filters.orderType = normalizeStringParam(
      rawQuery.orderType,
      "orderType",
      VALID_ORDER_TYPES
    );
  }

  return filters;
}

/** Texto legible con los filtros aplicados, para encabezados de reporte. */
export function describeFilters(filters = {}) {
  const parts = [];
  if (filters.from) parts.push(`Desde ${filters.from}`);
  if (filters.to) parts.push(`Hasta ${filters.to}`);
  if (filters.status) parts.push(`Estado ${filters.status}`);
  if (filters.entity) parts.push(`Entidad ${filters.entity}`);
  if (filters.source) parts.push(`Origen ${filters.source}`);
  if (filters.orderType) parts.push(`Tipo ${filters.orderType}`);
  if (filters.q) parts.push(`Búsqueda "${filters.q}"`);
  return parts.length > 0 ? parts.join(" · ") : "Sin filtros";
}

function roundTo(value, decimals) {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function isDateKey(key) {
  return typeof key === "string" && key.endsWith("At");
}

function formatDateTimeForExport(value) {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);

  const pad = (part) => String(part).padStart(2, "0");
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()} ${pad(
    date.getUTCHours()
  )}:${pad(date.getUTCMinutes())}`;
}

/** Formatea un valor de celda para exportaciones y tablas. */
export function formatExportValue(value, columnKey) {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Sí" : "No";
  if (isDateKey(columnKey)) return formatDateTimeForExport(value);
  return String(value);
}

/** Escapa una celda CSV (comillas, comas, saltos de línea). */
export function toCsvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * Arma un CSV UTF-8 (con BOM para que Excel respete los acentos) con la fila
 * de encabezados en español y los valores formateados.
 */
export function rowsToCsv(columns, rows = []) {
  const lines = [columns.map((column) => toCsvCell(column.label)).join(",")];

  for (const row of rows) {
    const cells = columns.map((column) =>
      toCsvCell(formatExportValue(row?.[column.key], column.key))
    );
    lines.push(cells.join(","));
  }

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** Escapa texto para incluirlo en HTML/XLS. */
export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Genera un `.xls` basado en tabla HTML (formato que Excel abre con estilos e
 * imágenes embebidas). Incluye logo institucional, título, filtros y resumen.
 */
export function renderXlsHtml({
  title,
  subtitle = "",
  columns = [],
  rows = [],
  logoDataUri = null,
  generatedAt = new Date(),
  filterSummary = "Sin filtros",
  summary = [],
}) {
  const columnCount = Math.max(columns.length, 1);
  const generatedText = formatDateTimeForExport(
    generatedAt instanceof Date ? generatedAt.toISOString() : generatedAt
  );

  const logoCell = logoDataUri
    ? `<img src="${escapeHtml(logoDataUri)}" width="210" height="55" alt="Vinoteca Sakura" />`
    : `<span style="font-size:16pt;font-weight:bold;color:#7c3aed;">Vinoteca Sakura</span>`;

  const summaryText = Array.isArray(summary)
    ? summary
        .filter((entry) => entry && entry.value !== undefined && entry.value !== null)
        .map((entry) => `${entry.label}: ${formatExportValue(entry.value, null)}`)
        .join(" · ")
    : "";

  const headerCells = columns
    .map(
      (column) =>
        `<th style="background:#6d28d9;color:#ffffff;border:1px solid #5b21b6;padding:7px 9px;font-size:10pt;text-align:left;">${escapeHtml(
          column.label
        )}</th>`
    )
    .join("");

  const bodyRows = rows
    .map((row, index) => {
      const background = index % 2 === 1 ? "#f8fafc" : "#ffffff";
      const cells = columns
        .map((column) => {
          const value = formatExportValue(row?.[column.key], column.key);
          return `<td style="background:${background};border:1px solid #cbd5e1;padding:6px 8px;font-size:10pt;vertical-align:top;mso-number-format:'\\@';">${escapeHtml(
            value
          )}</td>`;
        })
        .join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
<style>
  body { font-family: Calibri, Arial, sans-serif; }
  table { border-collapse: collapse; }
</style>
</head>
<body>
<table>
  <tr><td colspan="${columnCount}" style="border:none;padding:0 0 8px 0;">${logoCell}</td></tr>
  <tr><td colspan="${columnCount}" style="border:none;padding:0 0 2px 0;font-size:16pt;font-weight:bold;color:#1e293b;">${escapeHtml(
    title
  )}</td></tr>
  ${
    subtitle
      ? `<tr><td colspan="${columnCount}" style="border:none;padding:0 0 8px 0;font-size:10pt;color:#64748b;">${escapeHtml(
          subtitle
        )}</td></tr>`
      : ""
  }
  <tr><td colspan="${columnCount}" style="border:none;padding:0 0 2px 0;font-size:9pt;color:#475569;">Generado: ${escapeHtml(
    generatedText
  )} · Filtros: ${escapeHtml(filterSummary)}</td></tr>
  ${
    summaryText
      ? `<tr><td colspan="${columnCount}" style="border:none;padding:0 0 10px 0;font-size:9pt;color:#475569;">${escapeHtml(
          summaryText
        )}</td></tr>`
      : `<tr><td colspan="${columnCount}" style="border:none;padding:0 0 10px 0;"></td></tr>`
  }
  <tr>${headerCells}</tr>
  ${bodyRows || `<tr><td colspan="${columnCount}" style="border:1px solid #cbd5e1;padding:8px;color:#64748b;">Sin datos para los filtros seleccionados.</td></tr>`}
</table>
</body>
</html>`;
}

/** Nombre de archivo seguro y único para la exportación. */
export function buildExportFilename(reportKey, format, now = new Date()) {
  const safeKey = String(reportKey ?? "reporte").replace(/[^a-z0-9-]/gi, "-");
  const safeFormat = format === "csv" ? "csv" : "xls";
  const pad = (part) => String(part).padStart(2, "0");
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(
    now.getUTCDate()
  )}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  return `reporte-${safeKey}-${stamp}.${safeFormat}`;
}

/**
 * Calcula las métricas de un proveedor a partir de la fila agregada por SQL:
 * `total_pedidos`, `recibidos`, `pendientes`, `cancelados`,
 * `demora_promedio_minutos`.
 *
 * La tasa de fallo se define como pedidos cancelados / total de pedidos (%).
 */
export function computeSupplierMetrics(row = {}) {
  const orderCount = Number(row.total_pedidos) || 0;
  const receivedCount = Number(row.recibidos) || 0;
  const pendingCount = Number(row.pendientes) || 0;
  const cancelledCount = Number(row.cancelados) || 0;
  const rawMinutes = row.demora_promedio_minutos;
  const averageMinutes =
    rawMinutes === null || rawMinutes === undefined || rawMinutes === ""
      ? null
      : Number(rawMinutes);

  return {
    orderCount,
    receivedCount,
    pendingCount,
    cancelledCount,
    failureRate: orderCount > 0 ? roundTo((cancelledCount / orderCount) * 100, 2) : 0,
    averageDeliveryHours:
      averageMinutes !== null && Number.isFinite(averageMinutes)
        ? roundTo(averageMinutes / 60, 1)
        : null,
  };
}

/**
 * Consolida las métricas de todos los proveedores (para el resumen del
 * reporte). La demora promedio general se pondera por pedidos recibidos.
 */
export function summarizeSupplierMetrics(rows = []) {
  let totalOrders = 0;
  let totalAmount = 0;
  let totalCancelled = 0;
  let receivedForDelay = 0;
  let weightedMinutes = 0;

  for (const row of rows) {
    const metrics = computeSupplierMetrics(row);
    totalOrders += metrics.orderCount;
    totalAmount += Number(row.monto_total) || 0;
    totalCancelled += metrics.cancelledCount;

    const rawMinutes = row.demora_promedio_minutos;
    const minutes =
      rawMinutes === null || rawMinutes === undefined || rawMinutes === ""
        ? null
        : Number(rawMinutes);
    if (minutes !== null && Number.isFinite(minutes) && metrics.receivedCount > 0) {
      weightedMinutes += minutes * metrics.receivedCount;
      receivedForDelay += metrics.receivedCount;
    }
  }

  return {
    totalSuppliers: rows.length,
    totalOrders,
    totalAmount: roundTo(totalAmount, 2),
    overallFailureRate: totalOrders > 0 ? roundTo((totalCancelled / totalOrders) * 100, 2) : 0,
    averageDeliveryHours:
      receivedForDelay > 0 ? roundTo(weightedMinutes / receivedForDelay / 60, 1) : null,
  };
}
