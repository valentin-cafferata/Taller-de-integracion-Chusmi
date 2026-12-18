import { query } from "../database/db.js";

const WHATSAPP_USER_SUFFIX = "@s.whatsapp.net";
const WHATSAPP_LID_SUFFIX = "@lid";
const IGNORED_JID_SUFFIXES = ["@g.us", "@broadcast", "@newsletter"];
const CANONICAL_PHONE_REGEX = /^\d{8,15}$/;
const MAX_UNWRAP_DEPTH = 5;
const PREVIEW_MAX_LENGTH = 80;

const MESSAGE_WRAPPERS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "documentWithCaptionMessage",
];

/**
 * Determina si un JID pertenece a un origen que el escuchador debe ignorar
 * (grupos, estados/difusión o canales).
 */
export function isIgnoredJid(jid) {
  if (!jid || typeof jid !== "string") return true;
  if (jid === "status@broadcast") return true;
  return IGNORED_JID_SUFFIXES.some((suffix) => jid.endsWith(suffix));
}

/**
 * Extrae un teléfono canónico (solo dígitos, 8-15, sin `+` ni `00` inicial)
 * desde un JID `@s.whatsapp.net` (ej: `5491155550101:12@s.whatsapp.net`).
 * Devuelve `null` si no cumple el formato.
 */
export function extractPhoneFromJid(jid) {
  if (!jid || typeof jid !== "string" || !jid.endsWith(WHATSAPP_USER_SUFFIX)) {
    return null;
  }

  const userPart = jid.split("@")[0].split(":")[0];
  if (!/^\d+$/.test(userPart)) {
    return null;
  }

  const normalized = userPart.replace(/^00/, "");
  return CANONICAL_PHONE_REGEX.test(normalized) ? normalized : null;
}

/**
 * Resuelve el teléfono canónico del remitente desde `msg.key`.
 * En Baileys v7 muchos chats llegan como `@lid` y traen el JID telefónico
 * en `key.remoteJidAlt`.
 */
export function resolveSenderPhone(key) {
  const remoteJid = key?.remoteJid ?? null;

  if (typeof remoteJid === "string" && remoteJid.endsWith(WHATSAPP_USER_SUFFIX)) {
    const phone = extractPhoneFromJid(remoteJid);
    return phone
      ? { phone, source: "remoteJid", reason: null }
      : { phone: null, source: "remoteJid", reason: "invalid_phone" };
  }

  if (typeof remoteJid === "string" && remoteJid.endsWith(WHATSAPP_LID_SUFFIX)) {
    const altJid = key?.remoteJidAlt ?? null;
    if (!altJid) {
      return { phone: null, source: "lid", reason: "lid_without_alt" };
    }
    const phone = extractPhoneFromJid(altJid);
    return phone
      ? { phone, source: "remoteJidAlt", reason: null }
      : { phone: null, source: "remoteJidAlt", reason: "invalid_phone" };
  }

  return { phone: null, source: "unknown", reason: "unsupported_jid" };
}

/**
 * Desenvuelve contenedores anidados de WhatsApp (mensajes temporales,
 * "ver una vez", documento con epígrafe).
 */
export function unwrapMessageContent(message) {
  let current = message;

  for (let depth = 0; depth < MAX_UNWRAP_DEPTH; depth += 1) {
    if (!current || typeof current !== "object") return null;

    let unwrapped = null;
    for (const wrapper of MESSAGE_WRAPPERS) {
      const inner = current[wrapper]?.message;
      if (inner && typeof inner === "object") {
        unwrapped = inner;
        break;
      }
    }

    if (!unwrapped) break;
    current = unwrapped;
  }

  return current && typeof current === "object" ? current : null;
}

/**
 * Extrae el texto plano (o caption) de un mensaje de WhatsApp.
 * Devuelve `null` si no hay texto (p. ej. sticker, audio, reacción, protocolo).
 */
