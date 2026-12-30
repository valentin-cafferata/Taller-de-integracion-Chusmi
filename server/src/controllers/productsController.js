import { query } from "../database/db.js";
import { toProductDto } from "../mappers/apiMappers.js";
import { syncProductsFromEspo } from "../services/productSyncService.js";
import {
  createProduct as createProductService,
  deleteProduct as deleteProductService,
  updateProduct as updateProductService,
} from "../services/productEditService.js";
import { ProductError } from "../services/productLogic.js";
import { isValidEan13, normalizeEan13Code } from "../services/ean13.js";

/**
 * GET /api/products
 * Lista productos desde la caché local `ProductoCache` (soporta `?q=` y `?includeInactive=true`).
 */
async function listProducts(req, res) {
  try {
    const includeInactive = String(req.query?.includeInactive).toLowerCase() === "true";
    const search = typeof req.query?.q === "string" ? req.query.q.trim() : "";

    const conditions = [];
    const params = [];

    if (!includeInactive) {
      conditions.push("activo = TRUE");
    }

    if (search !== "") {
      conditions.push("(nombre LIKE ? OR codigo_ean13 LIKE ?)");
      const pattern = `%${search}%`;
      params.push(pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const rows = await query(
      `SELECT id_producto, codigo_ean13, nombre, precio_venta, stock_actual, stock_minimo, activo, ultima_sincronizacion
       FROM ProductoCache
       ${whereClause}
       ORDER BY nombre ASC`,
      params
    );

    const items = rows.map(toProductDto);
    return res.json({ ok: true, total: items.length, items });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * GET /api/products/ean/:code
 * Búsqueda rápida por código EAN-13 desde `ProductoCache` para la Caja POS.
 */
async function getProductByEan(req, res) {
  try {
    const code = normalizeEan13Code(req.params?.code);
    if (!isValidEan13(code)) {
      return res.status(400).json({ ok: false, error: "Código EAN-13 inválido." });
    }

    const rows = await query(
      `SELECT id_producto, codigo_ean13, nombre, precio_venta, stock_actual, stock_minimo, activo, ultima_sincronizacion
       FROM ProductoCache
       WHERE codigo_ean13 = ? AND activo = TRUE
       LIMIT 1`,
      [code]
    );

    if (rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Producto no encontrado." });
    }

    return res.json({ ok: true, item: toProductDto(rows[0]) });
  } catch (error) {
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * POST /api/products/sync
 * Fuerza la sincronización de `CProduct` desde EspoCRM hacia `ProductoCache`.
 */
async function syncProducts(req, res) {
  try {
    const result = await syncProductsFromEspo();
    return res.json({ ok: true, ...result });
  } catch (error) {
    return res.status(502).json({ ok: false, error: error.message });
  }
}

/**
 * PUT /api/products/:id
 * Edita producto (nombre, EAN-13, precio, stock actual y stock mínimo) en
 * EspoCRM vía API REST y actualiza `ProductoCache`; si EspoCRM no responde,
 * guarda localmente y encola `PRODUCTO / ACTUALIZAR_PRODUCTO`.
 */
async function updateProduct(req, res) {
  try {
    const result = await updateProductService(req.params?.id, req.body ?? {});
    return res.json({
      ok: true,
      item: toProductDto(result.productRow),
      queued: result.queued,
    });
  } catch (error) {
    if (error instanceof ProductError) {
      return res.status(error.httpStatus).json({ ok: false, error: error.message });
    }
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * POST /api/products
 * Crea un producto en EspoCRM vía API REST y lo guarda en `ProductoCache`.
 */
async function createProduct(req, res) {
  try {
    const result = await createProductService(req.body ?? {});
    return res.status(201).json({
      ok: true,
      item: toProductDto(result.productRow),
    });
  } catch (error) {
    if (error instanceof ProductError) {
      return res.status(error.httpStatus).json({ ok: false, error: error.message });
    }
    return res.status(500).json({ ok: false, error: error.message });
  }
}

/**
 * DELETE /api/products/:id
 * Elimina lógicamente un producto en EspoCRM y lo desactiva en `ProductoCache`.
 */
async function deleteProduct(req, res) {
  try {
    const result = await deleteProductService(req.params?.id);
    return res.json({ ok: true, id: result.id });
  } catch (error) {
    if (error instanceof ProductError) {
      return res.status(error.httpStatus).json({ ok: false, error: error.message });
    }
    return res.status(500).json({ ok: false, error: error.message });
  }
}

export {
  listProducts,
  getProductByEan,
  syncProducts,
  updateProduct,
  createProduct,
  deleteProduct,
};
