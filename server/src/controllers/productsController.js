import { query } from "../database/db.js";
import { normalizeEan13, syncProductsFromEspo } from "../services/productSyncService.js";

function formatProductRow(row) {
  return {
    ...row,
    precio_venta: Number(row.precio_venta),
    activo: Boolean(row.activo),
  };
}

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

    const items = rows.map(formatProductRow);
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
    const code = normalizeEan13(req.params?.code);
    if (!code) {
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

    return res.json({ ok: true, item: formatProductRow(rows[0]) });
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

export {
  listProducts,
  getProductByEan,
  syncProducts,
};
