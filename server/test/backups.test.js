import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";

import {
  BackupError,
  backupIdFromFilename,
  buildBackupId,
  buildBackupManifest,
  buildInsertStatement,
  formatSqlLiteral,
  isValidBackupId,
  isValidDatabaseName,
  quoteSqlIdentifier,
  toBackupFilename,
} from "../src/services/backupLogic.js";
import { buildZip, crc32 } from "../src/services/zipBuilder.js";
import { toBackupDto } from "../src/mappers/apiMappers.js";

function readZipEntries(zip) {
  const eocdOffset = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocdOffset >= 0, "debe existir el registro de fin de ZIP");
  const total = zip.readUInt16LE(eocdOffset + 10);
  const centralOffset = zip.readUInt32LE(eocdOffset + 16);
  let cursor = centralOffset;
  const entries = new Map();

  for (let index = 0; index < total; index += 1) {
    assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
    const method = zip.readUInt16LE(cursor + 10);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const uncompressedSize = zip.readUInt32LE(cursor + 24);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const extraLength = zip.readUInt16LE(cursor + 30);
    const commentLength = zip.readUInt16LE(cursor + 32);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString("utf8");

    assert.equal(zip.readUInt32LE(localOffset), 0x04034b50);
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = zip.subarray(dataStart, dataStart + compressedSize);
    const content = method === 8 ? inflateRawSync(compressed) : compressed;

    assert.equal(content.length, uncompressedSize);
    entries.set(name, content);
    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

test("crc32 coincide con el valor de referencia", () => {
  assert.equal(crc32(Buffer.from("123456789")), 0xcbf43926);
});

test("buildZip arma un ZIP válido con entradas comprimidas y almacenadas", () => {
  const now = new Date("2026-12-30T15:04:05Z");
  const text = "-- dump\n".repeat(50);
  const binary = Buffer.from([0, 1, 2, 250, 255]);
  const zip = buildZip(
    [
      { name: "databases/sakura_middleware.sql", data: text },
      { name: "config/server.env", data: "PORT=3001\n", compress: false },
      { name: "manifest.json", data: Buffer.from('{"version":1}', "utf8") },
    ],
    { now }
  );

  assert.equal(zip.subarray(0, 4).toString("hex"), "504b0304");
  const entries = readZipEntries(zip);
  assert.deepEqual(
    [...entries.keys()],
    ["databases/sakura_middleware.sql", "config/server.env", "manifest.json"]
  );
  assert.equal(entries.get("databases/sakura_middleware.sql").toString("utf8"), text);
  assert.equal(entries.get("config/server.env").toString("utf8"), "PORT=3001\n");
  assert.equal(entries.get("manifest.json").toString("utf8"), '{"version":1}');

  const binaryZip = buildZip([{ name: "binario.dat", data: binary }], { now });
  assert.deepEqual([...readZipEntries(binaryZip).get("binario.dat")], [...binary]);
});

test("buildZip rechaza nombres inseguros y entradas duplicadas", () => {
  assert.throws(() => buildZip([{ name: "../fuera.txt", data: "x" }]));
  assert.throws(() => buildZip([{ name: "/absoluto.txt", data: "x" }]));
  assert.throws(() => buildZip([{ name: "a\\..\\b.txt", data: "x" }]), /inválido/);
  assert.throws(() =>
    buildZip([
      { name: "mismo.txt", data: "1" },
      { name: "mismo.txt", data: "2" },
    ])
  );
});

test("identificadores de backup válidos y round-trip con el nombre de archivo", () => {
  const id = buildBackupId(new Date("2026-12-30T15:04:05Z"));
  assert.equal(id, "backup-20261230-150405");
  assert.ok(isValidBackupId(id));
  assert.ok(isValidBackupId(`${id}-2`));
  assert.equal(toBackupFilename(id), `${id}.zip`);
  assert.equal(backupIdFromFilename(`${id}.zip`), id);
  assert.equal(backupIdFromFilename("otro.zip"), null);
  assert.equal(backupIdFromFilename(`${id}.txt`), null);

  assert.equal(isValidBackupId("../backup-20261230-150405"), false);
  assert.equal(isValidBackupId("backup-2026-12-30"), false);
  assert.equal(isValidBackupId(""), false);
  assert.equal(isValidBackupId(null), false);
  assert.throws(
    () => toBackupFilename("../malo"),
    (error) => error instanceof BackupError && error.httpStatus === 400
  );
});

test("valida nombres de base y cita identificadores SQL", () => {
  assert.equal(isValidDatabaseName("sakura_middleware"), true);
  assert.equal(isValidDatabaseName("espocrm"), true);
  assert.equal(isValidDatabaseName("espocrm;DROP"), false);
  assert.equal(isValidDatabaseName("con-guion"), false);
  assert.equal(quoteSqlIdentifier("ProductoCache"), "`ProductoCache`");
  assert.equal(quoteSqlIdentifier("raro`nombre"), "`raro``nombre`");
});

test("formatSqlLiteral escapa strings, nulos, números, buffers y fechas", () => {
  assert.equal(formatSqlLiteral(null), "NULL");
  assert.equal(formatSqlLiteral(undefined), "NULL");
  assert.equal(formatSqlLiteral(true), "1");
  assert.equal(formatSqlLiteral(false), "0");
  assert.equal(formatSqlLiteral(12.5), "12.5");
  assert.equal(formatSqlLiteral("hola"), "'hola'");
  assert.equal(formatSqlLiteral("O'Reilly"), "'O\\'Reilly'");
  assert.equal(formatSqlLiteral("a\\b"), "'a\\\\b'");
  assert.equal(formatSqlLiteral("linea1\nlinea2"), "'linea1\\nlinea2'");
  assert.equal(
    formatSqlLiteral(new Date("2026-12-30T15:04:05.000Z")),
    "'2026-12-30 15:04:05'"
  );
  assert.match(formatSqlLiteral(Buffer.from([1, 2, 255])), /^X'0102ff'$/i);
  // Las columnas JSON nunca deben serializarse como `clave` = valor.
  assert.equal(
    formatSqlLiteral({ received: 279000, change: 0 }),
    "'{\\\"received\\\":279000,\\\"change\\\":0}'"
  );
  assert.equal(formatSqlLiteral([1, 2]), "'[1,2]'");
});

test("buildInsertStatement arma INSERT multi-fila", () => {
  const statement = buildInsertStatement(
    "sakura_middleware",
    "ProductoCache",
    ["id", "nombre"],
    [
      [1, "Tinto 'Malbec'"],
      [2, null],
    ]
  );

  assert.equal(
    statement,
    "INSERT INTO `sakura_middleware`.`ProductoCache` (`id`, `nombre`) VALUES\n  (1, 'Tinto \\'Malbec\\''),\n  (2, NULL);"
  );
  assert.throws(() => buildInsertStatement("db", "tabla", [], [[1]]));
  assert.throws(() => buildInsertStatement("db", "tabla", ["id"], []));
});

test("buildBackupManifest resume bases, archivos y advertencias", () => {
  const manifest = buildBackupManifest({
    generatedAt: "2026-12-30T15:04:05.000Z",
    databases: [{ name: "sakura_middleware", tables: 10, rows: 120 }],
    files: [{ path: "databases/sakura_middleware.sql", sizeBytes: 2048, sha256: "abc" }],
    warnings: ["sin sesión de WhatsApp"],
  });

  assert.equal(manifest.version, 1);
  assert.equal(manifest.generatedAt, "2026-12-30T15:04:05.000Z");
  assert.deepEqual(manifest.databases, [
    { name: "sakura_middleware", tables: 10, rows: 120 },
  ]);
  assert.deepEqual(manifest.files, [
    { path: "databases/sakura_middleware.sql", sizeBytes: 2048, sha256: "abc" },
  ]);
  assert.deepEqual(manifest.warnings, ["sin sesión de WhatsApp"]);
});

test("toBackupDto traduce a camelCase con fecha ISO", () => {
  const dto = toBackupDto({
    id: "backup-20261230-150405",
    filename: "backup-20261230-150405.zip",
    sizeBytes: 12345,
    createdAt: "2026-12-30T15:04:05.000Z",
  });
  assert.deepEqual(dto, {
    id: "backup-20261230-150405",
    filename: "backup-20261230-150405.zip",
    sizeBytes: 12345,
    createdAt: "2026-12-30T15:04:05.000Z",
  });
  assert.equal(toBackupDto(null), null);
});
