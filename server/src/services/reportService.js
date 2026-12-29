import { readFile } from "node:fs/promises";
import { env } from "../config/env.js";
import { query } from "../database/db.js";
import {
  getReportDefinition,
  summarizeSupplierMetrics,
} from "./reportLogic.js";

const MAX_ROWS = 2000;

let cachedLogoDataUri;

/**
 * Carga el logo institucional desde `env.reports.logoPath` como data URI
 * base64 (cacheado en memoria). Si el archivo falta, devuelve null para que
 * la exportación use el encabezado de texto en su lugar.
 */
export async function loadLogoDataUri() {
  if (cachedLogoDataUri !== undefined) return cachedLogoDataUri;

  try {
    const buffer = await readFile(env.reports.logoPath);
    const mime = env.reports.logoPath.toLowerCase().endsWith(".svg")
      ? "image/svg+xml"
      : env.reports.logoPath.toLowerCase().endsWith(".jpg") ||
          env.reports.logoPath.toLowerCase().endsWith(".jpeg")
        ? "image/jpeg"
        : "image/png";
    cachedLogoDataUri = `data:${mime};base64,${buffer.toString("base64")}`;
  } catch (error) {
    console.warn(
      `[Reports] No se pudo cargar el logo (${env.reports.logoPath}): ${error?.message ?? error}`
    );
    cachedLogoDataUri = null;
  }

  return cachedLogoDataUri;
}

function buildWhere(conditions) {
  return conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
}

function addDateRange(conditions, params, column, filters) {
  if (filters.from) {
    conditions.push(`${column} >= ?`);
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push(`${column} < DATE_ADD(?, INTERVAL 1 DAY)`);
    params.push(filters.to);
  }
}

function escapeLike(value) {
  return `%${String(value).replace(/[\\%_]/g, "\\$&")}%`;
}

function summaryItem(key, label, value) {
  return { key, label, value };
}

async function loadMessagesReport(filters) {
  const conditions = [];
  const params = [];
  addDateRange(conditions, params, "l.fecha_hora", filters);

  if (filters.status) {
    conditions.push("l.estado = ?");
    params.push(filters.status);
  }
  if (filters.q) {
    const like = escapeLike(filters.q);
    conditions.push(
      "(l.texto_raw LIKE ? OR l.telefono_remitente LIKE ? OR COALESCE(c.nombre, '') LIKE ? OR COALESCE(l.detalle_error, '') LIKE ?)"
    );
    params.push(like, like, like, like);
  }

  const fromClause = `FROM LogMensaje l
    LEFT JOIN ContactoCache c ON c.id_contacto = l.id_contacto`;
  const whereClause = buildWhere(conditions);

  const rows = await query(
    `SELECT l.id_log, l.id_contacto, c.nombre AS contacto_nombre, l.telefono_remitente,
            l.texto_raw, l.estado, l.detalle_error, l.id_pedido, l.fecha_hora
     ${fromClause} ${whereClause}
     ORDER BY l.fecha_hora DESC, l.id_log DESC
     LIMIT ${MAX_ROWS}`,
    params
  );

  const countRows = await query(
    `SELECT l.estado, COUNT(*) AS total
     ${fromClause} ${whereClause}
     GROUP BY l.estado`,
    params
  );
  const counts = { PROCESADO: 0, REVISION_MANUAL: 0, IGNORADO: 0, ERROR: 0 };
  for (const row of countRows) {
    counts[row.estado] = Number(row.total) || 0;
  }
  const total = Object.values(counts).reduce((accumulator, value) => accumulator + value, 0);

  return {
    rows,
    summary: [
      summaryItem("total", "Total de mensajes", total),
      summaryItem("processed", "Procesados", counts.PROCESADO),
      summaryItem("manualReview", "Revisión manual", counts.REVISION_MANUAL),
      summaryItem("ignored", "Ignorados", counts.IGNORADO),
      summaryItem("error", "Con error", counts.ERROR),
    ],
  };
}

