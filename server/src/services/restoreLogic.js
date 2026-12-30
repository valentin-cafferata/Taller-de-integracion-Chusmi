/**
 * Lógica pura para restaurar backups (mejora adicional de Configuración → Backups).
 *
 * No toca la base ni escribe archivos: valida el manifiesto y las entradas del
 * ZIP, verifica tamaños/hashes y separa el dump SQL en sentencias individuales
 * respetando comillas, escapes y comentarios.
 */

import crypto from "node:crypto";

import { assertSafeDatabaseName, BackupError } from "./backupLogic.js";

/** Entradas de configuración reconocidas dentro del ZIP y su destino en el proyecto. */
export const RESTORE_CONFIG_ENTRIES = [
  "config/docker-compose.yml",
  "config/espocrm/config-override.php",
  "config/server.env",
];

export function parseRestoreManifest(buffer) {
  let manifest;
  try {
    const text = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer ?? "");
    manifest = JSON.parse(text);
  } catch {
    throw new BackupError("El manifest.json del backup no es JSON válido.", 400);
  }

  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new BackupError("El manifest.json del backup es inválido.", 400);
  }
  if (manifest.version !== 1) {
    throw new BackupError(
      `Versión de backup no soportada: ${manifest.version ?? "desconocida"}.`,
      400
    );
  }
  if (!Array.isArray(manifest.files) || !Array.isArray(manifest.databases)) {
    throw new BackupError("El manifest.json no tiene el formato esperado.", 400);
  }
  if (typeof manifest.generatedAt !== "string") {
    throw new BackupError("El manifest.json no indica la fecha de generación.", 400);
  }

  return manifest;
}

/**
 * Valida que el ZIP sea un backup íntegro generado por la app y devuelve las
 * partes listas para restaurar. Lanza `BackupError` (400) si algo no coincide.
 */
export function validateRestoreArchive({
  entries,
  manifest,
  expectedDatabases,
  configEntries = RESTORE_CONFIG_ENTRIES,
}) {
  if (!(entries instanceof Map)) {
    throw new BackupError("Entradas del ZIP inválidas.", 400);
  }

  const databases = (expectedDatabases ?? []).map((name) =>
    assertSafeDatabaseName(name)
  );
  if (databases.length === 0) {
    throw new BackupError("No hay bases configuradas para restaurar.", 500);
  }

  const declaredFiles = new Map();
  for (const file of manifest.files) {
    if (
      !file ||
      typeof file.path !== "string" ||
      !file.path ||
      typeof file.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/i.test(file.sha256) ||
      !Number.isFinite(file.sizeBytes) ||
      file.sizeBytes < 0
    ) {
      throw new BackupError("El manifest.json tiene una entrada de archivo inválida.", 400);
    }
    if (declaredFiles.has(file.path)) {
      throw new BackupError(`Archivo duplicado en el manifest: ${file.path}`, 400);
    }
    declaredFiles.set(file.path, file);
  }

  // Todos los archivos declarados deben estar en el ZIP con tamaño y hash correctos.
  for (const [filePath, meta] of declaredFiles) {
    const data = entries.get(filePath);
    if (!data) {
      throw new BackupError(`Falta el archivo ${filePath} dentro del ZIP.`, 400);
    }
    if (data.length !== meta.sizeBytes) {
      throw new BackupError(`El tamaño de ${filePath} no coincide con el manifest.`, 400);
    }
    const hash = crypto.createHash("sha256").update(data).digest("hex");
    if (hash !== meta.sha256.toLowerCase()) {
      throw new BackupError(
        `El contenido de ${filePath} no coincide con el manifest: el backup está dañado o fue modificado.`,
        400
      );
    }
  }

  // No debe haber archivos extra que el manifest no declare.
  for (const name of entries.keys()) {
    if (name === "manifest.json") continue;
    if (!declaredFiles.has(name)) {
      throw new BackupError(
        `El archivo ${name} no está declarado en el manifest del backup.`,
        400
      );
    }
  }

  const databaseDumps = new Map();
  for (const database of databases) {
    const entryName = `databases/${database}.sql`;
    const data = entries.get(entryName);
    if (!data) {
      throw new BackupError(
        `El backup no contiene el dump de la base "${database}" (${entryName}).`,
        400
      );
    }
    databaseDumps.set(database, data.toString("utf8"));
  }

  const restoredConfigEntries = new Map();
  const authEntries = [];

  for (const name of declaredFiles.keys()) {
    if (name.startsWith("databases/")) {
      const match = /^databases\/([A-Za-z0-9_]+)\.sql$/.exec(name);
      if (!match || !databases.includes(match[1])) {
        throw new BackupError(
          `El backup contiene un dump de base no soportado en este entorno: ${name}.`,
          400
        );
      }
      continue;
    }

    if (name.startsWith("whatsapp-auth/")) {
      const relativePath = name.slice("whatsapp-auth/".length);
      if (!relativePath) {
        throw new BackupError("El ZIP contiene una entrada de sesión de WhatsApp inválida.", 400);
      }
      authEntries.push({ relativePath, data: entries.get(name) });
      continue;
    }

    if (configEntries.includes(name)) {
      restoredConfigEntries.set(name, entries.get(name));
      continue;
    }

    throw new BackupError(`El ZIP contiene un archivo no reconocido: ${name}.`, 400);
  }

  return {
    manifest,
    databaseDumps,
    configEntries: restoredConfigEntries,
    authEntries,
  };
}

