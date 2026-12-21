import { query } from "../database/db.js";
import { toContactDto } from "../mappers/apiMappers.js";
import { createEspoRecord, deleteEspoRecord, updateEspoRecord } from "../services/espocrmClient.js";
import {
  deactivateContactInCache,
  syncContactsFromEspo,
  upsertSingleContact,
} from "../services/contactSyncService.js";
import { normalizeCanonicalPhone } from "../services/phoneService.js";

const VALID_TYPES = new Set(["PROVEEDOR", "CLIENTE"]);

const CONTACT_SELECT = `SELECT id_contacto, nombre, telefono_wa, tipo, en_whitelist, activo, ultima_sincronizacion
  FROM ContactoCache`;

/** Valida y normaliza el nombre de un contacto (obligatorio, máx. 150). */
function normalizeName(rawName) {
  if (typeof rawName !== "string") return "";
  const name = rawName.trim();
  if (name === "" || name.length > 150) return "";
  return name;
}

/** Valida el tipo de contacto (`PROVEEDOR`/`CLIENTE`). No hay valores por defecto. */
function normalizeType(rawType) {
  if (typeof rawType !== "string") return "";
  const type = rawType.trim().toUpperCase();
  return VALID_TYPES.has(type) ? type : "";
}

/**
 * Traduce errores de escritura de EspoCRM a respuestas del contrato del middleware:
 * 409 duplicado (hook `UniquePhoneWA`), 400 inválido, 404 inexistente, 502 caída.
 */
function respondEspoWriteError(res, error) {
  const status = error?.httpStatus;

  if (status === 409) {
    return res.status(409).json({
      ok: false,
      error: error.espoMessage || "Ya existe otro contacto con ese número de WhatsApp.",
    });
  }
  if (status === 400) {
    return res.status(400).json({
      ok: false,
      error: error.espoMessage || "Datos de contacto inválidos.",
    });
  }
  if (status === 404) {
    return res.status(404).json({ ok: false, error: "Contacto no encontrado en EspoCRM." });
  }
  return res
    .status(502)
    .json({ ok: false, error: error?.message || "No se pudo contactar a EspoCRM." });
}

