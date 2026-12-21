import { pool, query } from "../database/db.js";
import { messageAlreadyLogged } from "./messageLogService.js";
import { parseOrderMessage } from "./orderParserService.js";

const MAX_WA_MESSAGE_ID_LEN = 128;
const MAX_PHONE_LEN = 32;
const MAX_DETAIL_LEN = 255;
const MAX_OBSERVACIONES_LEN = 500;
const MAX_DETECTADO_LEN = 255;

const VALID_CONTACT_TYPES = new Set(["PROVEEDOR", "CLIENTE"]);

function truncate(value, maxLength) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

async function loadParserCatalog() {
  const products = await query(
    `SELECT id_producto, codigo_ean13, nombre, precio_venta
     FROM ProductoCache
     WHERE activo = TRUE`
  );
  const aliases = await query(
    `SELECT a.id_producto, a.texto_alias, a.umbral_certeza
     FROM AliasProducto a
     INNER JOIN ProductoCache p
       ON p.id_producto = a.id_producto AND p.activo = TRUE`
  );
  return { products, aliases };
}

async function insertLog(executor, payload) {
  const [result] = await executor.execute(
    `INSERT INTO LogMensaje
       (id_contacto, id_pedido, wa_message_id, telefono_remitente, texto_raw, estado, detalle_error)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      payload.contactId,
      payload.pedidoId,
      payload.waMessageId,
      payload.senderPhone,
      payload.rawText,
      payload.estado,
      truncate(payload.detail, MAX_DETAIL_LEN),
    ]
  );
  return result.insertId;
}

/**
 * Procesa un mensaje aceptado por la whitelist:
 * 1. Deduplica por `wa_message_id`.
 * 2. Corre el parser de lenguaje informal con el catálogo local.
 * 3. Persiste en una transacción:
 *    - `IGNORADO`: solo `LogMensaje` (sin productos ni cantidades).
 *    - `PROCESADO` (proveedor, todo nítido): `Pedido` en `PENDIENTE_RECEPCION`
 *      + `DetallePedido` + `LogMensaje` en `PROCESADO`.
 *    - `REVISION_MANUAL` (datos dudosos o venta mayorista): `Pedido` en
 *      `REVISION_MANUAL` + `DetallePedido` + `LogMensaje` en `REVISION_MANUAL`.
 *
 * Nunca lanza: si falla la base o el parser, deja un `LogMensaje` en `ERROR`
 * (si se puede) y devuelve `{ saved: false, reason: "error" }` para no cortar
 * el socket de Baileys.
 */
export async function processAcceptedMessage(result) {
  if (!result || result.action !== "accepted") {
    return { saved: false, reason: "skipped" };
  }

  const contactId = result.contact?.id_contacto ?? null;
  const contactType = result.contact?.tipo ?? null;
  const senderPhone = truncate(result.phone, MAX_PHONE_LEN);
  const rawText = typeof result.text === "string" ? result.text : "";
  const waMessageId = truncate(result.messageId, MAX_WA_MESSAGE_ID_LEN);

  if (!contactId || !senderPhone || !rawText) {
    return { saved: false, reason: "invalid_payload" };
  }

  if (!VALID_CONTACT_TYPES.has(contactType)) {
    return { saved: false, reason: "invalid_contact_type" };
  }

  try {
    if (waMessageId && (await messageAlreadyLogged(waMessageId))) {
      return { saved: false, reason: "duplicate" };
    }

    const { products, aliases } = await loadParserCatalog();
    const parsed = parseOrderMessage(rawText, {
      contactType,
      products,
      aliases,
    });

    const conn = await pool.getConnection();

    try {
      await conn.beginTransaction();

      if (waMessageId) {
        const [duplicates] = await conn.execute(
          "SELECT id_log FROM LogMensaje WHERE wa_message_id = ? LIMIT 1 FOR UPDATE",
          [waMessageId]
        );
        if (duplicates.length > 0) {
          await conn.rollback();
          return { saved: false, reason: "duplicate" };
        }
      }

      if (parsed.status === "IGNORADO") {
        const idLog = await insertLog(conn, {
          contactId,
          pedidoId: null,
          waMessageId,
          senderPhone,
          rawText,
          estado: "IGNORADO",
          detail: parsed.detail,
        });
        await conn.commit();

        console.log(
          `[Parser] Mensaje ${waMessageId ?? "(sin id)"} IGNORADO: ${parsed.detail}`
        );
        return { saved: true, status: "IGNORADO", idLog };
      }

      const pedidoEstado =
        parsed.status === "PROCESADO" ? "PENDIENTE_RECEPCION" : "REVISION_MANUAL";
      const observaciones =
        pedidoEstado === "REVISION_MANUAL"
          ? truncate(parsed.reviewReasons.join("; "), MAX_OBSERVACIONES_LEN)
          : null;

      const [pedidoResult] = await conn.execute(
        `INSERT INTO Pedido
           (id_contacto, tipo_orden, estado, monto_total, observaciones)
         VALUES (?, ?, ?, ?, ?)`,
        [contactId, parsed.orderType, pedidoEstado, parsed.total, observaciones]
      );
      const pedidoId = pedidoResult.insertId;

      for (const item of parsed.items) {
        await conn.execute(
          `INSERT INTO DetallePedido
             (id_pedido, id_producto, texto_detectado, cantidad, precio_unitario)
           VALUES (?, ?, ?, ?, ?)`,
          [
            pedidoId,
            item.productId ?? null,
            truncate(item.rawText, MAX_DETECTADO_LEN),
            item.quantity ?? 1,
            item.unitPrice ?? 0,
          ]
        );
      }

      const idLog = await insertLog(conn, {
        contactId,
        pedidoId,
        waMessageId,
        senderPhone,
        rawText,
        estado: parsed.status,
        detail: parsed.detail,
      });

      await conn.commit();

      console.log(
        `[Parser] Mensaje ${waMessageId ?? "(sin id)"}: Pedido #${pedidoId} ${parsed.orderType} -> ${pedidoEstado} (${parsed.items.length} ítems, total $${parsed.total}).`
      );

      return {
        saved: true,
        status: parsed.status,
        idPedido: pedidoId,
        idLog,
        orderType: parsed.orderType,
        pedidoEstado,
        total: parsed.total,
        items: parsed.items.length,
      };
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }
  } catch (error) {
    const message = error?.message ?? String(error);
    console.warn(
      `[Parser] Error procesando el mensaje ${waMessageId ?? "(sin id)"}: ${message}`
    );

    try {
      await insertLog(pool, {
        contactId,
        pedidoId: null,
        waMessageId,
        senderPhone,
        rawText,
        estado: "ERROR",
        detail: message,
      });
    } catch (logError) {
      console.warn(
        `[Parser] Tampoco se pudo registrar el error en LogMensaje: ${logError?.message ?? logError}`
      );
    }

    return { saved: false, reason: "error", error: message };
  }
}
