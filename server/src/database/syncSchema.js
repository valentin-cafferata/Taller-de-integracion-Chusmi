import { pool } from "./db.js";

/**
 * Garantiza que la cola offline acepte la operación `ACTUALIZAR_PRODUCTO`
 * en instalaciones existentes (el ENUM original solo tenía CREAR,
 * ACTUALIZAR_STOCK y ANULAR).
 */
export async function ensureSyncSchema() {
  const [rows] = await pool.query(
    `SELECT COLUMN_TYPE AS columnType
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'ColaSincronizacion'
       AND COLUMN_NAME = 'operacion'
     LIMIT 1`
  );

  const columnType = String(rows?.[0]?.columnType ?? "");
  if (!columnType || columnType.includes("ACTUALIZAR_PRODUCTO")) return;

  await pool.query(
    `ALTER TABLE ColaSincronizacion
     MODIFY COLUMN operacion ENUM('CREAR', 'ACTUALIZAR_STOCK', 'ACTUALIZAR_PRODUCTO', 'ANULAR') NOT NULL`
  );
}
