/**
 * Seeder de productos de prueba para la Vinoteca Sakura.
 *
 * Escribe en EspoCRM (`CProduct`) **vía API REST**, nunca con SQL directo sobre la
 * base `espocrm` (regla de oro del proyecto). Después sincroniza `ProductoCache`
 * para que la Caja y el parser tengan catálogo local.
 *
 * Es idempotente: busca cada EAN-13 en EspoCRM y crea el producto si no existe o
 * actualiza nombre/precio/stock si ya está. No borra productos que no estén acá.
 *
 * Uso: `npm run seed:products` (desde `server/`).
 */

import { createEspoRecord, fetchAllEspoRecords, updateEspoRecord } from "../src/services/espocrmClient.js";
import { syncProductsFromEspo } from "../src/services/productSyncService.js";
import { pool } from "../src/database/db.js";

/**
 * Catálogo mínimo de prueba: vinos con EAN-13 válido, precio en ARS y stock inicial.
 * Los nombres incluyen la variedad para poder probar el parser de lenguaje informal.
 */
const SEED_PRODUCTS = [
  {
    ean13Code: "7790895000010",
    name: "Trapiche Oak Cask Malbec 750 ml",
    salePrice: 12500,
    currentStock: 24,
    minStock: 6,
  },
  {
    ean13Code: "7790895000027",
    name: "Rutini Malbec 750 ml",
    salePrice: 28900,
    currentStock: 12,
    minStock: 4,
  },
  {
    ean13Code: "7790895000034",
    name: "Catena Zapata Malbec Argentino 750 ml",
    salePrice: 46500,
    currentStock: 6,
    minStock: 3,
  },
  {
    ean13Code: "7790895000041",
    name: "Norton Reserva Malbec 750 ml",
    salePrice: 15800,
    currentStock: 18,
    minStock: 6,
  },
  {
    ean13Code: "7790895000058",
    name: "Luigi Bosca Malbec 750 ml",
    salePrice: 22400,
    currentStock: 10,
    minStock: 4,
  },
  {
    ean13Code: "7790895000065",
    name: "Salentein Reserva Malbec 750 ml",
    salePrice: 18900,
    currentStock: 15,
    minStock: 6,
  },
  {
    ean13Code: "7790895000072",
    name: "Santa Julia Malbec 750 ml",
    salePrice: 8900,
    currentStock: 30,
    minStock: 12,
  },
  {
    ean13Code: "7790895000089",
    name: "Zuccardi Serie A Malbec 750 ml",
    salePrice: 19700,
    currentStock: 9,
    minStock: 3,
  },
  {
    ean13Code: "7790895000096",
    name: "Chandon Extra Brut 750 ml",
    salePrice: 24500,
    currentStock: 8,
    minStock: 4,
  },
  {
    ean13Code: "7790895000102",
    name: "Doña Paula Estate Malbec 750 ml",
    salePrice: 17400,
    currentStock: 14,
    minStock: 6,
  },
];

/**
 * Valida el dígito verificador de un EAN-13 (13 dígitos, módulo 10).
 */
function isValidEan13(code) {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(code[12]);
}

async function main() {
  const invalid = SEED_PRODUCTS.filter((p) => !isValidEan13(p.ean13Code));
  if (invalid.length > 0) {
    throw new Error(
      `EAN-13 inválido en el seeder: ${invalid.map((p) => p.ean13Code).join(", ")}`
    );
  }

  const { records } = await fetchAllEspoRecords("CProduct");
  const byEan = new Map(
    records.map((record) => [String(record.ean13Code ?? "").trim(), record])
  );

  let created = 0;
  let updated = 0;

  for (const product of SEED_PRODUCTS) {
    const payload = {
      name: product.name,
      ean13Code: product.ean13Code,
      salePrice: product.salePrice,
      currentStock: product.currentStock,
      minStock: product.minStock,
    };

    const existing = byEan.get(product.ean13Code);
    if (existing) {
      await updateEspoRecord("CProduct", existing.id, payload);
      updated += 1;
    } else {
      await createEspoRecord("CProduct", payload);
      created += 1;
    }
  }

  console.log(
    `[Seed] CProduct: ${created} creados, ${updated} actualizados (${SEED_PRODUCTS.length} en total).`
  );

  const sync = await syncProductsFromEspo();
  console.log(
    `[Seed] ProductoCache sincronizado: ${sync.synced} productos (omitidos: ${sync.skipped.length}).`
  );
}

main()
  .catch((error) => {
    console.error("[Seed] Error:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end().catch(() => {});
  });
