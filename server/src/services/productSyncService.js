import { pool } from "../database/db.js";
import { fetchAllEspoRecords } from "./espocrmClient.js";

/**
 * Normaliza un código EAN-13/SKU quitando espacios extremos (máx. 100 caracteres).
 */
export function normalizeEan13(rawCode) {
  if (rawCode === null || rawCode === undefined) return "";
  return String(rawCode).trim().slice(0, 100);
}

function parseNonNegativeDecimal(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Number(num.toFixed(2));
}

function parseNonNegativeInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.trunc(num);
}

/**
 * Obtiene todos los registros activos de `CProduct` desde la API REST de EspoCRM.
 * Devuelve `{ records, total }` (ver `fetchAllEspoRecords`).
 */
export async function fetchEspoProducts(options = {}) {
  return fetchAllEspoRecords("CProduct", options);
}

/**
 * Convierte y valida un objeto `CProduct` de EspoCRM al formato de `ProductoCache`.
 */
function mapEspoProduct(raw) {
  const id = String(raw?.id ?? "").trim();
  const ean13 = normalizeEan13(raw?.ean13Code);
  const name = String(raw?.name ?? "").trim().slice(0, 255);

  if (!id || !ean13 || !name) {
    return null;
  }

  return {
    id_producto: id,
    codigo_ean13: ean13,
    nombre: name,
    precio_venta: parseNonNegativeDecimal(raw?.salePrice),
    stock_actual: parseNonNegativeInt(raw?.currentStock),
    stock_minimo: parseNonNegativeInt(raw?.minStock),
  };
}

/**
 * Hace upsert de un conjunto de productos en `ProductoCache` dentro de una transacción.
 * Maneja de forma segura intercambios de `ean13Code` o productos recreados con distinto `id_producto`
 * sin violar `PRIMARY KEY (id_producto)` ni `UNIQUE KEY uq_producto_ean13 (codigo_ean13)`.
 *
 * @param {Array<object>} espoProducts Lista cruda de `CProduct` desde EspoCRM.
 * @param {{ deactivateMissing?: boolean }} options Si es true, marca `activo = FALSE` los ausentes.
 */
