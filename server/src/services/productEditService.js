import { pool } from "../database/db.js";
import {
  createEspoRecord,
  deleteEspoRecord,
  updateEspoRecord,
} from "./espocrmClient.js";
import {
  normalizeNewProduct,
  normalizeProductChanges,
  ProductError,
} from "./productLogic.js";
import {
  enqueue,
  supersedeProductPendingJobs,
} from "./syncQueueService.js";

const PRODUCT_SELECT = `SELECT id_producto, codigo_ean13, nombre, precio_venta,
       stock_actual, stock_minimo, activo, ultima_sincronizacion
  FROM ProductoCache`;

function isRetryableEspoError(error) {
  const status = Number(error?.httpStatus);
  if (!Number.isFinite(status) || status === 0) return true;
  return status >= 500 || status === 408 || status === 429;
}

function mapEspoWriteError(error, action = "actualizar") {
  const status = Number(error?.httpStatus);
  const detail = String(error?.espoMessage ?? "").trim();

  if (status === 404) {
    return new ProductError("Producto no encontrado en EspoCRM.", 404);
  }
  if (status === 409) {
    return new ProductError(
      detail || "EspoCRM rechazó el producto por un conflicto de datos.",
      409
    );
  }
  if (status === 400) {
    return new ProductError(detail || "EspoCRM rechazó los datos del producto.", 400);
  }
  return new ProductError(
    detail || error?.message || `No se pudo ${action} el producto en EspoCRM.`,
    502
  );
}

function normalizeProductId(id) {
  const productId = String(id ?? "").trim();
  if (!productId || productId.length > 36) {
    throw new ProductError("ID de producto inválido.", 400);
  }
  return productId;
}

/**
 * Edita un producto en `ProductoCache` y en EspoCRM vía API REST.
 *
 * - Si EspoCRM responde OK, se guarda el estado objetivo completo y se
 *   descartan trabajos pendientes obsoletos del mismo producto.
 * - Si EspoCRM no está disponible (red/timeout/5xx), el cambio se guarda
 *   localmente y se encola `PRODUCTO / ACTUALIZAR_PRODUCTO` dentro de la misma
 *   transacción para reintentarlo en segundo plano.
 * - Errores de validación de EspoCRM (400/404/409) se devuelven al cliente sin
 *   encolar ni modificar la caché local.
 */
