const path = require("path");
const { pool } = require("../database/db");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const VALID_CONTACT_TYPES = new Set(["PROVEEDOR", "CLIENTE"]);

/**
 * Normaliza un número de WhatsApp dejando solo dígitos (máx. 32 caracteres).
 */
function normalizePhoneWA(rawPhone) {
  if (!rawPhone) return "";
  return String(rawPhone).replace(/\D+/g, "").slice(0, 32);
}

/**
 * Obtiene todos los registros activos de `CContact` desde la API REST de EspoCRM.
 */
async function fetchEspoContacts({
  baseUrl = process.env.ESPOCRM_URL,
  apiKey = process.env.ESPOCRM_API_KEY,
  pageSize = 200,
} = {}) {
  if (!baseUrl || !apiKey) {
    throw new Error("Faltan ESPOCRM_URL o ESPOCRM_API_KEY en las variables de entorno.");
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const headers = {
    "X-Api-Key": apiKey,
    "Content-Type": "application/json",
  };

  const contacts = [];
  let offset = 0;

  while (true) {
    const url = `${normalizedBase}/CContact?maxSize=${pageSize}&offset=${offset}`;
    const res = await fetch(url, { headers });

    if (!res.ok) {
      throw new Error(`Error al consultar CContact en EspoCRM: ${res.status} ${await res.text()}`);
    }

    const data = await res.json();
    const list = Array.isArray(data.list) ? data.list : [];
    contacts.push(...list);

    if (list.length < pageSize || contacts.length >= (data.total ?? contacts.length)) {
      break;
    }

    offset += list.length;
  }

  return contacts;
}

/**
 * Convierte y valida un objeto `CContact` de EspoCRM al formato de `ContactoCache`.
 */
function mapEspoContact(raw) {
  const id = String(raw?.id ?? "").trim();
  const phone = normalizePhoneWA(raw?.phoneWA);
  const name = String(raw?.name ?? "").trim().slice(0, 150);
  const type = VALID_CONTACT_TYPES.has(raw?.type) ? raw.type : null;

  if (!id || !phone || !name || !type) {
    return null;
  }

  return {
    id_contacto: id,
    nombre: name,
    telefono_wa: phone,
    tipo: type,
    en_whitelist: Boolean(raw.inWhitelist),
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
async function upsertContactsCache(espoContacts, { deactivateMissing = true } = {}) {
  const validContacts = [];
  const skipped = [];
  const seenPhones = new Set();

  for (const raw of espoContacts) {
    const mapped = mapEspoContact(raw);
    if (!mapped) {
      skipped.push({ id: raw?.id ?? null, reason: "campos_incompletos_o_invalidos" });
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
async function syncContactsFromEspo(options = {}) {
  const contacts = await fetchEspoContacts(options);
  return upsertContactsCache(contacts, options);
}

/**
 * Hace upsert de un único contacto recibido (por ejemplo tras crear/editar desde la UI o webhook).
 */
async function upsertSingleContact(rawContact) {
  return upsertContactsCache([rawContact], { deactivateMissing: false });
}

module.exports = {
  normalizePhoneWA,
  fetchEspoContacts,
  upsertContactsCache,
  syncContactsFromEspo,
  upsertSingleContact,
};
