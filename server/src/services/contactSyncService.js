import { pool } from "../database/db.js";
import { fetchAllEspoRecords } from "./espocrmClient.js";
import { normalizeCanonicalPhone } from "./phoneService.js";

const VALID_CONTACT_TYPES = new Set(["PROVEEDOR", "CLIENTE"]);

/**
 * Obtiene todos los registros activos de `CContact` desde la API REST de EspoCRM.
 * Devuelve `{ records, total }` (ver `fetchAllEspoRecords`).
 */
export async function fetchEspoContacts(options = {}) {
  return fetchAllEspoRecords("CContact", options);
}

/**
 * Convierte y valida un objeto `CContact` de EspoCRM al formato de `ContactoCache`.
 * Devuelve `{ contact, reason }`: `contact` es null cuando el registro no es
 * válido y `reason` explica el motivo del descarte.
 */
function mapEspoContact(raw) {
  const id = String(raw?.id ?? "").trim();
  const phone = normalizeCanonicalPhone(raw?.phoneWA);
  const name = String(raw?.name ?? "").trim().slice(0, 150);
  const type = VALID_CONTACT_TYPES.has(raw?.type) ? raw.type : null;

  if (!id) {
    return { contact: null, reason: "id_invalido" };
  }
  if (!phone) {
    return { contact: null, reason: "telefono_wa_invalido" };
  }
  if (!name) {
    return { contact: null, reason: "nombre_invalido" };
  }
  if (!type) {
    return { contact: null, reason: "tipo_invalido" };
  }

  return {
    contact: {
      id_contacto: id,
      nombre: name,
      telefono_wa: phone,
      tipo: type,
      en_whitelist: Boolean(raw.inWhitelist),
    },
    reason: null,
  };
}

/**
 * Hace upsert de un conjunto de contactos en `ContactoCache` dentro de una transacción.
 * Maneja de forma segura intercambios de número o contactos recreados con distinto `id_contacto`
 * sin violar `PRIMARY KEY (id_contacto)` ni `UNIQUE KEY uq_contacto_telefono_wa (telefono_wa)`.
 *
 * @param {Array<object>} espoContacts Lista cruda de `CContact` desde EspoCRM.
 * @param {{ deactivateMissing?: boolean }} options Si es true, marca `activo = FALSE` los ausentes.
 */
export async function upsertContactsCache(espoContacts, { deactivateMissing = true } = {}) {
  const validContacts = [];
  const skipped = [];
  const seenPhones = new Set();

  for (const raw of espoContacts) {
    const { contact: mapped, reason } = mapEspoContact(raw);
    if (!mapped) {
      skipped.push({ id: raw?.id ?? null, reason });
      continue;
    }
    if (seenPhones.has(mapped.telefono_wa)) {
      skipped.push({ id: mapped.id_contacto, reason: `telefono_duplicado_${mapped.telefono_wa}` });
      continue;
    }
    seenPhones.add(mapped.telefono_wa);
    validContacts.push(mapped);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (validContacts.length > 0) {
      // 1) Liberar teléfonos en filas existentes que colisionen con un id_contacto distinto
      //    (por ejemplo: intercambio de teléfono entre 2 contactos o contacto eliminado y recreado).
      const incomingPhones = validContacts.map((c) => c.telefono_wa);
      const phonePlaceholders = incomingPhones.map(() => "?").join(", ");
      const [existingByPhone] = await conn.query(
        `SELECT id_contacto, telefono_wa FROM ContactoCache WHERE telefono_wa IN (${phonePlaceholders})`,
        incomingPhones
      );

      const expectedIdByPhone = new Map(validContacts.map((c) => [c.telefono_wa, c.id_contacto]));

      for (const row of existingByPhone) {
        const expectedId = expectedIdByPhone.get(row.telefono_wa);
        if (expectedId && expectedId !== row.id_contacto) {
          const parkedPhone = `__OLD_${row.id_contacto}`.slice(0, 32);
          await conn.execute(
            `UPDATE ContactoCache
             SET telefono_wa = ?, activo = FALSE, en_whitelist = FALSE, ultima_sincronizacion = NOW()
             WHERE id_contacto = ?`,
            [parkedPhone, row.id_contacto]
          );
        }
      }

      // 2) Upsert masivo por PRIMARY KEY (id_contacto)
      const valuesSql = validContacts.map(() => "(?, ?, ?, ?, ?, TRUE, NOW())").join(", ");
      const params = validContacts.flatMap((c) => [
        c.id_contacto,
        c.nombre,
        c.telefono_wa,
        c.tipo,
        c.en_whitelist ? 1 : 0,
      ]);

      await conn.execute(
        `INSERT INTO ContactoCache
           (id_contacto, nombre, telefono_wa, tipo, en_whitelist, activo, ultima_sincronizacion)
         VALUES ${valuesSql}
         ON DUPLICATE KEY UPDATE
           nombre = VALUES(nombre),
           telefono_wa = VALUES(telefono_wa),
           tipo = VALUES(tipo),
           en_whitelist = VALUES(en_whitelist),
           activo = TRUE,
           ultima_sincronizacion = NOW()`,
        params
      );

      // 3) Desactivar en caché local los contactos que ya no están activos en EspoCRM
      if (deactivateMissing) {
        const activeIds = validContacts.map((c) => c.id_contacto);
        const idPlaceholders = activeIds.map(() => "?").join(", ");
        await conn.execute(
          `UPDATE ContactoCache
           SET activo = FALSE, en_whitelist = FALSE, ultima_sincronizacion = NOW()
           WHERE id_contacto NOT IN (${idPlaceholders}) AND activo = TRUE`,
          activeIds
        );
      }
    } else if (deactivateMissing) {
      await conn.execute(
        `UPDATE ContactoCache
         SET activo = FALSE, en_whitelist = FALSE, ultima_sincronizacion = NOW()
         WHERE activo = TRUE`
      );
    }

    await conn.commit();

    return {
      synced: validContacts.length,
      skipped,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Sincroniza todos los `CContact` desde EspoCRM hacia `ContactoCache` (upsert completo).
 */
export async function syncContactsFromEspo(options = {}) {
  const { deactivateMissing = true, ...fetchOptions } = options;
  const { records } = await fetchEspoContacts(fetchOptions);
  return upsertContactsCache(records, { deactivateMissing });
}

/**
 * Hace upsert de un único contacto recibido (por ejemplo tras crear/editar desde la UI o webhook).
 */
export async function upsertSingleContact(rawContact) {
  return upsertContactsCache([rawContact], { deactivateMissing: false });
}

/**
 * Desactiva un contacto en `ContactoCache` tras eliminarlo en EspoCRM.
 * No borra la fila física (mismo criterio que el sync al detectar ausentes),
 * así se conserva trazabilidad y el filtro de whitelist de Baileys deja de
 * considerarlo autorizado.
 */
export async function deactivateContactInCache(id) {
  await pool.execute(
    `UPDATE ContactoCache
     SET activo = FALSE, en_whitelist = FALSE, ultima_sincronizacion = NOW()
     WHERE id_contacto = ?`,
    [id]
  );
}
