import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

// El `.env` vive en la raíz de `server/`. Se carga una única vez gracias al
// cache de módulos de ESM, aunque varios archivos importen este módulo.
dotenv.config({
  path: path.resolve(currentDir, "../../.env"),
  quiet: true,
});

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
};
