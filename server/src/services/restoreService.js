/**
 * Servicio de restauración de backups (mejora adicional de Configuración → Backups).
 *
 * Flujo:
 *  1. Valida el ZIP, su manifiesto y los hashes SHA-256 (sin tocar nada).
 *  2. Genera automáticamente un backup de seguridad del estado actual.
 *  3. Restaura los dumps de las bases locales y de EspoCRM.
 *  4. Restaura configuración (`docker-compose.yml`, `config-override.php`,
 *     `server/.env`) y, si existe en el backup, la sesión de WhatsApp.
 *
 * La base de EspoCRM se lee/escribe con una conexión dedicada porque su
 * restauración no puede hacerse por API REST; la operación normal del sistema
 * sigue usando la API REST.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

import { env } from "../config/env.js";
import { BackupError, quoteSqlIdentifier } from "./backupLogic.js";
import { createBackup } from "./backupService.js";
import {
  assertRestorableSqlStatements,
  parseRestoreManifest,
  validateRestoreArchive,
} from "./restoreLogic.js";
import { startSyncWorker, stopSyncWorker } from "./syncQueueService.js";
import { startWhatsApp, stopWhatsApp } from "./whatsappService.js";
import { readZip } from "./zipBuilder.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(currentDir, "../..");
const repoRoot = path.resolve(serverRoot, "..");

const CONFIG_DESTINATIONS = new Map([
  [
    "config/docker-compose.yml",
    { target: path.join(repoRoot, "docker-compose.yml"), label: "docker-compose.yml" },
  ],
  [
    "config/espocrm/config-override.php",
    {
      target: path.join(repoRoot, "espocrm", "config-override.php"),
      label: "espocrm/config-override.php",
    },
  ],
  [
    "config/server.env",
    { target: path.join(serverRoot, ".env"), label: "server/.env" },
  ],
]);

const CONFIG_ENTRY_NAMES = [...CONFIG_DESTINATIONS.keys()];

let restoreInProgress = false;

function expectedDatabases() {
  return [
    ...new Set([env.db.database, env.backups.espocrmDatabase].filter(Boolean)),
  ];
}

function loadRestoreArchive(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BackupError("Enviá el archivo ZIP del backup.", 400);
  }

  let entries;
  try {
    entries = readZip(buffer);
  } catch (error) {
    throw new BackupError(error?.message || "El archivo no es un ZIP válido.", 400);
  }

  const manifestBuffer = entries.get("manifest.json");
  if (!manifestBuffer) {
    throw new BackupError(
      "El ZIP no contiene manifest.json; no parece un backup generado por Sakura.",
      400
    );
  }

  const manifest = parseRestoreManifest(manifestBuffer);
  const archive = validateRestoreArchive({
    entries,
    manifest,
    expectedDatabases: expectedDatabases(),
    configEntries: CONFIG_ENTRY_NAMES,
  });

  return { entries, manifest, ...archive };
}

function buildRestorePreview(archive) {
  const manifestDatabases = new Map(
    (archive.manifest.databases ?? []).map((database) => [database?.name, database])
  );

  const databases = [...archive.databaseDumps.keys()].map((name) => {
    const meta = manifestDatabases.get(name);
    return {
      name,
      tables: Number(meta?.tables) || 0,
      rows: Number(meta?.rows) || 0,
    };
  });

  const configFiles = [...archive.configEntries.keys()]
    .map((entry) => CONFIG_DESTINATIONS.get(entry)?.label ?? entry)
    .sort();

  const warnings = Array.isArray(archive.manifest.warnings)
    ? archive.manifest.warnings.filter((warning) => typeof warning === "string")
    : [];

  return {
    generatedAt: archive.manifest.generatedAt,
    application: archive.manifest.application ?? null,
    databases,
    configFiles,
    authFiles: archive.authEntries.length,
    fileCount: archive.manifest.files.length,
    warnings,
    includesConfig: configFiles.length > 0,
    includesAuth: archive.authEntries.length > 0,
  };
}

/** Inspecciona un ZIP sin modificar bases ni archivos (confirmación previa en la UI). */
export async function inspectBackupZip(buffer) {
  const archive = loadRestoreArchive(buffer);
  return {
    preview: buildRestorePreview(archive),
    manifest: archive.manifest,
  };
}

function createRestoreConnection() {
  return mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    timezone: "Z",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    multipleStatements: false,
  });
}

async function restoreDatabase(connection, database, sql) {
  const [schemaRows] = await connection.query(
    "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?",
    [database]
  );
  if (schemaRows.length === 0) {
    throw new BackupError(`La base de datos "${database}" no existe en MariaDB.`, 500);
  }

  let statements;
  try {
    statements = assertRestorableSqlStatements(sql, `dump de ${database}`);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(`No se pudo interpretar el dump de ${database}.`, 400);
  }

  // El dump del `CREATE TABLE` no califica la base y el final del dump vuelve a
  // activar las foreign keys: seleccionar la base y desactivarlas por cada una.
  await connection.query("SET FOREIGN_KEY_CHECKS=0");
  await connection.query(`USE ${quoteSqlIdentifier(database)}`);

  const [objects] = await connection.query(
    `SELECT TABLE_NAME AS name, TABLE_TYPE AS type
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = ?
      ORDER BY CASE WHEN TABLE_TYPE = 'VIEW' THEN 0 ELSE 1 END, TABLE_NAME`,
    [database]
  );

  let dropped = 0;
  for (const object of objects) {
    const name = String(object.name);
    const type = String(object.type ?? "").toUpperCase();
    const objectId = `${quoteSqlIdentifier(database)}.${quoteSqlIdentifier(name)}`;
    await connection.query(
      type === "VIEW"
        ? `DROP VIEW IF EXISTS ${objectId}`
        : `DROP TABLE IF EXISTS ${objectId}`
    );
    dropped += 1;
  }

  let executed = 0;
  for (const statement of statements) {
    try {
      await connection.query(statement);
    } catch (error) {
      throw new BackupError(
        `Error al restaurar la base "${database}": ${error?.message || "sentencia SQL inválida"}`,
        500
      );
    }
    executed += 1;
  }

  return { name: database, droppedObjects: dropped, statements: executed };
}