async function getContactRowById(id) {
  const rows = await query(`${CONTACT_SELECT} WHERE id_contacto = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

/**
 * GET /api/contacts
 * Lista contactos desde `ContactoCache`.
 * Filtros: `?inWhitelist=true|false`, `?type=PROVEEDOR|CLIENTE`, `?q=`, `?includeInactive=true`.
 */
async function listContacts(req, res) {
  try {
    const includeInactive = String(req.query?.includeInactive).toLowerCase() === "true";
    const inWhitelistParam = req.query?.inWhitelist;
    const typeParam = typeof req.query?.type === "string" ? req.query.type.trim().toUpperCase() : "";
    const search = typeof req.query?.q === "string" ? req.query.q.trim() : "";

    if (typeParam !== "" && !VALID_TYPES.has(typeParam)) {
      return res.status(400).json({
        ok: false,
        error: "El parámetro 'type' debe ser 'PROVEEDOR' o 'CLIENTE'.",
      });
    }

    const conditions = [];
    const params = [];

    if (!includeInactive) {
      conditions.push("activo = TRUE");
    }

    if (inWhitelistParam === "true" || inWhitelistParam === "1") {
      conditions.push("en_whitelist = TRUE");
    } else if (inWhitelistParam === "false" || inWhitelistParam === "0") {
      conditions.push("en_whitelist = FALSE");
    }

    if (typeParam !== "") {
      conditions.push("tipo = ?");
      params.push(typeParam);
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

    const items = rows.map(toContactDto);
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
    const { inWhitelist } = req.body ?? {};

    if (!id) {
      return res.status(400).json({ ok: false, error: "ID de contacto inválido." });
    }

    if (typeof inWhitelist !== "boolean") {
      return res.status(400).json({
        ok: false,
        error: "El campo 'inWhitelist' debe ser booleano (true/false).",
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
        inWhitelist,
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

    return res.json({ ok: true, item: toContactDto(rows[0]) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * POST /api/contacts
 * Crea un contacto en EspoCRM (fuente de verdad, vía API REST) y refresca `ContactoCache`.
 */
async function createContact(req, res) {
  try {
    const body = req.body ?? {};
    const name = normalizeName(body.name);
    const phoneWA = normalizeCanonicalPhone(body.phoneWA);
    const type = normalizeType(body.type);
    const { inWhitelist } = body;

    if (!name) {
      return res.status(400).json({
        ok: false,
        error: "El nombre es obligatorio (máx. 150 caracteres).",
      });
    }
    if (!phoneWA) {
      return res.status(400).json({
        ok: false,
        error:
          "Teléfono WhatsApp inválido: debe tener entre 8 y 15 dígitos (sin '+' ni '00' inicial).",
      });
    }
    if (!type) {
      return res.status(400).json({
        ok: false,
        error: "El tipo debe ser 'PROVEEDOR' o 'CLIENTE'.",
      });
    }
    if (inWhitelist !== undefined && typeof inWhitelist !== "boolean") {
      return res.status(400).json({
        ok: false,
        error: "El campo 'inWhitelist' debe ser booleano (true/false).",
      });
    }

    const payload = { name, phoneWA, type };
    if (inWhitelist !== undefined) payload.inWhitelist = inWhitelist;

    let created;
    try {
      created = await createEspoRecord("CContact", payload);
    } catch (error) {
      return respondEspoWriteError(res, error);
    }

    if (!created?.id) {
      return res.status(502).json({
        ok: false,
        error: "EspoCRM no devolvió el ID del contacto creado.",
      });
    }

    await upsertSingleContact({ ...payload, ...created });

    const row = await getContactRowById(created.id);
    return res.status(201).json({ ok: true, item: toContactDto(row) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * PUT /api/contacts/:id
 * Edita un contacto en EspoCRM y refresca `ContactoCache`.
 * Acepta actualización parcial de `name`, `phoneWA`, `type` e `inWhitelist`.
 */
async function updateContact(req, res) {
  try {
    const id = String(req.params?.id ?? "").trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: "ID de contacto inválido." });
    }

    const existing = await getContactRowById(id);
    if (!existing) {
      return res.status(404).json({ ok: false, error: "Contacto no encontrado en caché." });
    }

    const body = req.body ?? {};
    const payload = {};

    if (body.name !== undefined) {
      const name = normalizeName(body.name);
      if (!name) {
        return res.status(400).json({
          ok: false,
          error: "El nombre es obligatorio (máx. 150 caracteres).",
        });
      }
      payload.name = name;
    }

    if (body.phoneWA !== undefined) {
      const phoneWA = normalizeCanonicalPhone(body.phoneWA);
      if (!phoneWA) {
        return res.status(400).json({
          ok: false,
          error:
            "Teléfono WhatsApp inválido: debe tener entre 8 y 15 dígitos (sin '+' ni '00' inicial).",
        });
      }
      payload.phoneWA = phoneWA;
    }

    if (body.type !== undefined) {
      const type = normalizeType(body.type);
      if (!type) {
        return res.status(400).json({
          ok: false,
          error: "El tipo debe ser 'PROVEEDOR' o 'CLIENTE'.",
        });
      }
      payload.type = type;
    }

    if (body.inWhitelist !== undefined) {
      if (typeof body.inWhitelist !== "boolean") {
        return res.status(400).json({
          ok: false,
          error: "El campo 'inWhitelist' debe ser booleano (true/false).",
        });
      }
      payload.inWhitelist = body.inWhitelist;
    }

    if (Object.keys(payload).length === 0) {
      return res.status(400).json({
        ok: false,
        error: "No se enviaron campos para actualizar (name, phoneWA, type, inWhitelist).",
      });
    }

    let updated;
    try {
      updated = await updateEspoRecord("CContact", id, payload);
    } catch (error) {
      return respondEspoWriteError(res, error);
    }

    const currentRaw = {
      id,
      name: existing.nombre,
      phoneWA: existing.telefono_wa,
      type: existing.tipo,
      inWhitelist: Boolean(existing.en_whitelist),
    };
    await upsertSingleContact({ ...currentRaw, ...payload, ...updated, id });

    const row = await getContactRowById(id);
    return res.json({ ok: true, item: toContactDto(row) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * DELETE /api/contacts/:id
 * Elimina el contacto en EspoCRM (borrado lógico) y lo desactiva en `ContactoCache`.
 * No se borra la fila local: se conserva trazabilidad y deja de estar en whitelist.
 */
async function deleteContact(req, res) {
  try {
    const id = String(req.params?.id ?? "").trim();
    if (!id) {
      return res.status(400).json({ ok: false, error: "ID de contacto inválido." });
    }

    const existing = await getContactRowById(id);
    if (!existing) {
      return res.status(404).json({ ok: false, error: "Contacto no encontrado en caché." });
    }

    try {
      await deleteEspoRecord("CContact", id);
    } catch (error) {
      return respondEspoWriteError(res, error);
    }

    await deactivateContactInCache(id);
    return res.json({ ok: true, id });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

export {
  listContacts,
  syncContacts,
  updateWhitelist,
  createContact,
  updateContact,
  deleteContact,
};
