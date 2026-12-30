import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import { BackupError } from "../src/services/backupLogic.js";
import { buildZip, readZip } from "../src/services/zipBuilder.js";
import {
  assertRestorableSqlStatements,
  parseRestoreManifest,
  splitSqlStatements,
  validateRestoreArchive,
} from "../src/services/restoreLogic.js";

function sha256(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8");
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function buildArchiveEntries() {
  const files = new Map([
    ["databases/sakura_middleware.sql", "-- dump local\nSELECT 1;\n"],
    ["databases/espocrm.sql", "-- dump crm\nSELECT 2;\n"],
    ["config/server.env", "PORT=3001\n"],
    ["whatsapp-auth/creds.json", '{"me":{}}\n'],
  ]);

  const manifest = {
    version: 1,
    application: "Taller Escuchador Chusmi - Vinoteca Sakura",
    generatedAt: "2026-12-30T15:04:05.000Z",
    databases: [
      { name: "sakura_middleware", tables: 10, rows: 50 },
      { name: "espocrm", tables: 150, rows: 1000 },
    ],
    files: [...files].map(([filePath, content]) => ({
      path: filePath,
      sizeBytes: Buffer.byteLength(content),
      sha256: sha256(content),
    })),
    warnings: [],
  };

  return { files, manifest };
}

test("readZip lee un ZIP generado, conserva binarios y detecta daños", () => {
  const zip = buildZip([
    { name: "texto.txt", data: "hola mundo" },
    { name: "binario.dat", data: Buffer.from([0, 1, 2, 255]), compress: false },
  ]);

  const entries = readZip(zip);
  assert.equal(entries.get("texto.txt").toString("utf8"), "hola mundo");
  assert.deepEqual([...entries.get("binario.dat")], [0, 1, 2, 255]);

  // Alterar un byte del contenido almacenado sin compresión debe romper el CRC.
  const plainZip = buildZip([{ name: "a.txt", data: "hola", compress: false }]);
  const contentIndex = plainZip.indexOf(Buffer.from("hola"));
  assert.ok(contentIndex > 0);
  plainZip[contentIndex] ^= 0xff;
  assert.throws(() => readZip(plainZip), /CRC|dañado|descomprimir/);

  assert.throws(() => readZip(Buffer.from("no es un zip")), /ZIP válido/);
  assert.throws(() => readZip(Buffer.alloc(0)), /ZIP válido/);
});

test("parseRestoreManifest valida JSON, versión y estructura", () => {
  const { manifest } = buildArchiveEntries();
  const parsed = parseRestoreManifest(Buffer.from(JSON.stringify(manifest)));
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.databases, manifest.databases);

  assert.throws(
    () => parseRestoreManifest(Buffer.from("{json malo")),
    (error) => error instanceof BackupError && error.httpStatus === 400
  );
  assert.throws(
    () => parseRestoreManifest(Buffer.from(JSON.stringify({ ...manifest, version: 2 }))),
    /Versión de backup no soportada/
  );
  assert.throws(
    () => parseRestoreManifest(Buffer.from(JSON.stringify({ ...manifest, files: null }))),
    /formato esperado/
  );
  assert.throws(
    () => parseRestoreManifest(Buffer.from(JSON.stringify({ ...manifest, generatedAt: null }))),
    /fecha de generación/
  );
});

test("validateRestoreArchive acepta un backup íntegro y separa sus partes", () => {
  const { files, manifest } = buildArchiveEntries();
  const result = validateRestoreArchive({
    entries: files,
    manifest,
    expectedDatabases: ["sakura_middleware", "espocrm"],
    configEntries: ["config/docker-compose.yml", "config/server.env"],
  });

  assert.equal(result.databaseDumps.size, 2);
  assert.equal(result.databaseDumps.get("espocrm").trim(), "-- dump crm\nSELECT 2;");
  assert.deepEqual([...result.configEntries.keys()], ["config/server.env"]);
  assert.equal(result.authEntries.length, 1);
  assert.equal(result.authEntries[0].relativePath, "creds.json");
});

