import { env } from "../config/env.js";

const DEFAULT_TIMEOUT_MS = 15000;

function getEspoConfig({
  baseUrl = env.espocrm.baseUrl,
  apiKey = env.espocrm.apiKey,
  timeoutMs = env.espocrm.timeoutMs || DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!baseUrl || !apiKey) {
    throw new Error("Faltan ESPOCRM_URL o ESPOCRM_API_KEY en las variables de entorno.");
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    timeoutMs,
    headers: {
      "X-Api-Key": apiKey,
      "Content-Type": "application/json",
    },
  };
}

/**
 * Ejecuta `fetch` contra EspoCRM con un timeout para no bloquear el proceso
 * indefinidamente si el CRM no responde.
 */
async function espoFetch(url, { timeoutMs, ...init }, context) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === "TimeoutError") {
      throw new Error(`Timeout (${timeoutMs} ms) al contactar EspoCRM: ${context}`);
    }
    throw error;
  }
}

/**
 * Construye un error con el status y el mensaje real de EspoCRM.
 * EspoCRM responde `{ message: "..." }` en 4xx (por ejemplo, el 409 del hook
 * `UniquePhoneWA`); guardamos ese texto en `err.espoMessage` para que el
 * controlador pueda devolver un error claro al cliente.
 */
async function throwEspoError(action, res) {
  const text = await res.text();
  let espoMessage = "";

  try {
    const parsed = JSON.parse(text);
    espoMessage = String(parsed?.message ?? parsed?.errorMessage ?? "").trim();
  } catch {
    espoMessage = "";
  }

  const detail = espoMessage || text.trim();
  const err = new Error(
    `Error al ${action} en EspoCRM: ${res.status}${detail ? ` ${detail}` : ""}`
  );
  err.httpStatus = res.status;
  err.espoMessage = detail;
  throw err;
}

/**
 * Obtiene todos los registros activos de una entidad de EspoCRM usando paginación
 * por cursor sobre `id` (keyset). A diferencia de `offset`, esto no se rompe si se
 * crean o eliminan registros durante la sincronización: cada registro existente se
 * visita exactamente una vez y nunca se saltea uno que ya estaba en la caché.
 *
 * Devuelve `{ records, total }`, donde `total` es el total informado por EspoCRM
 * en la primera página (informativo).
 */
export async function fetchAllEspoRecords(entityName, options = {}) {
  const { pageSize = 200 } = options;
  const { baseUrl, headers, timeoutMs } = getEspoConfig(options);

  const records = [];
  let lastId = null;
  let total = null;

  while (true) {
    const params = new URLSearchParams({
      maxSize: String(pageSize),
      orderBy: "id",
      order: "asc",
    });

    if (lastId !== null) {
      params.set("where[0][type]", "greaterThan");
      params.set("where[0][attribute]", "id");
      params.set("where[0][value]", lastId);
    }

    const url = `${baseUrl}/${entityName}?${params.toString()}`;
    const res = await espoFetch(url, { headers, timeoutMs }, `GET ${entityName}`);

    if (!res.ok) {
      await throwEspoError(`consultar ${entityName}`, res);
    }

    const data = await res.json();
    const list = Array.isArray(data.list) ? data.list : [];

    if (total === null && typeof data.total === "number") {
      total = data.total;
    }

    records.push(...list);

    // `data.total` es la cantidad de registros que aún quedan por traer para el
    // filtro actual (`id > lastId`). Si la página los cubrió a todos, terminamos;
    // si no, avanzamos el cursor al último id recibido.
    const remaining = typeof data.total === "number" ? data.total : null;

    if (list.length === 0 || (remaining !== null && list.length >= remaining)) {
      break;
    }

    lastId = list[list.length - 1]?.id ?? null;
    if (lastId === null) {
      break;
    }
  }

  return { records, total };
}

/**
 * Crea un registro en EspoCRM mediante `POST /{entityName}`.
 * Devuelve el registro creado (con su `id` asignado por EspoCRM).
 */
export async function createEspoRecord(entityName, payload, options = {}) {
  const { baseUrl, headers, timeoutMs } = getEspoConfig(options);
  const url = `${baseUrl}/${entityName}`;

  const res = await espoFetch(
    url,
    {
      method: "POST",
      headers,
      timeoutMs,
      body: JSON.stringify(payload),
    },
    `POST ${entityName}`
  );

  if (!res.ok) {
    await throwEspoError(`crear ${entityName}`, res);
  }

  return res.json();
}

/**
 * Actualiza un registro en EspoCRM mediante `PUT /{entityName}/{id}`.
 */
export async function updateEspoRecord(entityName, id, payload, options = {}) {
  const { baseUrl, headers, timeoutMs } = getEspoConfig(options);
  const url = `${baseUrl}/${entityName}/${encodeURIComponent(id)}`;

  const res = await espoFetch(
    url,
    {
      method: "PUT",
      headers,
      timeoutMs,
      body: JSON.stringify(payload),
    },
    `PUT ${entityName}/${id}`
  );

  if (!res.ok) {
    await throwEspoError(`actualizar ${entityName}/${id}`, res);
  }

  return res.json();
}

/**
 * Elimina un registro en EspoCRM mediante `DELETE /{entityName}/{id}`.
 * EspoCRM hace borrado lógico (marca `deleted=1`), por lo que el registro deja
 * de aparecer en las consultas y sincronizaciones posteriores.
 */
export async function deleteEspoRecord(entityName, id, options = {}) {
  const { baseUrl, headers, timeoutMs } = getEspoConfig(options);
  const url = `${baseUrl}/${entityName}/${encodeURIComponent(id)}`;

  const res = await espoFetch(
    url,
    {
      method: "DELETE",
      headers,
      timeoutMs,
    },
    `DELETE ${entityName}/${id}`
  );

  if (!res.ok) {
    await throwEspoError(`eliminar ${entityName}/${id}`, res);
  }

  return res.json().catch(() => ({}));
}
