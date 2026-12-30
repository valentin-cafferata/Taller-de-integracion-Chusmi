import {
  toHelpMessageDetailDto,
  toMessageAuditDto,
} from "../mappers/apiMappers.js";
import {
  HelpError,
  normalizeHelpMessageFilters,
} from "../services/helpLogic.js";
import {
  getHelpMessageById,
  getHelpOverview,
  listHelpMessages,
} from "../services/helpService.js";

function parseHelpId(rawId) {
  const text = String(rawId ?? "").trim();
  if (!/^\d+$/.test(text)) return null;

  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function respondHelpError(res, error) {
  if (error instanceof HelpError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Help]", error);
  return res.status(500).json({
    ok: false,
    error: error?.message || "Error interno del módulo de ayuda.",
  });
}

/**
 * GET /api/help/overview
 * Estado de WhatsApp, contadores de mensajes, cola y alertas activas.
 */
async function getOverview(req, res) {
  try {
    const overview = await getHelpOverview();
    return res.json({ ok: true, overview });
  } catch (error) {
    return respondHelpError(res, error);
  }
}

/**
 * GET /api/help/messages?status=&q=&limit=
 * Lista los mensajes interceptados/ignorados para documentación y auditoría.
 */
async function listMessages(req, res) {
  try {
    const filters = normalizeHelpMessageFilters(req.query ?? {});
    const { rows, total } = await listHelpMessages(filters);

    return res.json({
      ok: true,
      filters,
      total,
      items: rows.map(toMessageAuditDto),
    });
  } catch (error) {
    return respondHelpError(res, error);
  }
}

/**
 * GET /api/help/messages/:id
 * Detalle de un mensaje puntual y su pedido asociado (mensaje de origen).
 */
async function getMessage(req, res) {
  try {
    const id = parseHelpId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de mensaje inválido." });
    }

    const row = await getHelpMessageById(id);
    if (!row) {
      return res.status(404).json({ ok: false, error: "Mensaje no encontrado." });
    }

    return res.json({ ok: true, item: toHelpMessageDetailDto(row) });
  } catch (error) {
    return respondHelpError(res, error);
  }
}

export { getOverview, listMessages, getMessage };
