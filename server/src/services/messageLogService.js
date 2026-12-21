import { query } from "../database/db.js";

const MAX_WA_MESSAGE_ID_LEN = 128;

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
