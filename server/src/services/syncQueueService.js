import { env } from "../config/env.js";
import { pool, query } from "../database/db.js";
import {
  createEspoRecord,
  deleteEspoRecord,
  updateEspoRecord,
} from "./espocrmClient.js";
import {
  executeJob,
  isJobDue,
  truncateQueueError,
} from "./syncQueueLogic.js";

export const QUEUE_ENTITIES = new Set(["PRODUCTO", "PEDIDO", "VENTA_POS"]);
export const QUEUE_OPERATIONS = new Set([
  "CREAR",
  "ACTUALIZAR_STOCK",
  "ACTUALIZAR_PRODUCTO",
  "ANULAR",
]);
export const QUEUE_STATUSES = new Set(["PENDIENTE", "PROCESADO", "ERROR"]);

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 500;
const DEFAULT_LIST_LIMIT = 200;

const DEFAULT_ESPO = {
  updateEspoRecord,
  createEspoRecord,
  deleteEspoRecord,
};

function getQueueConfig() {
  return {
    intervalMs: env.syncQueue.intervalMs,
    maxAttempts: env.syncQueue.maxAttempts,
    baseDelayMs: env.syncQueue.baseDelayMs,
    maxDelayMs: env.syncQueue.maxDelayMs,
  };
}

function validateReferenceId(referenceId) {
  const text = typeof referenceId === "string" ? referenceId.trim() : String(referenceId ?? "").trim();
  if (!text || text.length > 36) {
    throw new Error("La cola requiere un 'referenceId' válido (máx. 36 caracteres).");
  }
  return text;
}

/**
 * Encola una operación pendiente contra EspoCRM dentro del `executor` recibido
 * (normalmente la conexión de una transacción en curso). Al encolarla se marca
 * el origen (`Pedido`/`VentaPOS`) como no sincronizado (`sincronizado_crm = FALSE`).
 *
 * @param {{ execute: Function }} executor Conexión o pool de MariaDB.
 * @returns {Promise<{ id: number, entity: string, referenceId: string, operation: string }>}
 */
