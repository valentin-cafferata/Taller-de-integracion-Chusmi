/**
 * Traducción entre la base local y el contrato público de la API.
 *
 * La base `sakura_middleware` usa nombres en español (trazabilidad con el modelo
 * de datos de la especificación del taller), mientras que la API expone el
 * vocabulario de EspoCRM en camelCase. Toda la traducción entre ambos mundos vive
 * en este archivo: los controladores solo consultan la BD y delegan el formateo
 * acá. Así, renombrar una columna no rompe el contrato con el cliente.
 *
 * Regla: identificadores en inglés (como en EspoCRM), valores de enum en español
 * (`PROVEEDOR` / `CLIENTE`), porque son términos del dominio.
 */

/**
 * Convierte un DATETIME de MariaDB a ISO 8601.
 * Devuelve null si el valor falta o no es una fecha válida.
 */
function toIsoString(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Convierte un DECIMAL de MariaDB (que mysql2 devuelve como string) a número.
 * Devuelve null si el valor falta o no es numérico.
 */
function toNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Fila de `ContactoCache` -> contacto del contrato de la API.
 *
 * Equivalencias: `id_contacto`/`nombre`/`telefono_wa`/`tipo`/`en_whitelist` ->
 * `id`/`name`/`phoneWA`/`type`/`inWhitelist` (los mismos nombres que usa `CContact`).
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toContactDto(row) {
  if (!row) return null;

  return {
    id: row.id_contacto,
    name: row.nombre,
    phoneWA: row.telefono_wa,
    type: row.tipo,
    inWhitelist: Boolean(row.en_whitelist),
    active: Boolean(row.activo),
    lastSyncedAt: toIsoString(row.ultima_sincronizacion),
  };
}

/**
 * Fila de `ProductoCache` -> producto del contrato de la API.
 *
 * Equivalencias: `id_producto`/`codigo_ean13`/`nombre`/`precio_venta`/
 * `stock_actual`/`stock_minimo` -> `id`/`ean13Code`/`name`/`salePrice`/
 * `currentStock`/`minStock` (los mismos nombres que usa `CProduct`).
 *
 * @param {object} row Fila cruda de MariaDB.
 * @returns {object|null}
 */
export function toProductDto(row) {
  if (!row) return null;

  return {
    id: row.id_producto,
    ean13Code: row.codigo_ean13,
    name: row.nombre,
    salePrice: toNumber(row.precio_venta),
    currentStock: toNumber(row.stock_actual),
    minStock: toNumber(row.stock_minimo),
    active: Boolean(row.activo),
    lastSyncedAt: toIsoString(row.ultima_sincronizacion),
  };
}
