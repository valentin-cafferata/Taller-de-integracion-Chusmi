import { rm } from "node:fs/promises";

import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";

import { env } from "../config/env.js";
import { handleMessagesUpsert } from "./messageListenerService.js";
import { processAcceptedMessage } from "./orderProcessingService.js";

// Baileys es muy verboso (loguea cada evento, clave y grupo). Silenciamos su
// logger y logueamos nosotros solo lo relevante.
const baileysLogger = pino({ level: "silent" });

const RECONNECT_BASE_DELAY_MS = 2000;
const RECONNECT_MAX_DELAY_MS = 30000;

// Estado en memoria del módulo (singleton). No persiste: se reconstruye al
// arrancar. Lo único que persiste es la sesión en `env.whatsapp.authDir`.
const state = {
  sock: null,
  connected: false,
  user: null,
  qrRaw: null,
  qrDataUrl: null,
  lastDisconnectAt: null,
  lastError: null,
  starting: null,
  stopping: false,
  reconnectTimer: null,
  reconnectAttempts: 0,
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
    active: Boolean(state.sock || state.starting || state.reconnectTimer),
    connected: state.connected,
    user: state.user,
    qrAvailable: Boolean(state.qrDataUrl),
    lastDisconnectAt: state.lastDisconnectAt,
    lastError: state.lastError,
  };
}

/**
 * QR actual como data URL, o `null` si no hay.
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
    state.qrRaw = null;
    state.qrDataUrl = null;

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
      // En v7 `printQRInTerminal` quedó deprecado: el QR lo mostramos nosotros.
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

    sock.ev.on("messages.upsert", (event) => {
      handleMessagesUpsert(event, { onResult: processAcceptedMessage }).catch((err) => {
        console.warn(
          "[WhatsApp] Error procesando messages.upsert:",
          err?.message ?? err
        );
      });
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

function handleQr(qr) {
  state.qrRaw = qr;

  QRCode.toString(qr, { type: "terminal", small: true })
    .then((ascii) => {
      if (state.qrRaw !== qr) return; // ya llegó un QR más nuevo
      console.log(
        "\n[WhatsApp] Escaneá este QR desde WhatsApp > Dispositivos vinculados:\n"
      );
      console.log(ascii);
    })
    .catch((err) =>
      console.warn(
        "[WhatsApp] No se pudo mostrar el QR en consola:",
        err?.message ?? err
      )
    );

  QRCode.toDataURL(qr, { margin: 1, width: 320 })
    .then((url) => {
      if (state.qrRaw === qr) state.qrDataUrl = url;
    })
    .catch((err) =>
      console.warn(
        "[WhatsApp] No se pudo generar la imagen del QR:",
        err?.message ?? err
      )
    );
}

function clearReconnectTimer() {
  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }
}

/**
 * Borra la sesión persistida de Baileys (`authDir`).
 * Se usa cuando WhatsApp invalida la sesión (loggedOut): las credenciales
 * guardadas ya no sirven y hay que vincular de nuevo con un QR.
 */
async function clearAuthSession() {
  await rm(env.whatsapp.authDir, { recursive: true, force: true });
  state.qrRaw = null;
  state.qrDataUrl = null;
  console.log(
    "[WhatsApp] Carpeta de sesión eliminada; se va a generar un QR nuevo."
  );
}

// Backoff exponencial: 2s, 4s, 8s, 16s, 30s, 30s...
function reconnectDelayMs(attempt) {
  return Math.min(
    RECONNECT_BASE_DELAY_MS * 2 ** (attempt - 1),
    RECONNECT_MAX_DELAY_MS
  );
}

function scheduleReconnect(delayMs) {
  if (!env.whatsapp.enabled || state.stopping) return;
  clearReconnectTimer();
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    if (state.stopping || !env.whatsapp.enabled) return;
    startWhatsApp().catch((err) => {
      console.warn(
        "[WhatsApp] Error al reintentar conexión:",
        err?.message ?? err
      );
    });
  }, delayMs);
}

function handleConnectionUpdate(sock, update) {
  const { connection, lastDisconnect, qr } = update;

  if (qr) {
    handleQr(qr);
  }

  if (connection === "open") {
    state.connected = true;
    state.user = normalizeUser(sock.user);
    state.lastError = null;
    state.reconnectAttempts = 0;
    state.qrRaw = null;
    state.qrDataUrl = null;
    console.log(
      `[WhatsApp] Conectado como ${state.user?.name ?? "(sin nombre)"} (${state.user?.id ?? "?"}).`
    );
    return;
  }

  if (connection === "close") {
    state.connected = false;
    state.user = null;
    state.qrRaw = null;
    state.qrDataUrl = null;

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

    if (statusCode === DisconnectReason.loggedOut) {
      state.lastError =
        "Sesión cerrada desde el teléfono. Generando un QR nuevo para volver a vincular…";
      state.reconnectAttempts = 0;
      console.warn(`[WhatsApp] ${state.lastError}`);

      // La sesión guardada quedó invalidada: se descarta y se arranca de cero
      // para que Baileys emita un QR nuevo (la UI lo muestra al hacer polling).
      clearAuthSession()
        .then(() => {
          if (state.stopping || !env.whatsapp.enabled) return;
          scheduleReconnect(0);
        })
        .catch((err) => {
          state.lastError = `No se pudo limpiar la sesión de WhatsApp: ${
            err?.message ?? err
          }`;
          console.warn("[WhatsApp]", state.lastError);
        });
      return;
    }

    state.lastError =
      lastDisconnect?.error?.message ??
      `Conexión cerrada (código ${statusCode ?? "desconocido"}).`;

    state.reconnectAttempts += 1;
    const delayMs = reconnectDelayMs(state.reconnectAttempts);
    console.warn(
      `[WhatsApp] Conexión cerrada (código ${statusCode ?? "desconocido"}): ${state.lastError}. Reconectando en ${delayMs} ms (intento ${state.reconnectAttempts})...`
    );
    scheduleReconnect(delayMs);
  }
}

/**
 * Cierra el socket actual (si lo hay). No lanza si ya estaba cerrado.
 */
export async function stopWhatsApp() {
  clearReconnectTimer();
  state.stopping = true;

  const sock = state.sock;
  state.sock = null;
  state.connected = false;
  state.user = null;
  state.qrRaw = null;
  state.qrDataUrl = null;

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
