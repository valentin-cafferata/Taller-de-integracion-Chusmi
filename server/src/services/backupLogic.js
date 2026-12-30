/**
 * Lógica pura del módulo de backups (Fase 4 — CU-01/CU-02).
 *
 * No toca la base ni el sistema de archivos: valida identificadores seguros,
 * formatea literales/INSERT de SQL para el dump lógico y arma el manifiesto
 * que acompaña a cada ZIP.
 */

import mysql from "mysql2";

export class BackupError extends Error {
  constructor(message, httpStatus = 400) {
    super(message);
    this.name = "BackupError";
    this.httpStatus = httpStatus;
  }
}

const BACKUP_ID_REGEX = /^backup-\d{8}-\d{6}(?:-\d+)?$/;
const DATABASE_NAME_REGEX = /^[A-Za-z0-9_]+$/;

function pad2(value) {
  return String(value).padStart(2, "0");
}

/** Identificador base `backup-AAAAMMDD-HHMMSS` (en UTC) para una fecha dada. */
export function buildBackupId(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    throw new BackupError("Fecha inválida para generar el backup.", 500);
  }
  const stamp = `${value.getUTCFullYear()}${pad2(value.getUTCMonth() + 1)}${pad2(
    value.getUTCDate()
  )}`;
  const time = `${pad2(value.getUTCHours())}${pad2(value.getUTCMinutes())}${pad2(
    value.getUTCSeconds()
  )}`;
  return `backup-${stamp}-${time}`;
}

/** Valida un ID de backup antes de usarlo en una ruta de archivo. */
export function isValidBackupId(value) {
  return typeof value === "string" && BACKUP_ID_REGEX.test(value);
}

export function toBackupFilename(id) {
  if (!isValidBackupId(id)) {
    throw new BackupError("ID de backup inválido.", 400);
  }
  return `${id}.zip`;
}

/** Devuelve el ID si el nombre es un backup válido; si no, `null`. */
export function backupIdFromFilename(filename) {
  if (typeof filename !== "string" || !filename.endsWith(".zip")) return null;
  const id = filename.slice(0, -4);
  return isValidBackupId(id) ? id : null;
}

/** Nombres de base permitidos en el dump (sin comillas ni caracteres raros). */
export function isValidDatabaseName(value) {
  return typeof value === "string" && DATABASE_NAME_REGEX.test(value);
}

export function assertSafeDatabaseName(value) {
  if (!isValidDatabaseName(value)) {
    throw new BackupError(`Nombre de base de datos inválido para backup: ${value}`, 500);
  }
  return value;
}

export function quoteSqlIdentifier(identifier) {
  const text = String(identifier ?? "");
  if (!text) {
    throw new BackupError("Identificador SQL vacío.", 500);
  }
  return `\`${text.replace(/`/g, "``")}\``;
}

/**
 * Convierte un valor de fila en un literal SQL seguro.
 * Las fechas se serializan en UTC (la conexión de dump usa `timezone: "Z"` y
 * `dateStrings: true`, así que normalmente ya llegan como strings).
 */
export function formatSqlLiteral(value) {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "NULL";
    const iso = value.toISOString();
    return `'${iso.slice(0, 10)} ${iso.slice(11, 19)}'`;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "NULL";
    return String(value);
  }
  if (Buffer.isBuffer(value)) {
    return mysql.escape(value);
  }
  // Columnas JSON (u objetos devueltos por el driver): se guardan como texto
  // JSON, nunca como `clave` = valor (que sería una asignación inválida).
  if (typeof value === "object") {
    return mysql.escape(JSON.stringify(value));
  }
  return mysql.escape(value);
}

/** INSERT multi-fila para un bloque de filas (arreglos en el orden de columnas). */
export function buildInsertStatement(database, table, columns, rows) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new BackupError("No se puede armar un INSERT sin columnas.", 500);
  }
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new BackupError("No se puede armar un INSERT sin filas.", 500);
  }

  const tableId = `${quoteSqlIdentifier(database)}.${quoteSqlIdentifier(table)}`;
  const columnList = columns.map(quoteSqlIdentifier).join(", ");
  const values = rows
    .map((row) => `(${row.map(formatSqlLiteral).join(", ")})`)
    .join(",\n  ");

  return `INSERT INTO ${tableId} (${columnList}) VALUES\n  ${values};`;
}

/** Manifiesto que viaja dentro del ZIP con el detalle de lo incluido. */
export function buildBackupManifest({
  generatedAt = new Date().toISOString(),
  databases = [],
  files = [],
  warnings = [],
} = {}) {
  return {
    version: 1,
    application: "Taller Escuchador Chusmi - Vinoteca Sakura",
    generatedAt,
    databases: databases.map((database) => ({
      name: database.name,
      tables: database.tables ?? 0,
      rows: database.rows ?? 0,
    })),
    files: files.map((file) => ({
      path: file.path,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    })),
    warnings: [...warnings],
  };
}
