import { query } from "../database/db.js";

const DEFAULT_PENDING_STATUS = "REVISION_MANUAL";
const DEFAULT_PENDING_DETAIL = "Parser pendiente (Fase 2)";

const MAX_WA_MESSAGE_ID_LEN = 128;
const MAX_PHONE_LEN = 32;
const MAX_DETAIL_LEN = 255;

function truncate(value, maxLength) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/**
 * Verifica si un `wa_message_id` ya fue registrado en `LogMensaje`.
 * Evita duplicados ante reintentos de red de WhatsApp/Baileys mientras
 * `idx_log_wa_msg` no sea un índice UNIQUE.
 */
export async function messageAlreadyLogged(waMessageId, { execQuery = query } = {}) {
  const normalizedId = truncate(waMessageId, MAX_WA_MESSAGE_ID_LEN);
  if (!normalizedId) return false;

  const rows = await execQuery(
    "SELECT 1 FROM LogMensaje WHERE wa_message_id = ? LIMIT 1",
    [normalizedId]
  );

  return rows.length > 0;
}

/**
 * Registra en `LogMensaje` los mensajes aceptados por la whitelist.
 * - Ignorados (fuera de whitelist, inactivos, desconocidos, media sin texto)
 *   y errores de consulta no se persisten.
 * - Nunca lanza: ante fallos de MariaDB loguea un warning para no afectar el socket.
 */
export async function recordMessageLog(result, { execQuery = query } = {}) {
  if (!result || result.action !== "accepted") {
    return { saved: false, reason: "skipped" };
  }

  const contactId = result.contact?.id_contacto ?? null;
  const waMessageId = truncate(result.messageId, MAX_WA_MESSAGE_ID_LEN);
  const senderPhone = truncate(result.phone, MAX_PHONE_LEN);
  const rawText = typeof result.text === "string" ? result.text : "";
  const detail = truncate(DEFAULT_PENDING_DETAIL, MAX_DETAIL_LEN);

  if (!senderPhone || !rawText) {
    return { saved: false, reason: "invalid_payload" };
  }

  try {
    if (waMessageId && (await messageAlreadyLogged(waMessageId, { execQuery }))) {
      return { saved: false, reason: "duplicate" };
    }

    const header = await execQuery(
      `INSERT INTO LogMensaje
         (id_contacto, id_pedido, wa_message_id, telefono_remitente, texto_raw, estado, detalle_error)
       VALUES (?, NULL, ?, ?, ?, ?, ?)`,
      [contactId, waMessageId, senderPhone, rawText, DEFAULT_PENDING_STATUS, detail]
    );

    return { saved: true, id: header?.insertId ?? null };
  } catch (err) {
    const message = err?.message ?? String(err);
    console.warn(
      `[WhatsApp][LogMensaje] No se pudo registrar el mensaje ${waMessageId ?? "(sin id)"}: ${message}`
    );
    return { saved: false, reason: "db_error", error: message };
  }
}