export async function updateProduct(id, body = {}) {
  const productId = normalizeProductId(id);
  const changes = normalizeProductChanges(body);
  const conn = await pool.getConnection();
  let queued = false;

  try {
    await conn.beginTransaction();

    const [rows] = await conn.execute(
      `${PRODUCT_SELECT} WHERE id_producto = ? LIMIT 1 FOR UPDATE`,
      [productId]
    );
    if (rows.length === 0) {
      throw new ProductError("Producto no encontrado en caché.", 404);
    }
    const current = rows[0];

    if (
      changes.ean13Code !== undefined &&
      changes.ean13Code !== current.codigo_ean13
    ) {
      const [duplicates] = await conn.execute(
        `SELECT id_producto
         FROM ProductoCache
         WHERE codigo_ean13 = ? AND id_producto <> ?
         LIMIT 1`,
        [changes.ean13Code, productId]
      );
      if (duplicates.length > 0) {
        throw new ProductError("Ya existe otro producto con ese código EAN-13.", 409);
      }
    }

    const target = {
      name: changes.name ?? current.nombre,
      ean13Code: changes.ean13Code ?? current.codigo_ean13,
      salePrice: changes.salePrice ?? Number(current.precio_venta),
      currentStock: changes.currentStock ?? Number(current.stock_actual),
      minStock: changes.minStock ?? Number(current.stock_minimo),
    };

    let espSynced = false;
    try {
      await updateEspoRecord("CProduct", productId, target);
      espSynced = true;
    } catch (error) {
      if (!isRetryableEspoError(error)) {
        throw mapEspoWriteError(error);
      }
      await enqueue(conn, {
        entity: "PRODUCTO",
        referenceId: productId,
        operation: "ACTUALIZAR_PRODUCTO",
        payload: { productId, ...target },
      });
      queued = true;
    }

    if (espSynced) {
      await supersedeProductPendingJobs(conn, productId);
    }

    await conn.execute(
      `UPDATE ProductoCache
       SET codigo_ean13 = ?,
           nombre = ?,
           precio_venta = ?,
           stock_actual = ?,
           stock_minimo = ?,
           activo = TRUE
           ${espSynced ? ", ultima_sincronizacion = NOW()" : ""}
       WHERE id_producto = ?`,
      [
        target.ean13Code,
        target.name,
        target.salePrice,
        target.currentStock,
        target.minStock,
        productId,
      ]
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const [updatedRows] = await pool.execute(
    `${PRODUCT_SELECT} WHERE id_producto = ? LIMIT 1`,
    [productId]
  );
  return { productRow: updatedRows[0] ?? null, queued };
}

/**
 * Crea un producto en EspoCRM (`CProduct`) y lo guarda en `ProductoCache`.
 * El alta requiere EspoCRM disponible porque el `id_producto` lo asigna el CRM.
 * Si la caché local ya tiene una fila inactiva con el mismo EAN-13 (un producto
 * eliminado), su código se "estaciona" para liberar la clave única sin perder
 * el histórico de ventas/pedidos.
 */
export async function createProduct(body = {}) {
  const data = normalizeNewProduct(body);

  const [existing] = await pool.execute(
    "SELECT id_producto, activo FROM ProductoCache WHERE codigo_ean13 = ? LIMIT 1",
    [data.ean13Code]
  );
  if (existing.length > 0 && Boolean(existing[0].activo)) {
    throw new ProductError("Ya existe un producto con ese código EAN-13.", 409);
  }

  let created;
  try {
    created = await createEspoRecord("CProduct", data);
  } catch (error) {
    throw mapEspoWriteError(error, "crear");
  }

  const productId = String(created?.id ?? "").trim();
  if (!productId || productId.length > 36) {
    throw new ProductError("EspoCRM no devolvió un ID válido para el producto creado.", 502);
  }

  const conn = await pool.getConnection();
  let committed = false;

  try {
    await conn.beginTransaction();

    const [conflicts] = await conn.execute(
      `SELECT id_producto, activo
       FROM ProductoCache
       WHERE codigo_ean13 = ?
       FOR UPDATE`,
      [data.ean13Code]
    );

    if (conflicts.some((row) => Boolean(row.activo))) {
      throw new ProductError("Ya existe un producto con ese código EAN-13.", 409);
    }

    for (const row of conflicts) {
      const parkedCode = `__OLD_${row.id_producto}`.slice(0, 100);
      await conn.execute(
        `UPDATE ProductoCache
         SET codigo_ean13 = ?, activo = FALSE, ultima_sincronizacion = NOW()
         WHERE id_producto = ?`,
        [parkedCode, row.id_producto]
      );
      await supersedeProductPendingJobs(conn, row.id_producto);
    }

    await conn.execute(
      `INSERT INTO ProductoCache
         (id_producto, codigo_ean13, nombre, precio_venta, stock_actual, stock_minimo, activo, ultima_sincronizacion)
       VALUES (?, ?, ?, ?, ?, ?, TRUE, NOW())`,
      [
        productId,
        data.ean13Code,
        data.name,
        data.salePrice,
        data.currentStock,
        data.minStock,
      ]
    );

    await conn.commit();
    committed = true;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (!committed) {
      // Compensación: si no se pudo guardar en la caché local, deshacemos el
      // alta en EspoCRM para no dejar un producto huérfano en el CRM.
      await deleteEspoRecord("CProduct", productId).catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  const [createdRows] = await pool.execute(
    `${PRODUCT_SELECT} WHERE id_producto = ? LIMIT 1`,
    [productId]
  );
  return { productRow: createdRows[0] ?? null };
}

/**
 * Elimina un producto: borrado lógico en EspoCRM (`DELETE CProduct`, que marca
 * `deleted=1`) y baja lógica en `ProductoCache` (`activo = FALSE`).
 *
 * No se borra la fila local para conservar la trazabilidad de ventas y pedidos
 * históricos; el producto deja de aparecer en Stock, Caja y el parser de WhatsApp.
 */
export async function deleteProduct(id) {
  const productId = normalizeProductId(id);

  const [rows] = await pool.execute(
    `${PRODUCT_SELECT} WHERE id_producto = ? LIMIT 1`,
    [productId]
  );
  if (rows.length === 0) {
    throw new ProductError("Producto no encontrado en caché.", 404);
  }
  if (!Boolean(rows[0].activo)) {
    throw new ProductError("El producto ya está eliminado.", 409);
  }

  try {
    await deleteEspoRecord("CProduct", productId);
  } catch (error) {
    throw mapEspoWriteError(error, "eliminar");
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.execute(
      `UPDATE ProductoCache
       SET activo = FALSE, ultima_sincronizacion = NOW()
       WHERE id_producto = ?`,
      [productId]
    );
    await supersedeProductPendingJobs(conn, productId);
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  return { id: productId };
}
