import { query } from "../database/db.js";
import { updateEspoRecord } from "../services/espocrmClient.js";
import { syncContactsFromEspo, upsertSingleContact } from "../services/contactSyncService.js";

const VALID_TYPES = new Set(["PROVEEDOR", "CLIENTE"]);

function formatContactRow(row) {
  return {
    ...row,
    en_whitelist: Boolean(row.en_whitelist),
    activo: Boolean(row.activo),
  };
}

/**
 * GET /api/contacts
 * Lista contactos desde `ContactoCache` (soporta `?whitelist=true|false`, `?tipo=`, `?q=`, `?includeInactive=true`).
 */
async function listContacts(req, res) {
  try {
    const includeInactive = String(req.query?.includeInactive).toLowerCase() === "true";
    const whitelistParam = req.query?.whitelist;
    const tipoParam = typeof req.query?.tipo === "string" ? req.query.tipo.trim().toUpperCase() : "";
    const search = typeof req.query?.q === "string" ? req.query.q.trim() : "";

    if (tipoParam !== "" && !VALID_TYPES.has(tipoParam)) {
      return res.status(400).json({
        ok: false,
        error: "El parámetro 'tipo' debe ser 'PROVEEDOR' o 'CLIENTE'.",
      });
    }

    const conditions = [];
    const params = [];

    if (!includeInactive) {
      conditions.push("activo = TRUE");
    }

    if (whitelistParam === "true" || whitelistParam === "1") {
      conditions.push("en_whitelist = TRUE");
    } else if (whitelistParam === "false" || whitelistParam === "0") {
      conditions.push("en_whitelist = FALSE");
    }

    if (tipoParam !== "") {
      conditions.push("tipo = ?");
      params.push(tipoParam);
    }

    if (search !== "") {
      conditions.push("(nombre LIKE ? OR telefono_wa LIKE ?)");
      const pattern = `%${search}%`;
      params.push(pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const rows = await query(
      `SELECT id_contacto, nombre, telefono_wa, tipo, en_whitelist, activo, ultima_sincronizacion
       FROM ContactoCache
       ${whereClause}
       ORDER BY nombre ASC`,
      params
    );

    const items = rows.map(formatContactRow);
    return res.json({ ok: true, total: items.length, items });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * POST /api/contacts/sync
 * Fuerza la sincronización de `CContact` desde EspoCRM hacia `ContactoCache`.
 */
async function syncContacts(req, res) {
  try {
    const result = await syncContactsFromEspo();
    return res.json({ ok: true, ...result });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message });
  }
}

/**
 * PATCH /api/contacts/:id/whitelist
 * Activa o desactiva `inWhitelist` en EspoCRM y actualiza `ContactoCache`.
 */
async function updateWhitelist(req, res) {
  try {
    const id = String(req.params?.id ?? "").trim();
    const { en_whitelist: enWhitelist } = req.body ?? {};

    if (!id) {
      return res.status(400).json({ ok: false, error: "ID de contacto inválido." });
    }

    if (typeof enWhitelist !== "boolean") {
      return res.status(400).json({
        ok: false,
        error: "El campo 'en_whitelist' debe ser booleano (true/false).",
      });
    }

    const existing = await query(
      "SELECT id_contacto FROM ContactoCache WHERE id_contacto = ? LIMIT 1",
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({ ok: false, error: "Contacto no encontrado en caché." });
    }

    let updatedEspoContact;
    try {
      updatedEspoContact = await updateEspoRecord("CContact", id, {
        inWhitelist: enWhitelist,
      });
    } catch (error) {
      if (error.httpStatus === 404) {
        return res.status(404).json({ ok: false, error: "Contacto no encontrado en EspoCRM." });
      }
      return res.status(502).json({ ok: false, error: error.message });
    }

    await upsertSingleContact(updatedEspoContact);

    const rows = await query(
      `SELECT id_contacto, nombre, telefono_wa, tipo, en_whitelist, activo, ultima_sincronizacion
       FROM ContactoCache
       WHERE id_contacto = ?
       LIMIT 1`,
      [id]
    );

    return res.json({ ok: true, item: formatContactRow(rows[0]) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

export {
  listContacts,
  syncContacts,
  updateWhitelist,
};