async function loadSyncStatusReport(filters) {
  const conditions = [];
  const params = [];
  addDateRange(conditions, params, "q.created_at", filters);

  if (filters.status) {
    conditions.push("q.estado = ?");
    params.push(filters.status);
  }
  if (filters.entity) {
    conditions.push("q.entidad = ?");
    params.push(filters.entity);
  }
  const whereClause = buildWhere(conditions);

  const rows = await query(
    `SELECT q.id_cola, q.entidad, q.id_referencia, q.operacion, q.estado, q.intentos,
            q.ultimo_error, q.created_at, q.updated_at,
            CASE
              WHEN q.entidad = 'PEDIDO' THEN CONCAT('Pedido #', q.id_referencia, COALESCE(CONCAT(' · ', cp.nombre), ''))
              WHEN q.entidad = 'VENTA_POS' THEN CONCAT('Venta POS #', q.id_referencia)
              WHEN q.entidad = 'PRODUCTO' THEN CONCAT('Producto ', COALESCE(pr.nombre, q.id_referencia))
              ELSE CONCAT(q.entidad, ' #', q.id_referencia)
            END AS origen_nombre
     FROM ColaSincronizacion q
     LEFT JOIN Pedido ped
       ON q.entidad = 'PEDIDO' AND ped.id_pedido = CAST(q.id_referencia AS UNSIGNED)
     LEFT JOIN ContactoCache cp ON cp.id_contacto = ped.id_contacto
     LEFT JOIN ProductoCache pr
       ON q.entidad = 'PRODUCTO' AND pr.id_producto = q.id_referencia
     ${whereClause}
     ORDER BY q.id_cola DESC
     LIMIT ${MAX_ROWS}`,
    params
  );

  const countRows = await query(
    `SELECT q.estado, COUNT(*) AS total
     FROM ColaSincronizacion q ${whereClause}
     GROUP BY q.estado`,
    params
  );
  const counts = { PENDIENTE: 0, PROCESADO: 0, ERROR: 0 };
  for (const row of countRows) {
    counts[row.estado] = Number(row.total) || 0;
  }
  const total = counts.PENDIENTE + counts.PROCESADO + counts.ERROR;

  const originRows = await query(
    `SELECT
       (SELECT COUNT(*) FROM Pedido WHERE sincronizado_crm = FALSE) AS pedidos_sin_sync,
       (SELECT COUNT(*) FROM VentaPOS WHERE sincronizado_crm = FALSE) AS ventas_sin_sync`
  );
  const unsyncedOrders = Number(originRows[0]?.pedidos_sin_sync) || 0;
  const unsyncedSales = Number(originRows[0]?.ventas_sin_sync) || 0;

  return {
    rows,
    summary: [
      summaryItem("pending", "Trabajos pendientes", counts.PENDIENTE),
      summaryItem("processed", "Procesados", counts.PROCESADO),
      summaryItem("error", "En error", counts.ERROR),
      summaryItem("total", "Total de trabajos", total),
      summaryItem("unsyncedOrders", "Pedidos sin sincronizar", unsyncedOrders),
      summaryItem("unsyncedSales", "Ventas POS sin sincronizar", unsyncedSales),
    ],
  };
}

async function loadAliasesReport(filters) {
  const conditions = [];
  const params = [];
  if (filters.q) {
    const like = escapeLike(filters.q);
    conditions.push(
      "(a.texto_alias LIKE ? OR p.nombre LIKE ? OR p.codigo_ean13 LIKE ?)"
    );
    params.push(like, like, like);
  }
  const whereClause = buildWhere(conditions);

  const rows = await query(
    `SELECT a.id_alias, a.id_producto, p.nombre AS producto_nombre, p.codigo_ean13,
            a.texto_alias, a.umbral_certeza, p.activo AS producto_activo, a.created_at
     FROM AliasProducto a
     JOIN ProductoCache p ON p.id_producto = a.id_producto
     ${whereClause}
     ORDER BY a.texto_alias ASC, a.id_alias ASC
     LIMIT ${MAX_ROWS}`,
    params
  );

  const aggregateRows = await query(
    `SELECT COUNT(*) AS total,
            COUNT(DISTINCT a.id_producto) AS productos,
            AVG(a.umbral_certeza) AS promedio
     FROM AliasProducto a
     JOIN ProductoCache p ON p.id_producto = a.id_producto
     ${whereClause}`,
    params
  );
  const aggregate = aggregateRows[0] ?? {};
  const averageThreshold =
    aggregate.promedio === null || aggregate.promedio === undefined
      ? null
      : Number(Number(aggregate.promedio).toFixed(2));

  return {
    rows,
    summary: [
      summaryItem("total", "Alias registrados", Number(aggregate.total) || 0),
      summaryItem("products", "Productos con alias", Number(aggregate.productos) || 0),
      summaryItem("averageThreshold", "Umbral promedio", averageThreshold),
    ],
  };
}