test("validateRestoreArchive rechaza archivos faltantes, alterados o no declarados", () => {
  const base = buildArchiveEntries();

  const missing = new Map(base.files);
  missing.delete("config/server.env");
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: missing,
        manifest: base.manifest,
        expectedDatabases: ["sakura_middleware", "espocrm"],
      }),
    /Falta el archivo config\/server\.env/
  );

  const tampered = new Map(base.files);
  tampered.set("config/server.env", "PORT=9999\n");
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: tampered,
        manifest: base.manifest,
        expectedDatabases: ["sakura_middleware", "espocrm"],
      }),
    /no coincide con el manifest/
  );

  const extra = new Map(base.files);
  extra.set("extra.txt", "no declarado");
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: extra,
        manifest: base.manifest,
        expectedDatabases: ["sakura_middleware", "espocrm"],
      }),
    /no está declarado en el manifest/
  );

  const missingDump = new Map(base.files);
  missingDump.delete("databases/espocrm.sql");
  const manifestSinDump = {
    ...base.manifest,
    files: base.manifest.files.filter((file) => file.path !== "databases/espocrm.sql"),
  };
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: missingDump,
        manifest: manifestSinDump,
        expectedDatabases: ["sakura_middleware", "espocrm"],
      }),
    /no contiene el dump de la base "espocrm"/
  );
});

test("validateRestoreArchive rechaza dumps de bases no soportadas y config desconocida", () => {
  const base = buildArchiveEntries();
  const otra = "SELECT 3;\n";
  const filesConOtra = new Map(base.files);
  filesConOtra.set("databases/otra.sql", otra);
  const manifestConOtra = {
    ...base.manifest,
    files: [
      ...base.manifest.files,
      { path: "databases/otra.sql", sizeBytes: otra.length, sha256: sha256(otra) },
    ],
  };
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: filesConOtra,
        manifest: manifestConOtra,
        expectedDatabases: ["sakura_middleware", "espocrm"],
      }),
    /dump de base no soportado/
  );

  const raro = "<?php\n";
  const filesConRaro = new Map(base.files);
  filesConRaro.set("config/otra-cosa.php", raro);
  const manifestConRaro = {
    ...base.manifest,
    files: [
      ...base.manifest.files,
      { path: "config/otra-cosa.php", sizeBytes: raro.length, sha256: sha256(raro) },
    ],
  };
  assert.throws(
    () =>
      validateRestoreArchive({
        entries: filesConRaro,
        manifest: manifestConRaro,
        expectedDatabases: ["sakura_middleware", "espocrm"],
        configEntries: ["config/server.env"],
      }),
    /archivo no reconocido/
  );
});

test("splitSqlStatements respeta comillas, escapes, backticks y comentarios", () => {
  const sql = [
    "-- comentario; con punto y coma",
    "SET NAMES utf8mb4;",
    "INSERT INTO `db`.`t` (`a`) VALUES ('hola; mundo', 'O\\'Brien');",
    "/* bloque ; */",
    "CREATE TABLE `db`.`t` (`a` varchar(10));",
    "",
  ].join("\n");

  const statements = splitSqlStatements(sql);
  assert.equal(statements.length, 3);
  assert.equal(statements[0], "SET NAMES utf8mb4");
  assert.match(statements[1], /'hola; mundo', 'O\\'Brien'/);
  assert.match(statements[2], /^CREATE TABLE/);

  assert.throws(
    () => splitSqlStatements("INSERT INTO t VALUES ('sin cerrar);"),
    /comillas sin cerrar/
  );
  assert.deepEqual(splitSqlStatements("-- solo comentario\n\n"), []);
});

test("assertRestorableSqlStatements acepta el dump propio y rechaza SQL peligroso", () => {
  const dump = [
    "SET NAMES utf8mb4;",
    "SET FOREIGN_KEY_CHECKS=0;",
    "USE `db`;",
    "DROP TABLE IF EXISTS `db`.`t`;",
    "CREATE TABLE `db`.`t` (`id` int);",
    "INSERT INTO `db`.`t` (`id`) VALUES (1);",
    "DROP VIEW IF EXISTS `db`.`v`;",
    "CREATE ALGORITHM=UNDEFINED SQL SECURITY DEFINER VIEW `db`.`v` AS select 1;",
    "SET FOREIGN_KEY_CHECKS=1;",
  ].join("\n");

  const statements = assertRestorableSqlStatements(dump, "dump de prueba");
  assert.equal(statements.length, 9);

  assert.throws(
    () => assertRestorableSqlStatements("DROP DATABASE espocrm;", "dump malo"),
    /sentencia no permitida/
  );
  assert.throws(
    () => assertRestorableSqlStatements("GRANT ALL PRIVILEGES ON *.* TO 'x'@'%';", "dump malo"),
    /sentencia no permitida/
  );
  assert.throws(
    () => assertRestorableSqlStatements("-- vacío\n", "dump vacío"),
    /está vacío/
  );
});