/**
 * Divide un dump SQL en sentencias individuales sin romper strings, comillas
 * escapadas, identificadores con backticks ni comentarios.
 */
export function splitSqlStatements(sql) {
  const text = String(sql ?? "");
  const statements = [];
  let current = "";
  let quote = null;
  let index = 0;

  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];

    if (quote) {
      current += char;
      if (char === "\\" && quote !== "`") {
        if (index + 1 < text.length) {
          current += next;
          index += 2;
          continue;
        }
      } else if (char === quote) {
        // Escapes duplicados: '' / "" / ``
        if (next === quote) {
          current += next;
          index += 2;
          continue;
        }
        quote = null;
      }
      index += 1;
      continue;
    }

    if (char === "-" && next === "-") {
      while (index < text.length && text[index] !== "\n") index += 1;
      if (index < text.length) {
        current += "\n";
        index += 1;
      }
      continue;
    }

    if (char === "#") {
      while (index < text.length && text[index] !== "\n") index += 1;
      if (index < text.length) {
        current += "\n";
        index += 1;
      }
      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;
      while (
        index < text.length &&
        !(text[index] === "*" && text[index + 1] === "/")
      ) {
        index += 1;
      }
      index = Math.min(text.length, index + 2);
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      current += char;
      index += 1;
      continue;
    }

    if (char === ";") {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      index += 1;
      continue;
    }

    current += char;
    index += 1;
  }

  if (quote) {
    throw new BackupError("El dump SQL tiene comillas sin cerrar.", 400);
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

// Sentencias que puede contener un dump generado por `backupService.js`.
// Cualquier otra (GRANT, DROP DATABASE, CALL, etc.) se rechaza al restaurar.
const ALLOWED_STATEMENT_PREFIX =
  /^(?:SET\s|USE\s|DROP\s+(?:TABLE|VIEW)\s+IF\s+EXISTS\s|CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|ALGORITHM)\b|INSERT\s+INTO\s)/i;

/**
 * Divide un dump y valida que todas las sentencias sean de esquema/datos
 * compatibles con los backups de la app. Devuelve la lista de sentencias
 * listas para ejecutar una por una.
 */
export function assertRestorableSqlStatements(sql, label = "dump SQL") {
  const statements = splitSqlStatements(sql);
  if (statements.length === 0) {
    throw new BackupError(`El ${label} está vacío.`, 400);
  }

  for (const statement of statements) {
    if (!ALLOWED_STATEMENT_PREFIX.test(statement)) {
      const preview = statement.slice(0, 60).replace(/\s+/g, " ");
      throw new BackupError(
        `El ${label} contiene una sentencia no permitida en la restauración: ${preview}...`,
        400
      );
    }
  }

  return statements;
}
