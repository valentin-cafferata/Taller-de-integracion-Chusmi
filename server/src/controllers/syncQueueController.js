import { toSyncQueueItemDto } from "../mappers/apiMappers.js";
import {
  getQueueJob,
  getQueueSummary,
  listQueue as listQueueFromDb,
  processPendingJobs,
  QUEUE_ENTITIES,
  QUEUE_STATUSES,
  retryJob,
} from "../services/syncQueueService.js";

/**
 * Convierte el `:id` de la ruta a un entero positivo. Devuelve `null` si no es
 * un id válido, para responder 400 sin llegar a la base.
 */
function parseQueueId(rawId) {
  const text = String(rawId ?? "").trim();
  if (!/^\d+$/.test(text)) return null;

  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * GET /api/sync-queue
 * Lista trabajos de la cola (`?status=PENDIENTE|PROCESADO|ERROR`,
 * `?entity=PRODUCTO|PEDIDO|VENTA_POS`, `?limit=`) y devuelve el resumen por estado.
 */
async function listQueue(req, res) {
  try {
    const status =
      typeof req.query?.status === "string" ? req.query.status.trim().toUpperCase() : "";
    const entity =
      typeof req.query?.entity === "string" ? req.query.entity.trim().toUpperCase() : "";

    if (status !== "" && !QUEUE_STATUSES.has(status)) {
      return res.status(400).json({
        ok: false,
        error: `El parámetro 'status' debe ser uno de: ${[...QUEUE_STATUSES].join(", ")}.`,
      });
    }
    if (entity !== "" && !QUEUE_ENTITIES.has(entity)) {
      return res.status(400).json({
        ok: false,
        error: `El parámetro 'entity' debe ser uno de: ${[...QUEUE_ENTITIES].join(", ")}.`,
      });
    }

    const rows = await listQueueFromDb({
      status: status || undefined,
      entity: entity || undefined,
      limit: req.query?.limit,
    });
    const summary = await getQueueSummary();
    const items = rows.map(toSyncQueueItemDto);

    return res.json({ ok: true, summary, total: items.length, items });
  } catch (error) {
    console.error("[SyncQueue]", error);
    return res.status(500).json({
      ok: false,
      error: error?.message || "Error interno al listar la cola de sincronización.",
    });
  }
}

/**
 * POST /api/sync-queue/process
 * Fuerza una pasada del worker sobre los trabajos `PENDIENTE` (ignora el
 * backoff para reintentar ya mismo). No reencola trabajos en `ERROR`.
 */
async function processQueue(req, res) {
  try {
    const result = await processPendingJobs({
      force: true,
      limit: req.body?.limit,
    });
    return res.json({ ok: true, ...result });
  } catch (error) {
    console.error("[SyncQueue]", error);
    return res.status(500).json({
      ok: false,
      error: error?.message || "Error interno al procesar la cola de sincronización.",
    });
  }
}

/**
 * POST /api/sync-queue/:id/retry
 * Reencola un trabajo `ERROR`/`PENDIENTE` (resetea intentos) e intenta
 * procesarlo de inmediato.
 */
async function retryQueueItem(req, res) {
  try {
    const id = parseQueueId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de trabajo inválido." });
    }

    const { job, retried, reason } = await retryJob(id);
    if (!job) {
      return res.status(404).json({ ok: false, error: "Trabajo de cola no encontrado." });
    }
    if (!retried && reason === "ALREADY_PROCESSED") {
      return res.status(409).json({
        ok: false,
        error: "El trabajo ya está procesado.",
      });
    }

    const result = await processPendingJobs({ limit: 20 });
    const fresh = await getQueueJob(id);

    return res.json({
      ok: true,
      item: toSyncQueueItemDto(fresh),
      result,
    });
  } catch (error) {
    console.error("[SyncQueue]", error);
    return res.status(500).json({
      ok: false,
      error: error?.message || "Error interno al reintentar el trabajo de la cola.",
    });
  }
}

export { listQueue, processQueue, retryQueueItem };
