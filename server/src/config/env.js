import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(currentDir, "../..");

// El `.env` vive en la raíz de `server/`. Se carga una única vez gracias al
// cache de módulos de ESM, aunque varios archivos importen este módulo.
dotenv.config({
  path: path.resolve(currentDir, "../../.env"),
  quiet: true,
});

/** Interpreta flags de entorno tipo `true/1/yes`. */
function isEnabled(value) {
  return ["true", "1", "yes", "si", "sí"].includes(String(value ?? "").trim().toLowerCase());
}

/**
 * Configuración centralizada del middleware, leída desde `.env`.
 */
export const env = {
  port: Number(process.env.PORT || 3001),
  espocrm: {
    baseUrl: process.env.ESPOCRM_URL,
    apiKey: process.env.ESPOCRM_API_KEY,
    timeoutMs: Number(process.env.ESPOCRM_TIMEOUT_MS || 15000),
  },
  db: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "espocrm",
    password: process.env.DB_PASSWORD || "espocrmpassword",
    database: process.env.DB_NAME || "sakura_middleware",
  },
  whatsapp: {
    // Apagado por defecto: quien no tenga una sesión vinculada puede correr el
    // server (y la Caja) sin que Baileys intente conectarse.
    enabled: isEnabled(process.env.WHATSAPP_ENABLED),
    // Carpeta de sesión de Baileys (`creds.json`, pre-keys, etc.). Son
    // credenciales: está ignorada por Git (`server/auth/`).
    authDir: process.env.WHATSAPP_AUTH_DIR
      ? path.resolve(serverRoot, process.env.WHATSAPP_AUTH_DIR)
      : path.join(serverRoot, "auth"),
  },
  syncQueue: {
    // Cada cuánto el worker busca trabajos pendientes de la cola.
    intervalMs: Number(process.env.SYNC_QUEUE_INTERVAL_MS || 15000),
    // Intentos antes de pasar un trabajo a ERROR (revisión manual).
    maxAttempts: Number(process.env.SYNC_QUEUE_MAX_ATTEMPTS || 8),
    // Backoff exponencial entre reintentos (base y tope).
    baseDelayMs: Number(process.env.SYNC_QUEUE_BASE_DELAY_MS || 10000),
    maxDelayMs: Number(process.env.SYNC_QUEUE_MAX_DELAY_MS || 300000),
  },
  reports: {
    // Logo institucional embebido en las exportaciones .xlsx.
    logoPath: process.env.REPORT_LOGO_PATH
      ? path.resolve(serverRoot, process.env.REPORT_LOGO_PATH)
      : path.join(serverRoot, "assets", "logo.png"),
  },
  backups: {
    // Carpeta donde se guardan los ZIP de backup (ignorada por Git).
    dir: process.env.BACKUPS_DIR
      ? path.resolve(serverRoot, process.env.BACKUPS_DIR)
      : path.join(serverRoot, "backups"),
    // Base de EspoCRM que se incluye en el backup junto con la local.
    espocrmDatabase: process.env.BACKUP_ESPOCRM_DATABASE || "espocrm",
  },
  auth: {
    // Nombre de la cookie httpOnly que transporta el token de sesión.
    cookieName: process.env.AUTH_SESSION_COOKIE || "sakura_session",
    // Duración de la sesión en días.
    sessionTtlDays: Number(process.env.AUTH_SESSION_TTL_DAYS || 7),
    // Activar en producción con HTTPS.
    cookieSecure: isEnabled(process.env.AUTH_COOKIE_SECURE),
    // URL del frontend a la que se redirige después del login con Google.
    clientUrl: process.env.CLIENT_URL || "http://localhost:5173",
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      redirectUri:
        process.env.GOOGLE_REDIRECT_URI ||
        "http://localhost:3001/api/auth/google/callback",
    },
  },
};
