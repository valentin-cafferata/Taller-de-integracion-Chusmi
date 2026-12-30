import { query } from "../database/db.js";
import {
  buildSystemAlerts,
  deriveWhatsAppState,
  MESSAGE_STATUS_GUIDE,
  normalizeMessageCounts,
  WHITELIST_NOTE,
} from "./helpLogic.js";
import { getQueueSummary } from "./syncQueueService.js";
import { getStatus as getWhatsAppStatus } from "./whatsappService.js";

function escapeLike(value) {
  return `%${String(value).replace(/[\\%_]/g, "\\$&")}%`;
}

/**
 * Resumen para el módulo de Ayuda y para las notificaciones globales:
 * estado de WhatsApp, contadores de mensajes, cola offline y alertas activas.
 */
export async function getHelpOverview() {
  const [messageCountRows, queue, unsyncedRows] = await Promise.all([
    query("SELECT estado, COUNT(*) AS total FROM LogMensaje GROUP BY estado"),
    getQueueSummary(),
    query(
      `SELECT
         (SELECT COUNT(*) FROM Pedido WHERE sincronizado_crm = FALSE) AS unsynced_orders,
         (SELECT COUNT(*) FROM VentaPOS WHERE sincronizado_crm = FALSE) AS unsynced_sales`
    ),
  ]);

  const messages = normalizeMessageCounts(messageCountRows);
  const unsyncedOrders = Number(unsyncedRows[0]?.unsynced_orders) || 0;
  const unsyncedSales = Number(unsyncedRows[0]?.unsynced_sales) || 0;
  const whatsapp = getWhatsAppStatus();
  const alerts = buildSystemAlerts({
    whatsapp,
    queue,
    unsyncedOrders,
    unsyncedSales,
  });

  return {
    generatedAt: new Date().toISOString(),
    whatsapp,
    whatsappState: deriveWhatsAppState(whatsapp),
    messages,
    messageGuide: MESSAGE_STATUS_GUIDE.map((entry) => ({ ...entry })),
    whitelistNote: WHITELIST_NOTE,
    queue,
    unsyncedOrders,
    unsyncedSales,
    alerts,
  };
}

/**
 * Lista mensajes registrados (`LogMensaje`) con datos del contacto y filtros
 * opcionales por estado o búsqueda. Más recientes primero.
 */
export async function listHelpMessages(filters = {}) {
  const { status = null, q = null, limit = 50 } = filters;
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push("l.estado = ?");
    params.push(status);
  }

  if (q) {
    const like = escapeLike(q);
    conditions.push(
      "(l.texto_raw LIKE ? OR l.telefono_remitente LIKE ? OR COALESCE(c.nombre, '') LIKE ? OR COALESCE(l.detalle_error, '') LIKE ?)"
    );
    params.push(like, like, like, like);
  }

  const fromClause = `FROM LogMensaje l
    LEFT JOIN ContactoCache c ON c.id_contacto = l.id_contacto`;
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

  const [rows, countRows] = await Promise.all([
    query(
      `SELECT l.id_log, l.id_contacto, c.nombre AS contacto_nombre, l.telefono_remitente,
              l.texto_raw, l.estado, l.detalle_error, l.id_pedido, l.fecha_hora
       ${fromClause} ${whereClause}
       ORDER BY l.fecha_hora DESC, l.id_log DESC
       LIMIT ${safeLimit}`,
      params
    ),
    query(
      `SELECT COUNT(*) AS total ${fromClause} ${whereClause}`,
      params
    ),
  ]);

  return { rows, total: Number(countRows[0]?.total) || 0 };
}

/**
 * Devuelve un mensaje por id junto con el pedido asociado (si existe) para
 * redirigir al mensaje de origen desde el detalle de un pedido.
 */
export async function getHelpMessageById(id) {
  const rows = await query(
    `SELECT l.id_log, l.id_contacto, c.nombre AS contacto_nombre, l.telefono_remitente,
            l.texto_raw, l.estado, l.detalle_error, l.id_pedido, l.fecha_hora,
            l.wa_message_id,
            p.estado AS pedido_estado, p.tipo_orden AS pedido_tipo_orden,
            p.fecha_creacion AS pedido_fecha_creacion
     FROM LogMensaje l
     LEFT JOIN ContactoCache c ON c.id_contacto = l.id_contacto
     LEFT JOIN Pedido p ON p.id_pedido = l.id_pedido
     WHERE l.id_log = ?
     LIMIT 1`,
    [id]
  );

  return rows[0] ?? null;
}
