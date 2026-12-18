import {
  getQr,
  getStatus,
  startWhatsApp,
  stopWhatsApp,
} from "../services/whatsappService.js";

/**
 * GET /api/whatsapp/status
 * Devuelve el estado actual de la conexión de WhatsApp (Baileys).
 */
function getWhatsAppStatus(req, res) {
  return res.json({ ok: true, ...getStatus() });
}

/**
 * GET /api/whatsapp/qr
 * Devuelve el código QR actual como data URL, o `null` si no hay QR disponible.
 */
function getWhatsAppQr(req, res) {
  return res.json({ ok: true, qr: getQr() });
}

/**
 * POST /api/whatsapp/start
 * Inicia el socket de Baileys (idempotente). Requiere `WHATSAPP_ENABLED=true`.
 */
async function startWhatsAppHandler(req, res) {
  const result = await startWhatsApp();

  if (!result.ok) {
    if (result.reason === "disabled") {
      return res.status(409).json({
        ok: false,
        error: "WhatsApp está deshabilitado en el servidor (WHATSAPP_ENABLED=false).",
      });
    }
    return res.status(502).json({
      ok: false,
      error: result.error || "No se pudo iniciar la conexión de WhatsApp.",
    });
  }

  return res.json({
    ok: true,
    alreadyRunning: Boolean(result.alreadyRunning),
    ...getStatus(),
  });
}

/**
 * POST /api/whatsapp/stop
 * Detiene el socket actual y cancela reconexiones pendientes (no borra la sesión).
 */
async function stopWhatsAppHandler(req, res) {
  await stopWhatsApp();
  return res.json({ ok: true, ...getStatus() });
}

export {
  getWhatsAppStatus,
  getWhatsAppQr,
  startWhatsAppHandler,
  stopWhatsAppHandler,
};
