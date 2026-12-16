import makeWASocket, {
  Browsers,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";

import { env } from "../config/env.js";

// Baileys es muy verboso (loguea cada evento, clave y grupo). Silenciamos su
// logger y logueamos nosotros solo lo relevante.
const baileysLogger = pino({ level: "silent" });

// Estado en memoria del módulo (singleton). No persiste: se reconstruye al
// arrancar. Lo único que persiste es la sesión en `env.whatsapp.authDir`.
const state = {
  sock: null,
  connected: false,
  user: null,
  qrDataUrl: null,
  lastDisconnectAt: null,
  lastError: null,
  starting: null,
  stopping: false,
};

function normalizeUser(user) {
  if (!user) return null;
  return {
    id: user.id ?? null,
    name: user.name ?? null,
  };
}

/**
 * Snapshot del estado de la conexión para la API (`GET /api/whatsapp/status`).
 */
export function getStatus() {
  return {
    enabled: env.whatsapp.enabled,
    connected: state.connected,
    user: state.user,
    qrAvailable: Boolean(state.qrDataUrl),
    lastDisconnectAt: state.lastDisconnectAt,
    lastError: state.lastError,
  };
}

/**
 * QR actual como data URL, o `null` si no hay.
 * La captura y el render del QR se implementan en el Paso 2.
 */
export function getQr() {
  return state.qrDataUrl;
}

/**
 * Inicia la conexión con WhatsApp (Baileys).
 * - Idempotente: si ya hay un socket abierto no crea otro.
 * - No lanza: devuelve `{ ok: false, reason }` si está deshabilitado o falla.
 */
export async function startWhatsApp() {
  if (!env.whatsapp.enabled) {
    return { ok: false, reason: "disabled" };
  }

  if (state.sock) {
    return { ok: true, alreadyRunning: true };
  }

  if (state.starting) {
    return state.starting;
  }

  state.starting = startInternal().finally(() => {
    state.starting = null;
  });

  return state.starting;
}

async function startInternal() {
  try {
    state.stopping = false;

    const { state: authState, saveCreds } = await useMultiFileAuthState(
      env.whatsapp.authDir
    );

    // La versión de WhatsApp Web cambia seguido; si no la podemos consultar,
    // seguimos con la que trae Baileys incorporada.
    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch (err) {
      console.warn(
        "[WhatsApp] No se pudo consultar la última versión de WhatsApp; uso la embebida:",
        err?.message ?? err
      );
    }

    const sock = makeWASocket({
      version,
      auth: authState,
      logger: baileysLogger,
      browser: Browsers.ubuntu("Chrome"),
      // No marcar "en línea" al conectar: es un escuchador, no un operador.
      markOnlineOnConnect: false,
      // No descargar todo el historial: solo nos interesan los mensajes nuevos.
      syncFullHistory: false,
      // En v7 `printQRInTerminal` quedó deprecado: el QR lo mostramos nosotros (Paso 2).
    });

    state.sock = sock;
    state.lastError = null;

    // Guardar credenciales actualizadas (pre-keys, sesiones) en `authDir`.
    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", (update) => {
      try {
        handleConnectionUpdate(sock, update);
      } catch (err) {
        console.warn(
          "[WhatsApp] Error procesando connection.update:",
          err?.message ?? err
        );
      }
    });

    console.log("[WhatsApp] Socket iniciado; esperando conexión...");
    return { ok: true };
  } catch (err) {
    state.lastError = err?.message ?? String(err);
    state.sock = null;
    console.warn("[WhatsApp] No se pudo iniciar el socket:", state.lastError);
    return { ok: false, reason: "error", error: state.lastError };
  }
}

function handleConnectionUpdate(sock, update) {
  const { connection, lastDisconnect } = update;

  if (connection === "open") {
    state.connected = true;
    state.user = normalizeUser(sock.user);
    state.lastError = null;
    console.log(
      `[WhatsApp] Conectado como ${state.user?.name ?? "(sin nombre)"} (${state.user?.id ?? "?"}).`
    );
    return;
  }

  if (connection === "close") {
    state.connected = false;
    state.user = null;

    // Solo soltamos la referencia si el socket cerrado sigue siendo el actual.
    if (state.sock === sock) {
      state.sock = null;
    }

    if (state.stopping) {
      console.log("[WhatsApp] Conexión cerrada manualmente.");
      return;
    }

    state.lastDisconnectAt = new Date().toISOString();

    const statusCode = lastDisconnect?.error?.output?.statusCode;
    state.lastError =
      lastDisconnect?.error?.message ??
      `Conexión cerrada (código ${statusCode ?? "desconocido"}).`;

    console.warn(
      `[WhatsApp] Conexión cerrada (código ${statusCode ?? "desconocido"}): ${state.lastError}`
    );
    // Paso 2: reconectar acá según DisconnectReason (salvo loggedOut).
  }
}

/**
 * Cierra el socket actual (si lo hay). No lanza si ya estaba cerrado.
 */
export async function stopWhatsApp() {
  const sock = state.sock;
  state.sock = null;
  state.connected = false;
  state.user = null;
  state.stopping = true;

  if (!sock) {
    return { ok: true };
  }

  try {
    await sock.end(undefined);
  } catch (err) {
    console.warn("[WhatsApp] Error al cerrar el socket:", err?.message ?? err);
  }
  return { ok: true };
}