export async function enqueue(executor, { entity, referenceId, operation, payload }) {
  if (!QUEUE_ENTITIES.has(entity)) {
    throw new Error(`Entidad de cola inválida: ${entity}`);
  }
  if (!QUEUE_OPERATIONS.has(operation)) {
    throw new Error(`Operación de cola inválida: ${operation}`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("La cola requiere un 'payload' (objeto).");
  }

  const ref = validateReferenceId(referenceId);

  const [result] = await executor.execute(
    `INSERT INTO ColaSincronizacion (entidad, id_referencia, operacion, payload)
     VALUES (?, ?, ?, ?)`,
    [entity, ref, operation, JSON.stringify(payload)]
  );

  if (entity === "PEDIDO") {
    await executor.execute(
      "UPDATE Pedido SET sincronizado_crm = FALSE WHERE id_pedido = ?",
      [ref]
    );
  } else if (entity === "VENTA_POS") {
    await executor.execute(
      "UPDATE VentaPOS SET sincronizado_crm = FALSE WHERE id_venta = ?",
      [ref]
    );
  }

  return { id: result.insertId, entity, referenceId: ref, operation };
}

/**
 * Recalcula `sincronizado_crm` del origen según si quedan trabajos
 * `PENDIENTE` o `ERROR` para esa referencia. Devuelve `true` si quedó synced.
 */
export async function refreshOriginSyncFlag(executor, entity, referenceId) {
  if (entity !== "PEDIDO" && entity !== "VENTA_POS") return true;

  const ref = String(referenceId);
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS pending
     FROM ColaSincronizacion
     WHERE entidad = ? AND id_referencia = ? AND estado IN ('PENDIENTE', 'ERROR')`,
    [entity, ref]
  );

  const synced = Number(rows?.[0]?.pending ?? 0) === 0;

  if (entity === "PEDIDO") {
    await executor.execute(
      "UPDATE Pedido SET sincronizado_crm = ? WHERE id_pedido = ?",
      [synced ? 1 : 0, ref]
    );
  } else {
    await executor.execute(
      "UPDATE VentaPOS SET sincronizado_crm = ? WHERE id_venta = ?",
      [synced ? 1 : 0, ref]
    );
  }

  return synced;
}

/**
 * Marca como `PROCESADO` los trabajos pendientes o en error que apuntan al
 * stock o a la edición de un producto. Se usa cuando una edición directa en
 * EspoCRM tuvo éxito con el estado objetivo completo: los trabajos viejos
 * quedarían obsoletos y, al reintentarse, pisarían los valores nuevos.
 */
export async function supersedeProductPendingJobs(executor, productId) {
  const id = String(productId ?? "").trim();
  if (!id) return 0;

  const [jobs] = await executor.query(
    `SELECT id_cola, entidad, id_referencia
     FROM ColaSincronizacion
     WHERE estado IN ('PENDIENTE', 'ERROR')
       AND (
         (entidad = 'PRODUCTO' AND operacion = 'ACTUALIZAR_PRODUCTO' AND id_referencia = ?)
         OR (
           operacion = 'ACTUALIZAR_STOCK'
           AND JSON_UNQUOTE(JSON_EXTRACT(payload, '$.productId')) = ?
         )
       )
     FOR UPDATE`,
    [id, id]
  );

  if (jobs.length === 0) return 0;

  const ids = jobs.map((job) => job.id_cola);
  const placeholders = ids.map(() => "?").join(", ");
  await executor.execute(
    `UPDATE ColaSincronizacion
     SET estado = 'PROCESADO', ultimo_error = NULL
     WHERE id_cola IN (${placeholders}) AND estado IN ('PENDIENTE', 'ERROR')`,
    ids
  );

  const origins = new Map();
  for (const job of jobs) {
    if (job.entidad === "PEDIDO" || job.entidad === "VENTA_POS") {
      origins.set(`${job.entidad}:${job.id_referencia}`, {
        entity: job.entidad,
        referenceId: job.id_referencia,
      });
    }
  }
  for (const origin of origins.values()) {
    await refreshOriginSyncFlag(executor, origin.entity, origin.referenceId);
  }

  return ids.length;
}

async function storeOriginCrmId(executor, entity, referenceId, crmId) {
  if (!crmId) return;

  if (entity === "PEDIDO") {
    await executor.execute(
      "UPDATE Pedido SET id_crm = ? WHERE id_pedido = ?",
      [crmId, String(referenceId)]
    );
  } else if (entity === "VENTA_POS") {
    await executor.execute(
      "UPDATE VentaPOS SET id_crm = ? WHERE id_venta = ?",
      [crmId, String(referenceId)]
    );
  }
}

const JOB_SELECT = `SELECT id_cola, entidad, id_referencia, operacion, payload, estado,
       intentos, ultimo_error, created_at, updated_at
  FROM ColaSincronizacion`;

/**
 * Procesa trabajos `PENDIENTE` de la cola en orden FIFO.
 *
 * - Respeta el backoff exponencial según `intentos` y `updated_at`, salvo
 *   `force: true` (reintento manual).
 * - Éxito: marca `PROCESADO`, guarda `id_crm` si el trabajo lo devolvió y
 *   recalcula `sincronizado_crm` del origen.
 * - Fallo: suma `intentos`, guarda `ultimo_error` y deja `PENDIENTE`; al
 *   alcanzar `maxAttempts` pasa a `ERROR` para revisión manual.
 */
export async function processPendingJobs({
  limit = DEFAULT_BATCH_SIZE,
  force = false,
  espo = DEFAULT_ESPO,
  config,
} = {}) {
  const cfg = { ...getQueueConfig(), ...(config ?? {}) };
  const safeLimit = Math.min(
    Math.max(Number(limit) || DEFAULT_BATCH_SIZE, 1),
    MAX_BATCH_SIZE
  );

  const [jobs] = await pool.query(
    `SELECT id_cola, entidad, id_referencia, operacion, payload, estado,
            intentos, ultimo_error, created_at, updated_at,
            TIMESTAMPDIFF(SECOND, updated_at, NOW()) AS segundos_desde_actualizacion
     FROM ColaSincronizacion
     WHERE estado = 'PENDIENTE'
     ORDER BY id_cola ASC
     LIMIT ${safeLimit}`
  );

  const summary = { attempted: 0, processed: 0, failed: 0, exhausted: 0, skipped: 0 };

  for (const job of jobs) {
    const attempts = Number(job.intentos) || 0;
    const due =
      force ||
      isJobDue({
        attempts,
        secondsSinceUpdate: Number(job.segundos_desde_actualizacion) || 0,
        baseDelayMs: cfg.baseDelayMs,
        maxDelayMs: cfg.maxDelayMs,
      });

    if (!due) {
      summary.skipped++;
      continue;
    }

    summary.attempted++;

    try {
      const result = await executeJob(job, { espo });

      const [updateResult] = await pool.execute(
        `UPDATE ColaSincronizacion
         SET estado = 'PROCESADO', ultimo_error = NULL
         WHERE id_cola = ? AND estado = 'PENDIENTE'`,
        [job.id_cola]
      );

      if (updateResult.affectedRows === 0) {
        summary.skipped++;
        continue;
      }

      if (result?.crmId) {
        await storeOriginCrmId(pool, job.entidad, job.id_referencia, result.crmId);
      }
      if (job.entidad === "PRODUCTO" && job.operacion === "ACTUALIZAR_PRODUCTO") {
        await pool.execute(
          "UPDATE ProductoCache SET ultima_sincronizacion = NOW() WHERE id_producto = ?",
          [job.id_referencia]
        );
      }
      await refreshOriginSyncFlag(pool, job.entidad, job.id_referencia);
      summary.processed++;
    } catch (error) {
      const nextAttempts = attempts + 1;
      const exhausted = nextAttempts >= cfg.maxAttempts;

      await pool.execute(
        `UPDATE ColaSincronizacion
         SET intentos = ?, estado = ?, ultimo_error = ?
         WHERE id_cola = ? AND estado = 'PENDIENTE'`,
        [
          nextAttempts,
          exhausted ? "ERROR" : "PENDIENTE",
          truncateQueueError(error),
          job.id_cola,
        ]
      );
      await refreshOriginSyncFlag(pool, job.entidad, job.id_referencia);

      console.warn(
        `[SyncQueue] Falló trabajo #${job.id_cola} (${job.entidad}/${job.operacion}, intento ${nextAttempts}): ${error?.message ?? error}`
      );

      summary.failed++;
      if (exhausted) summary.exhausted++;
    }
  }

  return summary;
}

