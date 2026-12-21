/**
 * Seeder idempotente del diccionario `AliasProducto` para los vinos de prueba.
 *
 * Usa el EAN-13 de `ProductoCache` (sincronizada desde EspoCRM) para asociar
 * alias informales a cada producto. Los alias se guardan normalizados
 * (minúsculas, sin acentos) y con umbral de certeza 0.80.
 *
 * No incluye alias genéricos compartidos entre productos (por ejemplo "malbec"),
 * porque el parser los consideraría ambiguos y derivaría a revisión manual.
 *
 * Uso: `npm run seed:aliases` (desde `server/`).
 */

import { pool } from "../src/database/db.js";
import { normalizeText } from "../src/services/orderParserService.js";

const DEFAULT_UMBRAL_CERTEZA = 0.8;

const ALIASES_BY_EAN = {
  "7790895000010": [
    "trapiche",
    "trapiche oak cask",
    "oak cask",
    "trapiche malbec",
  ],
  "7790895000027": ["rutini", "rutini malbec"],
  "7790895000034": [
    "catena",
    "catena zapata",
    "catena zapata malbec argentino",
    "malbec argentino",
  ],
  "7790895000041": ["norton", "norton reserva", "norton malbec"],
  "7790895000058": ["luigi bosca", "bosca", "luigi bosca malbec"],
  "7790895000065": ["salentein", "salentein reserva", "salentein malbec"],
  "7790895000072": ["santa julia", "santa julia malbec"],
  "7790895000089": ["zuccardi", "zuccardi serie a", "serie a", "zuccardi malbec"],
  "7790895000096": ["chandon", "chandon extra brut", "extra brut"],
  "7790895000102": [
    "dona paula",
    "dona paula estate",
    "estate malbec",
    "paula estate",
  ],
};

async function main() {
  const [products] = await pool.execute(
    `SELECT id_producto, codigo_ean13, nombre
     FROM ProductoCache
     WHERE activo = TRUE`
  );

  const byEan = new Map(
    products.map((product) => [String(product.codigo_ean13 ?? "").trim(), product])
  );

  const missingEans = [];
  let upserted = 0;

  for (const [ean, aliases] of Object.entries(ALIASES_BY_EAN)) {
    const product = byEan.get(ean);
    if (!product) {
      missingEans.push(ean);
      continue;
    }

    for (const alias of aliases) {
      const textoAlias = normalizeText(alias);
      if (!textoAlias) continue;

      await pool.execute(
        `INSERT INTO AliasProducto (id_producto, texto_alias, umbral_certeza)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE umbral_certeza = VALUES(umbral_certeza)`,
        [product.id_producto, textoAlias, DEFAULT_UMBRAL_CERTEZA]
      );
      upserted += 1;
    }
  }

  const [[{ total }]] = await pool.query(
    "SELECT COUNT(*) AS total FROM AliasProducto"
  );

  console.log(
    `[Seed] AliasProducto: ${upserted} alias cargados/actualizados (${total} en total).`
  );

  if (missingEans.length > 0) {
    console.warn(
      `[Seed] Faltan productos en ProductoCache para los EAN: ${missingEans.join(", ")}. Corré primero "npm run seed:products".`
    );
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error("[Seed] Error:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