export async function upsertProductsCache(espoProducts, { deactivateMissing = true } = {}) {
  const validProducts = [];
  const skipped = [];
  const seenEan13 = new Set();

  for (const raw of espoProducts) {
    const mapped = mapEspoProduct(raw);
    if (!mapped) {
      skipped.push({ id: raw?.id ?? null, reason: "campos_incompletos_o_invalidos" });
      continue;
    }
    if (seenEan13.has(mapped.codigo_ean13)) {
      skipped.push({ id: mapped.id_producto, reason: `ean13_duplicado_${mapped.codigo_ean13}` });
      continue;
    }
    seenEan13.add(mapped.codigo_ean13);
    validProducts.push(mapped);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (validProducts.length > 0) {
      // 0) Productos con stock o edición pendientes de sincronizar en la cola:
      //    no pisar sus valores locales con los (potencialmente viejos) de EspoCRM.
      const [pendingStockRows] = await conn.query(
        `SELECT DISTINCT JSON_UNQUOTE(JSON_EXTRACT(payload, '$.productId')) AS product_id
         FROM ColaSincronizacion
         WHERE estado IN ('PENDIENTE', 'ERROR')
           AND (
             (entidad IN ('PEDIDO', 'VENTA_POS') AND operacion = 'ACTUALIZAR_STOCK')
             OR (
               entidad = 'PRODUCTO'
               AND operacion IN ('ACTUALIZAR_STOCK', 'ACTUALIZAR_PRODUCTO')
             )
           )`
      );
      const protectedStockIds = pendingStockRows
        .map((row) => row.product_id)
        .filter((productId) => typeof productId === "string" && productId.length > 0);
      const protectedStockList = protectedStockIds.join(",");

      const [pendingProductRows] = await conn.query(
        `SELECT DISTINCT JSON_UNQUOTE(JSON_EXTRACT(payload, '$.productId')) AS product_id
         FROM ColaSincronizacion
         WHERE entidad = 'PRODUCTO'
           AND operacion = 'ACTUALIZAR_PRODUCTO'
           AND estado IN ('PENDIENTE', 'ERROR')`
      );
      const protectedProductIds = pendingProductRows
        .map((row) => row.product_id)
        .filter((productId) => typeof productId === "string" && productId.length > 0);
      const protectedProductList = protectedProductIds.join(",");

      // 1) Liberar códigos EAN-13 en filas existentes que colisionen con un id_producto distinto
      //    (por ejemplo: intercambio de código o producto eliminado y recreado).
      const incomingCodes = validProducts.map((p) => p.codigo_ean13);
      const codePlaceholders = incomingCodes.map(() => "?").join(", ");
      const [existingByCode] = await conn.query(
        `SELECT id_producto, codigo_ean13 FROM ProductoCache WHERE codigo_ean13 IN (${codePlaceholders})`,
        incomingCodes
      );

      const expectedIdByCode = new Map(validProducts.map((p) => [p.codigo_ean13, p.id_producto]));

      for (const row of existingByCode) {
        const expectedId = expectedIdByCode.get(row.codigo_ean13);
        if (expectedId && expectedId !== row.id_producto) {
          const parkedCode = `__OLD_${row.id_producto}`.slice(0, 100);
          await conn.execute(
            `UPDATE ProductoCache
             SET codigo_ean13 = ?, activo = FALSE, ultima_sincronizacion = NOW()
             WHERE id_producto = ?`,
            [parkedCode, row.id_producto]
          );
        }
      }

      // 2) Upsert masivo por PRIMARY KEY (id_producto)
      const valuesSql = validProducts.map(() => "(?, ?, ?, ?, ?, ?, TRUE, NOW())").join(", ");
      const params = validProducts.flatMap((p) => [
        p.id_producto,
        p.codigo_ean13,
        p.nombre,
        p.precio_venta,
        p.stock_actual,
        p.stock_minimo,
      ]);

      await conn.execute(
        `INSERT INTO ProductoCache
           (id_producto, codigo_ean13, nombre, precio_venta, stock_actual, stock_minimo, activo, ultima_sincronizacion)
         VALUES ${valuesSql}
         ON DUPLICATE KEY UPDATE
           codigo_ean13 = IF(FIND_IN_SET(VALUES(id_producto), ?) > 0, codigo_ean13, VALUES(codigo_ean13)),
           nombre = IF(FIND_IN_SET(VALUES(id_producto), ?) > 0, nombre, VALUES(nombre)),
           precio_venta = IF(FIND_IN_SET(VALUES(id_producto), ?) > 0, precio_venta, VALUES(precio_venta)),
           stock_actual = IF(FIND_IN_SET(VALUES(id_producto), ?) > 0, stock_actual, VALUES(stock_actual)),
           stock_minimo = IF(FIND_IN_SET(VALUES(id_producto), ?) > 0, stock_minimo, VALUES(stock_minimo)),
           activo = TRUE,
           ultima_sincronizacion = NOW()`,
        [
          ...params,
          protectedProductList,
          protectedProductList,
          protectedProductList,
          protectedStockList,
          protectedProductList,
        ]
      );

      // 3) Desactivar en caché local los productos que ya no están activos en EspoCRM
      if (deactivateMissing) {
        const activeIds = validProducts.map((p) => p.id_producto);
        const idPlaceholders = activeIds.map(() => "?").join(", ");
        await conn.execute(
          `UPDATE ProductoCache
           SET activo = FALSE, ultima_sincronizacion = NOW()
           WHERE id_producto NOT IN (${idPlaceholders}) AND activo = TRUE`,
          activeIds
        );
      }
    } else if (deactivateMissing) {
      await conn.execute(
        `UPDATE ProductoCache
         SET activo = FALSE, ultima_sincronizacion = NOW()
         WHERE activo = TRUE`
      );
    }

    await conn.commit();

    return {
      synced: validProducts.length,
      skipped,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Sincroniza todos los `CProduct` desde EspoCRM hacia `ProductoCache` (upsert completo).
 */
export async function syncProductsFromEspo(options = {}) {
  const { deactivateMissing = true, ...fetchOptions } = options;
  const { records } = await fetchEspoProducts(fetchOptions);
  return upsertProductsCache(records, { deactivateMissing });
}

/**
 * Hace upsert de un único producto recibido.
 */
export async function upsertSingleProduct(rawProduct) {
  return upsertProductsCache([rawProduct], { deactivateMissing: false });
}
