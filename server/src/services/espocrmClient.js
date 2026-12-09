const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

/**
 * Obtiene todos los registros activos de una entidad de EspoCRM paginando por `offset`.
 */
async function fetchAllEspoRecords(
  entityName,
  {
    baseUrl = process.env.ESPOCRM_URL,
    apiKey = process.env.ESPOCRM_API_KEY,
    pageSize = 200,
  } = {}
) {
  if (!baseUrl || !apiKey) {
    throw new Error("Faltan ESPOCRM_URL o ESPOCRM_API_KEY en las variables de entorno.");
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const headers = {
    "X-Api-Key": apiKey,
    "Content-Type": "application/json",
  };

  const records = [];
  let offset = 0;

  while (true) {
    const url = `${normalizedBase}/${entityName}?maxSize=${pageSize}&offset=${offset}`;
    const res = await fetch(url, { headers });

    if (!res.ok) {
      throw new Error(
        `Error al consultar ${entityName} en EspoCRM: ${res.status} ${await res.text()}`
      );
    }

    const data = await res.json();
    const list = Array.isArray(data.list) ? data.list : [];
    records.push(...list);

    if (list.length < pageSize || records.length >= (data.total ?? records.length)) {
      break;
    }

    offset += list.length;
  }

  return records;
}

module.exports = {
  fetchAllEspoRecords,
};
