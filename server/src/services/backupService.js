/**
 * Servicio de backups manuales (Configuración → Backups, CU-01/CU-02).
 *
 * Genera un ZIP con:
 *  - dump lógico de `sakura_middleware` y de la base de EspoCRM,
 *  - configuración relevante (`docker-compose.yml`, `espocrm/config-override.php`, `server/.env`),
 *  - sesión de WhatsApp (`server/auth/`) si existe,
 *  - `manifest.json` con fecha, bases, tamaño y hash SHA-256 de cada archivo.
 *
 * Los ZIP viven en `server/backups/` (ignorada por Git). Acá solo se lee la
 * base para exportarla; la integración normal con EspoCRM sigue siendo por API.
 */

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

import { env } from "../config/env.js";
import {
  assertSafeDatabaseName,
  backupIdFromFilename,
  buildBackupId,
  buildBackupManifest,
  buildInsertStatement,
  isValidBackupId,
  quoteSqlIdentifier,
  toBackupFilename,
  BackupError,
} from "./backupLogic.js";
import { buildZip } from "./zipBuilder.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(currentDir, "../..");
const repoRoot = path.resolve(serverRoot, "..");

const CONFIG_FILES = [
  {
    source: path.join(repoRoot, "docker-compose.yml"),
    entry: "config/docker-compose.yml",
    label: "docker-compose.yml",
  },
  {
    source: path.join(repoRoot, "espocrm", "config-override.php"),
    entry: "config/espocrm/config-override.php",
    label: "espocrm/config-override.php",
  },
  {
    source: path.join(serverRoot, ".env"),
    entry: "config/server.env",
    label: "server/.env",
  },
];

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function toBackupRecord(id, stat) {
  const date = stat?.mtime instanceof Date ? stat.mtime : new Date();
  return {
    id,
    filename: toBackupFilename(id),
    sizeBytes: Number(stat?.size ?? 0),
    createdAt: date.toISOString(),
  };
}

function addEntry({ entries, files, name, data, compress = true }) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data ?? ""), "utf8");
  entries.push({ name, data: buffer, compress });
  if (name !== "manifest.json") {
    files.push({ path: name, sizeBytes: buffer.length, sha256: sha256(buffer) });
  }
}

function createDumpConnection() {
  return mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    timezone: "Z",
    // Evita conversiones de fecha al ida y vuelta: el dump guarda el texto tal cual.
    dateStrings: true,
    // Las columnas JSON se exportan como texto original, no como objeto JS.
    jsonStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: false,
  });
}

async function dumpDatabase(connection, database, generatedAtIso) {
  assertSafeDatabaseName(database);

  const [schemaRows] = await connection.query(
    "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
    [database]
  );
  if (schemaRows.length === 0) {
    throw new BackupError(`La base de datos "${database}" no existe en MariaDB.`, 500);
  }

  const [objects] = await connection.query(
    "SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME",
    [database]
  );

  const lines = [];
  lines.push("-- Taller Escuchador Chusmi - Vinoteca Sakura");
  lines.push(`-- Base de datos: ${database}`);
  lines.push(`-- Generado: ${generatedAtIso}`);
  lines.push("SET NAMES utf8mb4;");
  lines.push("SET FOREIGN_KEY_CHECKS=0;");
  lines.push(`USE ${quoteSqlIdentifier(database)};`);
  lines.push("");

  let tableCount = 0;
  let rowCount = 0;

  for (const object of objects) {
    const table = String(object.name);
    const type = String(object.type ?? "").toUpperCase();
    const tableId = `${quoteSqlIdentifier(database)}.${quoteSqlIdentifier(table)}`;

    if (type === "VIEW") {
      const [viewRows] = await connection.query(`SHOW CREATE VIEW ${tableId}`);
      const createView = viewRows[0]?.["Create View"];
      if (createView) {
        lines.push(`DROP VIEW IF EXISTS ${tableId};`);
        lines.push(
          `${String(createView).replace(/DEFINER=`[^`]+`@`[^`]+`\s*/, "")};`
        );
        lines.push("");
      }
      continue;
    }

    const [createRows] = await connection.query(`SHOW CREATE TABLE ${tableId}`);
    const createTable = createRows[0]?.["Create Table"];
    if (!createTable) continue;

    lines.push(`DROP TABLE IF EXISTS ${tableId};`);
    lines.push(`${createTable};`);
    lines.push("");
    tableCount += 1;

    const [rows, fields] = await connection.query({
      sql: `SELECT * FROM ${tableId}`,
      rowsAsArray: true,
    });
    rowCount += rows.length;

    if (rows.length > 0) {
      const columns = fields.map((field) => field.name);
      for (let index = 0; index < rows.length; index += 100) {
        lines.push(
          buildInsertStatement(database, table, columns, rows.slice(index, index + 100))
        );
      }
      lines.push("");
    }
  }

  lines.push("SET FOREIGN_KEY_CHECKS=1;");
  lines.push("");

  return {
    database,
    tables: tableCount,
    rows: rowCount,
    content: lines.join("\n"),
  };
}