async function writeFileAtomic(destination, data) {
  await fs.mkdir(path.dirname(destination), { recursive: true });
  const tempPath = `${destination}.restore-${process.pid}-${Date.now()}.tmp`;
  await fs.writeFile(tempPath, data);
  try {
    await fs.rename(tempPath, destination);
  } catch (error) {
    if (["EPERM", "EEXIST", "EACCES"].includes(error?.code)) {
      await fs.writeFile(destination, data);
      await fs.rm(tempPath, { force: true });
      return;
    }
    await fs.rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function restoreConfigEntries(configEntries) {
  const restored = [];
  for (const [entry, data] of configEntries) {
    const destination = CONFIG_DESTINATIONS.get(entry);
    if (!destination) {
      throw new BackupError(`Entrada de configuración no reconocida: ${entry}.`, 400);
    }
    await writeFileAtomic(destination.target, data);
    restored.push(destination.label);
  }
  return restored.sort();
}

async function restoreAuthEntries(authEntries) {
  if (authEntries.length === 0) return 0;

  const authDir = path.resolve(env.whatsapp.authDir);
  const authRoot = `${authDir}${path.sep}`;

  // Validar todas las rutas antes de borrar la sesión actual.
  const resolved = authEntries.map((entry) => {
    const target = path.resolve(authDir, entry.relativePath);
    if (target === authDir || !target.startsWith(authRoot)) {
      throw new BackupError(
        `Ruta de sesión de WhatsApp inválida en el backup: ${entry.relativePath}.`,
        400
      );
    }
    return { target, data: entry.data };
  });

  await fs.rm(authDir, { recursive: true, force: true });
  await fs.mkdir(authDir, { recursive: true });
  for (const entry of resolved) {
    await writeFileAtomic(entry.target, entry.data);
  }
  return resolved.length;
}

/**
 * Restaura un backup completo desde el ZIP subido por el usuario.
 * Antes de tocar nada genera un backup de seguridad del estado actual.
 */
export async function restoreBackupFromZip(buffer) {
  if (restoreInProgress) {
    throw new BackupError("Ya hay una restauración de backup en curso.", 409);
  }
  restoreInProgress = true;

  let connection = null;
  let whatsappStopped = false;
  let workerStopped = false;
  try {
    const archive = loadRestoreArchive(buffer);
    const preview = buildRestorePreview(archive);

    const safetyBackup = await createBackup();

    // Pausar el worker y el escuchador para que no escriban en las bases
    // mientras se reemplazan las tablas (se reanudan en `finally`).
    await stopSyncWorker();
    workerStopped = true;
    try {
      await stopWhatsApp();
      whatsappStopped = true;
    } catch (error) {
      console.warn("[Backups] No se pudo detener WhatsApp antes de restaurar:", error?.message);
    }

    connection = await createRestoreConnection();
    await connection.query("SET FOREIGN_KEY_CHECKS=0");
    const databases = [];
    try {
      for (const [database, sql] of archive.databaseDumps) {
        databases.push(await restoreDatabase(connection, database, sql));
      }
    } finally {
      await connection.query("SET FOREIGN_KEY_CHECKS=1").catch(() => {});
    }
    await connection.end().catch(() => {});
    connection = null;

    const configFiles = await restoreConfigEntries(archive.configEntries);

    const authFiles = await restoreAuthEntries(archive.authEntries);

    const notes = [];
    if (archivesIncludesEspo(archive)) {
      notes.push(
        "Reiniciá los contenedores de EspoCRM (espocrm y espocrm-daemon) para que tome la base restaurada."
      );
    }
    if (configFiles.includes("server/.env") || authFiles > 0) {
      notes.push(
        "Reiniciá el backend para aplicar la configuración y/o la sesión de WhatsApp restaurada."
      );
    }
    if (configFiles.includes("docker-compose.yml")) {
      notes.push("Si se restauró docker-compose.yml, aplicá los cambios con docker compose up -d.");
    }

    return {
      restoredAt: new Date().toISOString(),
      preview,
      safetyBackup,
      databases,
      configFiles,
      authFiles,
      notes,
    };
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError(
      `No se pudo restaurar el backup: ${error?.message || "error inesperado"}`,
      500
    );
  } finally {
    if (connection) await connection.end().catch(() => {});
    if (workerStopped) startSyncWorker();
    if (whatsappStopped && env.whatsapp.enabled) {
      await startWhatsApp().catch((error) => {
        console.warn("[Backups] No se pudo reiniciar WhatsApp tras restaurar:", error?.message);
      });
    }
    restoreInProgress = false;
  }
}

function archivesIncludesEspo(archive) {
  return archive.databaseDumps.has(env.backups.espocrmDatabase);
}
