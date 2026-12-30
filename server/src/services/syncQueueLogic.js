/**
 * Lógica pura de la cola de sincronización offline (`ColaSincronizacion`).
 *
 * No toca la base ni EspoCRM: recibe filas/objetos y devuelve decisiones
 * (backoff, vencimiento, validación y ejecución contra un cliente inyectado).
 * Así se puede testear con `node --test` sin levantar servicios.
 */

import { normalizeProductChanges } from "./productLogic.js";

export const DEFAULT_BASE_DELAY_MS = 10_000;
export const DEFAULT_MAX_DELAY_MS = 300_000;
export const MAX_ERROR_LENGTH = 500;

/**
 * Backoff exponencial: 0 intentos -> 0 ms (primer intento inmediato);
 * 1 -> base, 2 -> base*2, 3 -> base*4... con tope en `maxDelayMs`.
 */
export function getRetryDelayMs(
  attempts,
  { baseDelayMs = DEFAULT_BASE_DELAY_MS, maxDelayMs = DEFAULT_MAX_DELAY_MS } = {}
) {
  const count = Number(attempts);
  if (!Number.isFinite(count) || count <= 0) return 0;

  const safeBase = Math.max(0, Number(baseDelayMs) || 0);
  const safeMax = Math.max(safeBase, Number(maxDelayMs) || safeBase);
  const delay = safeBase * 2 ** (Math.floor(count) - 1);
  return Math.min(delay, safeMax);
}

/**
 * Indica si un trabajo pendiente ya puede reintentarse.
 * `secondsSinceUpdate` es la diferencia entre NOW() de MariaDB y `updated_at`
 * (se calcula en SQL con TIMESTAMPDIFF para no depender de la zona horaria de Node).
 */
export function isJobDue({
  attempts = 0,
  secondsSinceUpdate = 0,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_DELAY_MS,
} = {}) {
  const delayMs = getRetryDelayMs(attempts, { baseDelayMs, maxDelayMs });
  if (delayMs <= 0) return true;

  const elapsedMs = Math.max(0, Number(secondsSinceUpdate) || 0) * 1000;
  return elapsedMs >= delayMs;
}

/**
 * `payload` puede venir como objeto (mysql2 parsea JSON) o string.
 * Devuelve null si no es JSON válido.
 */
export function parseQueuePayload(payload) {
  if (payload === null || payload === undefined) return null;
  if (typeof payload === "object") return payload;

  try {
    return JSON.parse(String(payload));
  } catch {
    return null;
  }
}

/** Recorta el mensaje de error al tamaño de `ultimo_error VARCHAR(500)`. */
export function truncateQueueError(error, maxLength = MAX_ERROR_LENGTH) {
  const message = error instanceof Error ? error.message : String(error ?? "Error desconocido");
  const text = message.trim() || "Error desconocido";
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

/**
 * Valida el payload de `ACTUALIZAR_STOCK`:
 * `{ productId, currentStock }`, con stock objetivo absoluto entero >= 0.
 * Mandar el valor absoluto (y no un delta) hace que el reintento sea idempotente.
 */
export function validateStockUpdatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("El payload de ACTUALIZAR_STOCK debe ser un objeto.");
  }

  const productId = typeof payload.productId === "string" ? payload.productId.trim() : "";
  if (!productId || productId.length > 36) {
    throw new Error("El payload de ACTUALIZAR_STOCK requiere un 'productId' válido.");
  }

  if (payload.currentStock === null || payload.currentStock === undefined || payload.currentStock === "") {
    throw new Error("El payload de ACTUALIZAR_STOCK requiere 'currentStock'.");
  }

  const currentStock =
    typeof payload.currentStock === "number"
      ? payload.currentStock
      : Number(String(payload.currentStock).trim());

  if (!Number.isInteger(currentStock) || currentStock < 0) {
    throw new Error("'currentStock' debe ser un entero mayor o igual a 0.");
  }

  return { productId, currentStock };
}

/**
 * Valida el payload de `ACTUALIZAR_PRODUCTO`: `{ productId, ...campos }`
 * con los mismos campos editables que acepta la API de productos.
 * Se guarda el estado objetivo completo para que el reintento sea idempotente.
 */
export function validateProductUpdatePayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("El payload de ACTUALIZAR_PRODUCTO debe ser un objeto.");
  }

  const productId = typeof payload.productId === "string" ? payload.productId.trim() : "";
  if (!productId || productId.length > 36) {
    throw new Error("El payload de ACTUALIZAR_PRODUCTO requiere un 'productId' válido.");
  }

  const { productId: _ignored, ...rest } = payload;
  const fields = normalizeProductChanges(rest);
  return { productId, fields };
}

/**
 * Ejecuta un trabajo contra EspoCRM usando un cliente inyectado (`espo`).
 *
 * - `ACTUALIZAR_STOCK`: actualiza `CProduct.currentStock` al valor absoluto
 *   del payload (idempotente ante reintentos).
 * - `ACTUALIZAR_PRODUCTO`: actualiza los campos editables de `CProduct`
 *   (nombre, EAN-13, precio, stock actual y stock mínimo) con el estado
 *   objetivo del payload.
 * - `CREAR`: crea un registro (`payload.espoEntity` + `payload.data`) y
 *   devuelve su `crmId`.
 * - `ANULAR`: elimina lógicamente un registro (`payload.espoEntity` +
 *   `payload.espoId`).
 */
export async function executeJob(job, { espo } = {}) {
  if (!job || typeof job !== "object") {
    throw new Error("Trabajo de cola inválido.");
  }
  if (!espo) {
    throw new Error("Cliente de EspoCRM no configurado para ejecutar la cola.");
  }

  const payload = parseQueuePayload(job.payload);

  switch (job.operacion) {
    case "ACTUALIZAR_STOCK": {
      const { productId, currentStock } = validateStockUpdatePayload(payload);
      await espo.updateEspoRecord("CProduct", productId, { currentStock });
      return { espoId: productId };
    }

    case "ACTUALIZAR_PRODUCTO": {
      const { productId, fields } = validateProductUpdatePayload(payload);
      await espo.updateEspoRecord("CProduct", productId, fields);
      return { espoId: productId };
    }

    case "CREAR": {
      const espoEntity =
        payload && typeof payload.espoEntity === "string" ? payload.espoEntity.trim() : "";
      if (!espoEntity) {
        throw new Error("El payload de CREAR requiere 'espoEntity'.");
      }
      const data = payload?.data;
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("El payload de CREAR requiere 'data' (objeto).");
      }
      const created = await espo.createEspoRecord(espoEntity, data);
      return { crmId: created?.id ?? null, espoEntity };
    }

    case "ANULAR": {
      const espoEntity =
        payload && typeof payload.espoEntity === "string" ? payload.espoEntity.trim() : "";
      const espoId = payload && typeof payload.espoId === "string" ? payload.espoId.trim() : "";
      if (!espoEntity || !espoId) {
        throw new Error("El payload de ANULAR requiere 'espoEntity' y 'espoId'.");
      }
      await espo.deleteEspoRecord(espoEntity, espoId);
      return { espoEntity, espoId };
    }

    default:
      throw new Error(`Operación de cola no soportada: ${job.operacion}`);
  }
}