/** Lista trabajos de la cola (más recientes primero) con filtros opcionales. */
export async function listQueue({ status, entity, limit = DEFAULT_LIST_LIMIT } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    if (!QUEUE_STATUSES.has(status)) {
      throw new Error(`Estado de cola inválido: ${status}`);
    }
    conditions.push("estado = ?");
    params.push(status);
  }

  if (entity) {
    if (!QUEUE_ENTITIES.has(entity)) {
      throw new Error(`Entidad de cola inválida: ${entity}`);
    }
    conditions.push("entidad = ?");
    params.push(entity);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const safeLimit = Math.min(
    Math.max(Number(limit) || DEFAULT_LIST_LIMIT, 1),
    MAX_BATCH_SIZE
  );

  return query(
    `${JOB_SELECT} ${whereClause}
     ORDER BY id_cola DESC
     LIMIT ${safeLimit}`,
    params
  );
}

/** Cuenta trabajos por estado para mostrar el estado de la cola en la UI. */
export async function getQueueSummary() {
  const rows = await query(
    "SELECT estado, COUNT(*) AS total FROM ColaSincronizacion GROUP BY estado"
  );

  const summary = { pending: 0, processed: 0, error: 0, total: 0 };
  for (const row of rows) {
    const count = Number(row.total) || 0;
    if (row.estado === "PENDIENTE") summary.pending += count;
    else if (row.estado === "PROCESADO") summary.processed += count;
    else if (row.estado === "ERROR") summary.error += count;
    summary.total += count;
  }
  return summary;
}

/** Devuelve un trabajo por id o null. */
export async function getQueueJob(id) {
  const rows = await query(`${JOB_SELECT} WHERE id_cola = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

/**
 * Reencola un trabajo `ERROR` (o reintenta uno `PENDIENTE`) reseteando sus
 * intentos para que vuelva a estar disponible de inmediato.
 * Si ya está `PROCESADO`, no se toca y se informa `reason: "ALREADY_PROCESSED"`.
 */
export async function retryJob(id) {
  const job = await getQueueJob(id);
  if (!job) return { job: null, retried: false, reason: "NOT_FOUND" };
  if (job.estado === "PROCESADO") {
    return { job, retried: false, reason: "ALREADY_PROCESSED" };
  }

  await pool.execute(
    `UPDATE ColaSincronizacion
     SET estado = 'PENDIENTE', intentos = 0, ultimo_error = NULL
     WHERE id_cola = ?`,
    [id]
  );
  await refreshOriginSyncFlag(pool, job.entidad, job.id_referencia);

  const updated = await getQueueJob(id);
  return { job: updated, retried: true, reason: null };
}

// ---------------------------------------------------------------------------
// Worker en segundo plano: reintenta la cola periódicamente sin solaparse.
// ---------------------------------------------------------------------------

let workerTimer = null;
let workerImmediate = null;
let workerRunning = false;

async function runWorkerTick() {
  if (workerRunning) return;
  workerRunning = true;

  try {
    const result = await processPendingJobs();
    if (result.attempted > 0) {
      console.log(
        `[SyncQueue] Intentados: ${result.attempted}, procesados: ${result.processed}, fallidos: ${result.failed}, agotados: ${result.exhausted}`
      );
    }
  } catch (error) {
    console.warn("[SyncQueue] Error en el worker:", error?.message ?? error);
  } finally {
    workerRunning = false;
  }
}

/**
 * Arranca el worker de la cola. Primera pasada inmediata (en `setImmediate`,
 * para no bloquear el arranque del server) y luego cada `intervalMs`.
 */
export function startSyncWorker({ intervalMs = env.syncQueue.intervalMs } = {}) {
  if (workerTimer) return workerTimer;

  const safeInterval = Math.max(1000, Number(intervalMs) || env.syncQueue.intervalMs || 15000);
  workerImmediate = setImmediate(runWorkerTick);
  workerTimer = setInterval(runWorkerTick, safeInterval);
  return workerTimer;
}

/** Detiene el worker (no borra trabajos pendientes de la cola). */
export async function stopSyncWorker() {
  if (workerImmediate) {
    clearImmediate(workerImmediate);
    workerImmediate = null;
  }
  if (workerTimer) {
    clearInterval(workerTimer);
    workerTimer = null;
  }
}