async function loadErrorsReport(filters) {
  const messageConditions = ["(l.estado = 'ERROR' OR l.estado = 'REVISION_MANUAL' OR l.estado = 'IGNORADO' OR l.detalle_error IS NOT NULL)"];
  const messageParams = [];
  addDateRange(messageConditions, messageParams, "l.fecha_hora", filters);

  const crmConditions = ["(q.estado = 'ERROR' OR q.intentos > 0 OR q.ultimo_error IS NOT NULL)"];
  const crmParams = [];
  addDateRange(crmConditions, crmParams, "q.updated_at", filters);

  const messageRows = await query(
    `SELECT l.id_log, l.fecha_hora, l.estado, l.detalle_error, l.id_pedido,
            l.telefono_remitente, c.nombre AS contacto_nombre
     FROM LogMensaje l
     LEFT JOIN ContactoCache c ON c.id_contacto = l.id_contacto
     ${buildWhere(messageConditions)}
     ORDER BY l.fecha_hora DESC
     LIMIT ${MAX_ROWS}`,
    messageParams
  );

  const crmRows = await query(
    `SELECT q.id_cola, q.entidad, q.id_referencia, q.operacion, q.estado, q.intentos,
            q.ultimo_error, q.updated_at, c.nombre AS contacto_nombre
     FROM ColaSincronizacion q
     LEFT JOIN Pedido ped
       ON q.entidad = 'PEDIDO' AND ped.id_pedido = CAST(q.id_referencia AS UNSIGNED)
     LEFT JOIN ContactoCache c ON c.id_contacto = ped.id_contacto
     ${buildWhere(crmConditions)}
     ORDER BY q.updated_at DESC
     LIMIT ${MAX_ROWS}`,
    crmParams
  );

  const combined = [];

  if (filters.source !== "CRM") {
    for (const row of messageRows) {
      let category = "ERROR_MENSAJE";
      if (row.estado === "REVISION_MANUAL") category = "REVISION_MANUAL";
      else if (row.estado === "IGNORADO") category = "MENSAJE_IGNORADO";

      combined.push({
        fecha_hora: row.fecha_hora,
        origen: "MENSAJE",
        categoria: category,
        id_referencia: `Log #${row.id_log}${row.id_pedido ? ` · Pedido #${row.id_pedido}` : ""}`,
        contacto_nombre: row.contacto_nombre ?? row.telefono_remitente ?? null,
        detalle: row.detalle_error ?? `Mensaje en estado ${row.estado}.`,
        intentos: null,
      });
    }
  }

  if (filters.source !== "MENSAJE") {
    for (const row of crmRows) {
      combined.push({
        fecha_hora: row.updated_at,
        origen: "CRM",
        categoria: `ERROR_CRM_${row.operacion}`,
        id_referencia: `Cola #${row.id_cola} · ${row.entidad} #${row.id_referencia} (${row.operacion})`,
        contacto_nombre: row.contacto_nombre ?? null,
        detalle:
          row.ultimo_error ?? `Trabajo ${row.estado} con ${Number(row.intentos) || 0} intento(s).`,
        intentos: Number(row.intentos) || 0,
      });
    }
  }

  const search = filters.q ? filters.q.toLowerCase() : null;
  const filtered = search
    ? combined.filter((row) =>
        [
          row.origen,
          row.categoria,
          row.id_referencia,
          row.contacto_nombre,
          row.detalle,
        ].some((value) => String(value ?? "").toLowerCase().includes(search))
      )
    : combined;

  filtered.sort((a, b) => {
    const timeA = a.fecha_hora instanceof Date ? a.fecha_hora.getTime() : new Date(a.fecha_hora).getTime();
    const timeB = b.fecha_hora instanceof Date ? b.fecha_hora.getTime() : new Date(b.fecha_hora).getTime();
    return (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
  });

  const messageErrors = filtered.filter((row) => row.origen === "MENSAJE").length;
  const crmErrors = filtered.filter((row) => row.origen === "CRM").length;

  return {
    rows: filtered.slice(0, MAX_ROWS),
    summary: [
      summaryItem("total", "Total de incidencias", filtered.length),
      summaryItem("messageErrors", "Mensajes / extracción", messageErrors),
      summaryItem("crmErrors", "Sincronización con CRM", crmErrors),
    ],
  };
}

async function loadSuppliersReport(filters) {
  const joinConditions = ["p.id_contacto = c.id_contacto", "p.tipo_orden = 'COMPRA_PROVEEDOR'"];
  const joinParams = [];

  if (filters.from) {
    joinConditions.push("p.fecha_creacion >= ?");
    joinParams.push(filters.from);
  }
  if (filters.to) {
    joinConditions.push("p.fecha_creacion < DATE_ADD(?, INTERVAL 1 DAY)");
    joinParams.push(filters.to);
  }

  const whereConditions = ["c.tipo = 'PROVEEDOR'"];
  const whereParams = [];
  if (filters.q) {
    const like = escapeLike(filters.q);
    whereConditions.push("(c.nombre LIKE ? OR c.telefono_wa LIKE ?)");
    whereParams.push(like, like);
  }

  const rows = await query(
    `SELECT c.id_contacto, c.nombre AS proveedor_nombre, c.telefono_wa,
            COUNT(p.id_pedido) AS total_pedidos,
            COALESCE(SUM(p.monto_total), 0) AS monto_total,
            COALESCE(SUM(CASE WHEN p.estado = 'RECIBIDO' THEN 1 ELSE 0 END), 0) AS recibidos,
            COALESCE(SUM(CASE WHEN p.estado = 'CANCELADO' THEN 1 ELSE 0 END), 0) AS cancelados,
            COALESCE(SUM(CASE WHEN p.estado = 'PENDIENTE_RECEPCION' THEN 1 ELSE 0 END), 0) AS pendientes,
            COALESCE(SUM(CASE WHEN p.estado = 'REVISION_MANUAL' THEN 1 ELSE 0 END), 0) AS revision_manual,
            AVG(CASE
                  WHEN p.estado = 'RECIBIDO' AND p.fecha_recepcion IS NOT NULL
                  THEN TIMESTAMPDIFF(MINUTE, p.fecha_creacion, p.fecha_recepcion)
                END) AS demora_promedio_minutos,
            MAX(p.fecha_creacion) AS ultimo_pedido
     FROM ContactoCache c
     LEFT JOIN Pedido p ON ${joinConditions.join(" AND ")}
     WHERE ${whereConditions.join(" AND ")}
     GROUP BY c.id_contacto, c.nombre, c.telefono_wa
     ORDER BY total_pedidos DESC, c.nombre ASC
     LIMIT ${MAX_ROWS}`,
    [...joinParams, ...whereParams]
  );

  const totals = summarizeSupplierMetrics(rows);

  return {
    rows,
    summary: [
      summaryItem("totalSuppliers", "Proveedores", totals.totalSuppliers),
      summaryItem("totalOrders", "Pedidos a proveedores", totals.totalOrders),
      summaryItem("totalAmount", "Monto total", totals.totalAmount),
      summaryItem("overallFailureRate", "Tasa de fallo global (%)", totals.overallFailureRate),
      summaryItem("averageDeliveryHours", "Demora promedio (hs)", totals.averageDeliveryHours),
    ],
  };
}

async function loadOrdersReport(filters) {
  const conditions = [];
  const params = [];
  addDateRange(conditions, params, "p.fecha_creacion", filters);

  if (filters.status) {
    conditions.push("p.estado = ?");
    params.push(filters.status);
  }
  if (filters.orderType) {
    conditions.push("p.tipo_orden = ?");
    params.push(filters.orderType);
  }
  if (filters.q) {
    const like = escapeLike(filters.q);
    conditions.push(
      "(CAST(p.id_pedido AS CHAR) LIKE ? OR COALESCE(c.nombre, '') LIKE ? OR COALESCE(c.telefono_wa, '') LIKE ? OR COALESCE(p.observaciones, '') LIKE ?)"
    );
    params.push(like, like, like, like);
  }

  const whereClause = buildWhere(conditions);

  const rows = await query(
    `SELECT p.id_pedido, p.id_contacto,
            c.nombre AS contacto_nombre, c.telefono_wa AS contacto_telefono_wa,
            p.tipo_orden, p.estado, p.monto_total, p.observaciones,
            p.sincronizado_crm, p.id_crm, p.fecha_creacion, p.fecha_recepcion,
            (SELECT COUNT(*) FROM DetallePedido d WHERE d.id_pedido = p.id_pedido) AS items_count,
            (SELECT LEFT(GROUP_CONCAT(CONCAT(d.cantidad, 'x ', COALESCE(pr.nombre, d.texto_detectado, 'Sin producto')) SEPARATOR ' | '), 1000)
             FROM DetallePedido d
             LEFT JOIN ProductoCache pr ON pr.id_producto = d.id_producto
             WHERE d.id_pedido = p.id_pedido) AS items_resumen
     FROM Pedido p
     LEFT JOIN ContactoCache c ON c.id_contacto = p.id_contacto
     ${whereClause}
     ORDER BY p.fecha_creacion DESC, p.id_pedido DESC
     LIMIT ${MAX_ROWS}`,
    params
  );

  // Totales exactos sobre todos los pedidos filtrados (no solo sobre las filas
  // devueltas, que están limitadas por MAX_ROWS).
  const aggregateRows = await query(
    `SELECT p.estado, COUNT(*) AS total, COALESCE(SUM(p.monto_total), 0) AS monto
     FROM Pedido p
     LEFT JOIN ContactoCache c ON c.id_contacto = p.id_contacto
     ${whereClause}
     GROUP BY p.estado`,
    params
  );

  let totalOrders = 0;
  let totalAmount = 0;
  const statusCounts = {
    REVISION_MANUAL: 0,
    PENDIENTE_RECEPCION: 0,
    RECIBIDO: 0,
    CONFIRMADO: 0,
    CANCELADO: 0,
  };
  for (const row of aggregateRows) {
    const count = Number(row.total) || 0;
    totalOrders += count;
    totalAmount += Number(row.monto) || 0;
    if (row.estado in statusCounts) statusCounts[row.estado] = count;
  }

  return {
    rows,
    summary: [
      summaryItem("total", "Total de pedidos", totalOrders),
      summaryItem("totalAmount", "Monto total", Number(totalAmount.toFixed(2))),
      summaryItem("received", "Recibidos", statusCounts.RECIBIDO),
      summaryItem("confirmed", "Confirmados", statusCounts.CONFIRMADO),
      summaryItem("pendingReception", "Pendientes de recepción", statusCounts.PENDIENTE_RECEPCION),
      summaryItem("manualReview", "Revisión manual", statusCounts.REVISION_MANUAL),
      summaryItem("cancelled", "Cancelados", statusCounts.CANCELADO),
    ],
  };
}

const LOADERS = {
  messages: loadMessagesReport,
  "sync-status": loadSyncStatusReport,
  aliases: loadAliasesReport,
  errors: loadErrorsReport,
  suppliers: loadSuppliersReport,
  orders: loadOrdersReport,
};

/**
 * Ejecuta un reporte: devuelve filas crudas de la base y el resumen.
 * Los filtros ya deben venir normalizados por `normalizeReportFilters`.
 */
export async function getReportData(reportKey, filters = {}) {
  const definition = getReportDefinition(reportKey);
  if (!definition) {
    throw new Error(`Reporte inválido: ${reportKey}`);
  }

  const loader = LOADERS[reportKey];
  const { rows, summary } = await loader(filters);

  return {
    key: definition.key,
    title: definition.title,
    description: definition.description,
    useCase: definition.useCase,
    generatedAt: new Date().toISOString(),
    filters,
    summary,
    rows,
  };
}