export function extractMessageText(message) {
  const content = unwrapMessageContent(message);
  if (!content) return null;

  const rawText =
    content.conversation ??
    content.extendedTextMessage?.text ??
    content.imageMessage?.caption ??
    content.videoMessage?.caption ??
    content.documentMessage?.caption ??
    null;

  if (typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Busca un contacto en la caché local `ContactoCache` por teléfono canónico.
 * Usa el índice único `uq_contacto_telefono_wa` sin consultar a EspoCRM.
 */
export async function findContactByPhone(phone) {
  const rows = await query(
    `SELECT id_contacto, nombre, telefono_wa, tipo, en_whitelist, activo
     FROM ContactoCache
     WHERE telefono_wa = ?
     LIMIT 1`,
    [phone]
  );

  return rows[0] ?? null;
}

function previewText(text) {
  const singleLine = text.replace(/\s+/g, " ");
  if (singleLine.length <= PREVIEW_MAX_LENGTH) return singleLine;
  return `${singleLine.slice(0, PREVIEW_MAX_LENGTH)}…`;
}

/**
 * Evalúa un mensaje individual de `messages.upsert` contra las reglas de
 * filtrado y whitelist. Devuelve un resultado estructurado (pensado para
 * encadenar el Paso 5 `LogMensaje` y el parser de Fase 2) o `null` si debe
 * descartarse en silencio (propios, grupos, estados, canales).
 */
export async function processIncomingMessage(
  msg,
  { lookupContact = findContactByPhone, onResult } = {}
) {
  const key = msg?.key;
  const remoteJid = key?.remoteJid;

  if (!remoteJid || !msg?.message) return null;
  if (key.fromMe) return null;
  if (isIgnoredJid(remoteJid)) return null;

  const messageId = key.id ?? null;
  const { phone, source, reason: phoneReason } = resolveSenderPhone(key);

  let result;

  if (!phone) {
    result = {
      action: "ignored",
      reason: phoneReason,
      messageId,
      phone: null,
      source,
      text: null,
      contact: null,
      remoteJid,
    };
  } else {
    const text = extractMessageText(msg.message);

    if (!text) {
      result = {
        action: "ignored",
        reason: "empty_text",
        messageId,
        phone,
        source,
        text: null,
        contact: null,
        remoteJid,
      };
    } else {
      let contact;
      try {
        contact = await lookupContact(phone);
      } catch (err) {
        result = {
          action: "error",
          reason: "db_error",
          messageId,
          phone,
          source,
          text,
          contact: null,
          remoteJid,
          error: err?.message ?? String(err),
        };
      }

      if (!result) {
        if (!contact) {
          result = {
            action: "ignored",
            reason: "not_found",
            messageId,
            phone,
            source,
            text,
            contact: null,
            remoteJid,
          };
        } else if (!contact.activo) {
          result = {
            action: "ignored",
            reason: "inactive",
            messageId,
            phone,
            source,
            text,
            contact,
            remoteJid,
          };
        } else if (!contact.en_whitelist) {
          result = {
            action: "ignored",
            reason: "not_whitelisted",
            messageId,
            phone,
            source,
            text,
            contact,
            remoteJid,
          };
        } else {
          result = {
            action: "accepted",
            reason: "whitelisted",
            messageId,
            phone,
            source,
            text,
            contact,
            remoteJid,
          };
        }
      }
    }
  }

  if (typeof onResult === "function") {
    await onResult(result);
  }

  return result;
}

function logResult(result) {
  if (!result) return;

  if (result.action === "accepted") {
    console.log(
      `[WhatsApp][Whitelist OK] ${result.contact.nombre} (${result.contact.tipo}, ${result.phone}): "${previewText(result.text)}"`
    );
    return;
  }

  if (result.action === "error") {
    console.warn(
      `[WhatsApp][Error] Falló consulta de whitelist para ${result.phone ?? result.remoteJid}: ${result.error}`
    );
    return;
  }

  if (result.reason !== "empty_text") {
    console.log(
      `[WhatsApp][Ignorado:${result.reason}] ${result.phone ?? result.remoteJid}`
    );
  }
}

/**
 * Handler para el evento `messages.upsert` de Baileys.
 * Solo procesa eventos en tiempo real (`type === "notify"`).
 */
export async function handleMessagesUpsert(event, options = {}) {
  if (event?.type !== "notify" || !Array.isArray(event.messages)) {
    return [];
  }

  const results = [];

  for (const msg of event.messages) {
    try {
      const result = await processIncomingMessage(msg, options);
      if (result) {
        logResult(result);
        results.push(result);
      }
    } catch (err) {
      console.warn(
        "[WhatsApp] Error inesperado procesando mensaje entrante:",
        err?.message ?? err
      );
    }
  }

  return results;
}