async function dumpAllDatabases(generatedAtIso) {
  const connection = await createDumpConnection();
  try {
    await connection.query("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.query("START TRANSACTION WITH CONSISTENT SNAPSHOT");

    const databases = [
      ...new Set([env.db.database, env.backups.espocrmDatabase].filter(Boolean)),
    ];
    const results = [];
    for (const database of databases) {
      results.push(await dumpDatabase(connection, database, generatedAtIso));
    }

    await connection.query("COMMIT");
    return results;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await connection.end().catch(() => {});
  }
}

async function collectConfigEntries({ entries, files, warnings }) {
  for (const config of CONFIG_FILES) {
    try {
      const data = await fs.readFile(config.source);
      addEntry({ entries, files, name: config.entry, data });
    } catch (error) {
      if (error?.code === "ENOENT") {
        warnings.push(`No se encontró ${config.label}; no se incluyó en el backup.`);
        continue;
      }
      throw error;
    }
  }
}

async function walkFiles(directory) {
  const result = [];
  const entries = await fs.readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      result.push(...(await walkFiles(fullPath)));
    } else if (entry.isFile()) {
      result.push(fullPath);
    }
  }
  return result;
}

async function collectAuthEntries({ entries, files, warnings }) {
  const authDir = env.whatsapp.authDir;
  let stat;
  try {
    stat = await fs.stat(authDir);
  } catch (error) {
    if (error?.code === "ENOENT") {
      warnings.push(
        "No se encontró la sesión de WhatsApp (server/auth/); el backup no incluye credenciales de Baileys."
      );
      return;
    }
    throw error;
  }

  if (!stat.isDirectory()) {
    warnings.push(
      "La ruta de sesión de WhatsApp no es una carpeta; el backup no incluye credenciales de Baileys."
    );
    return;
  }

  const authFiles = await walkFiles(authDir);
  if (authFiles.length === 0) {
    warnings.push(
      "La carpeta de sesión de WhatsApp está vacía; el backup no incluye credenciales de Baileys."
    );
    return;
  }

  for (const filePath of authFiles) {
    const relative = path.relative(authDir, filePath).split(path.sep).join("/");
    const data = await fs.readFile(filePath);
    addEntry({ entries, files, name: `whatsapp-auth/${relative}`, data });
  }
}

/**
 * Genera un backup nuevo (CU-02) y devuelve sus metadatos.
 * El ZIP se escribe con flag `wx` para no pisar un backup existente.
 */
export async function createBackup(now = new Date()) {
  const generatedAt = now.toISOString();
  const backupsDir = path.resolve(env.backups.dir);
  await fs.mkdir(backupsDir, { recursive: true });

  const entries = [];
  const files = [];
  const warnings = [];

  const dumps = await dumpAllDatabases(generatedAt);
  for (const dump of dumps) {
    addEntry({
      entries,
      files,
      name: `databases/${dump.database}.sql`,
      data: dump.content,
    });
  }

  await collectConfigEntries({ entries, files, warnings });
  await collectAuthEntries({ entries, files, warnings });

  const manifest = buildBackupManifest({
    generatedAt,
    databases: dumps.map(({ database, tables, rows }) => ({
      name: database,
      tables,
      rows,
    })),
    files,
    warnings,
  });
  const manifestBuffer = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  entries.push({ name: "manifest.json", data: manifestBuffer, compress: true });

  const zipBuffer = buildZip(entries, { now });

  const baseId = buildBackupId(now);
  let id = null;
  let finalPath = null;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = attempt === 0 ? baseId : `${baseId}-${attempt + 1}`;
    const candidatePath = path.join(backupsDir, toBackupFilename(candidate));
    try {
      await fs.writeFile(candidatePath, zipBuffer, { flag: "wx" });
      id = candidate;
      finalPath = candidatePath;
      break;
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
  }

  if (!id || !finalPath) {
    throw new BackupError("No se pudo asignar un nombre único al backup.", 500);
  }

  const stat = await fs.stat(finalPath);
  return toBackupRecord(id, stat);
}

/** Lista los backups disponibles, del más reciente al más antiguo. */
export async function listBackups() {
  const backupsDir = path.resolve(env.backups.dir);
  await fs.mkdir(backupsDir, { recursive: true });

  const dirents = await fs.readdir(backupsDir, { withFileTypes: true });
  const records = [];

  for (const dirent of dirents) {
    if (!dirent.isFile()) continue;
    const id = backupIdFromFilename(dirent.name);
    if (!id) continue;
    const stat = await fs
      .stat(path.join(backupsDir, dirent.name))
      .catch(() => null);
    if (!stat?.isFile()) continue;
    records.push(toBackupRecord(id, stat));
  }

  records.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return b.id.localeCompare(a.id);
  });
  return records;
}

/** Resuelve un backup para descarga (CU-01), validando el ID y la ruta. */
export async function getBackupForDownload(rawId) {
  const id = String(rawId ?? "").trim();
  if (!isValidBackupId(id)) {
    throw new BackupError("ID de backup inválido.", 400);
  }

  const backupsDir = path.resolve(env.backups.dir);
  const filename = toBackupFilename(id);
  const filePath = path.resolve(backupsDir, filename);
  if (path.dirname(filePath) !== backupsDir) {
    throw new BackupError("ID de backup inválido.", 400);
  }

  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new BackupError("Backup no encontrado.", 404);
    }
    throw error;
  }

  if (!stat.isFile()) {
    throw new BackupError("Backup no encontrado.", 404);
  }

  return { ...toBackupRecord(id, stat), filePath };
}
