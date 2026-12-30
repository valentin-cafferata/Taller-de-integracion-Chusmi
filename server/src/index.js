import { pathToFileURL } from "node:url";
import express from "express";
import cors from "cors";

import { env } from "./config/env.js";
import { pool, testConnection } from "./database/db.js";
import { ensureAuthSchema } from "./database/authSchema.js";
import { ensureSyncSchema } from "./database/syncSchema.js";
import { requireAuth } from "./middleware/authMiddleware.js";
import { syncContactsFromEspo } from "./services/contactSyncService.js";
import { syncProductsFromEspo } from "./services/productSyncService.js";
import { startWhatsApp, stopWhatsApp } from "./services/whatsappService.js";
import { startSyncWorker, stopSyncWorker } from "./services/syncQueueService.js";
import healthRoutes from "./routes/healthRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import usersRoutes from "./routes/usersRoutes.js";
import contactsRoutes from "./routes/contactsRoutes.js";
import productsRoutes from "./routes/productsRoutes.js";
import ordersRoutes from "./routes/ordersRoutes.js";
import cashRoutes from "./routes/cashRoutes.js";
import whatsappRoutes from "./routes/whatsappRoutes.js";
import syncQueueRoutes from "./routes/syncQueueRoutes.js";
import reportsRoutes from "./routes/reportsRoutes.js";
import helpRoutes from "./routes/helpRoutes.js";
import backupRoutes from "./routes/backupRoutes.js";

const PORT = env.port;

function isAllowedCorsOrigin(origin) {
  if (!origin) return true;
  if (origin === env.auth.clientUrl) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

export function createApp() {
  const app = express();

  // Detrás de un proxy inverso en la nube (HTTPS → HTTP) para que Express
  // reconozca el origen seguro y las cookies `secure` funcionen.
  app.set("trust proxy", 1);

  app.use(
    cors({
      origin(origin, callback) {
        callback(null, isAllowedCorsOrigin(origin));
      },
      credentials: true,
    })
  );
  app.use(express.json());

  // Rutas públicas: salud y autenticación (login, registro inicial, Google).
  app.use("/api/health", healthRoutes);
  app.use("/api/auth", authRoutes);

  // A partir de acá todo requiere una sesión válida (cookie httpOnly).
  app.use("/api", requireAuth);

  app.use("/api/users", usersRoutes);
  app.use("/api/contacts", contactsRoutes);
  app.use("/api/products", productsRoutes);
  app.use("/api/orders", ordersRoutes);
  app.use("/api/cash", cashRoutes);
  app.use("/api/whatsapp", whatsappRoutes);
  app.use("/api/sync-queue", syncQueueRoutes);
  app.use("/api/reports", reportsRoutes);
  app.use("/api/help", helpRoutes);
  app.use("/api/backups", backupRoutes);

  app.use((req, res) => {
    res.status(404).json({ ok: false, error: "Ruta no encontrada." });
  });

  app.use((err, req, res, next) => {
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ ok: false, error: "JSON inválido en el cuerpo de la petición." });
    }
    console.error("[Express Error]", err);
    return res.status(500).json({ ok: false, error: "Error interno del servidor." });
  });

  return app;
}

async function runInitialSync() {
  const [contactsResult, productsResult] = await Promise.allSettled([
    syncContactsFromEspo(),
    syncProductsFromEspo(),
  ]);

  if (contactsResult.status === "fulfilled") {
    console.log(
      `[Sync] Contactos sincronizados: ${contactsResult.value.synced} (omitidos: ${contactsResult.value.skipped.length})`
    );
  } else {
    console.warn("[Sync] No se pudieron sincronizar contactos desde EspoCRM:", contactsResult.reason?.message);
  }

  if (productsResult.status === "fulfilled") {
    console.log(
      `[Sync] Productos sincronizados: ${productsResult.value.synced} (omitidos: ${productsResult.value.skipped.length})`
    );
  } else {
    console.warn("[Sync] No se pudieron sincronizar productos desde EspoCRM:", productsResult.reason?.message);
  }
}

export async function startServer() {
  await testConnection();
  await ensureAuthSchema();
  await ensureSyncSchema();
  console.log("[DB] Conexión a MariaDB (sakura_middleware) OK.");

  const app = createApp();
  const server = app.listen(PORT, () => {
    console.log(`[Server] Middleware escuchando en http://localhost:${PORT}`);
  });

  // La sincronización inicial corre en segundo plano para no bloquear el arranque
  // si EspoCRM tarda o no responde (requisito de resiliencia).
  console.log("[Sync] Sincronización inicial en segundo plano...");
  runInitialSync().catch((err) => {
    console.warn("[Sync] Error inesperado en la sincronización inicial:", err?.message);
  });

  // Worker de la cola offline: reintenta contra EspoCRM las operaciones que
  // quedaron pendientes (pedidos, ventas POS, stock) sin bloquear el arranque.
  console.log("[SyncQueue] Worker de reintentos iniciado en segundo plano...");
  startSyncWorker();

  // WhatsApp también arranca de forma no bloqueante: si está deshabilitado
  // (WHATSAPP_ENABLED=false) o falla, el servidor y la Caja siguen operando.
  if (env.whatsapp.enabled) {
    console.log("[WhatsApp] Iniciando escuchador en segundo plano...");
    startWhatsApp().catch((err) => {
      console.warn("[WhatsApp] Error inesperado al iniciar:", err?.message);
    });
  } else {
    console.log("[WhatsApp] Deshabilitado (WHATSAPP_ENABLED=false).");
  }

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Recibido ${signal}, cerrando servidor...`);

    await stopSyncWorker().catch((err) => {
      console.warn("[SyncQueue] Error al detener el worker:", err?.message);
    });

    await stopWhatsApp().catch((err) => {
      console.warn("[WhatsApp] Error al detener el escuchador:", err?.message);
    });

    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  return server;
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error("[Server] Error fatal al iniciar:", err);
    process.exit(1);
  });
}
