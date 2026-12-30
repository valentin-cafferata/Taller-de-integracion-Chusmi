/**
 * Constructor de ZIP mínimo (sin dependencias) para los backups.
 *
 * No toca el sistema de archivos: recibe la lista de entradas ya cargadas en
 * memoria y devuelve el Buffer del archivo `.zip`. Usa deflate cuando conviene
 * y almacena sin compresión si el resultado no reduce el tamaño.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** CRC-32 estándar usado por el formato ZIP. */
export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    (date.getHours() << 11) |
    (date.getMinutes() << 5) |
    Math.floor(date.getSeconds() / 2);
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { dosTime: dosTime & 0xffff, dosDate: dosDate & 0xffff };
}

function normalizeEntryName(name) {
  const text = String(name ?? "").replace(/\\/g, "/");
  if (!text || text.startsWith("/") || text.includes("\0")) {
    throw new Error(`Nombre de entrada inválido en el ZIP: ${JSON.stringify(name)}`);
  }
  const parts = text.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error(`Nombre de entrada inválido en el ZIP: ${JSON.stringify(name)}`);
  }
  return text;
}

/**
 * Arma un ZIP a partir de `entries = [{ name, data, compress? }]`.
 * `name` usa separador `/`; `data` puede ser string o Buffer.
 */
export function buildZip(entries, options = {}) {
  if (!Array.isArray(entries)) {
    throw new TypeError("buildZip espera un arreglo de entradas.");
  }
  if (entries.length > 0xffff) {
    throw new Error("El ZIP supera la cantidad máxima de entradas del formato clásico.");
  }

  const now = options.now instanceof Date ? options.now : new Date();
  const { dosTime, dosDate } = toDosDateTime(now);

  const localParts = [];
  const centralParts = [];
  const seenNames = new Set();
  let offset = 0;

  for (const entry of entries) {
    const name = normalizeEntryName(entry?.name);
    if (seenNames.has(name)) {
      throw new Error(`Entrada duplicada en el ZIP: ${name}`);
    }
    seenNames.add(name);

    const raw = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(String(entry.data ?? ""), "utf8");
    const checksum = crc32(raw);

    let method = 0;
    let stored = raw;
    if (entry.compress !== false && raw.length > 0) {
      const deflated = deflateRawSync(raw, { level: 9 });
      if (deflated.length < raw.length) {
        method = 8;
        stored = deflated;
      }
    }

    const flags = 0x0800; // nombres en UTF-8
    const nameBuffer = Buffer.from(name, "utf8");

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(stored.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuffer.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader);
    localParts.push(nameBuffer);
    localParts.push(stored);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(stored.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuffer.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader);
    centralParts.push(nameBuffer);

    offset += localHeader.length + nameBuffer.length + stored.length;
    if (offset > 0xffffffff) {
      throw new Error("El backup supera el límite de 4 GB del formato ZIP clásico.");
    }
  }

  const centralSize = centralParts.reduce((total, part) => total + part.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(entries.length, 8);
  endRecord.writeUInt16LE(entries.length, 10);
  endRecord.writeUInt32LE(centralSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_ENTRY_SIZE = 256 * 1024 * 1024;
const MAX_ZIP_TOTAL_SIZE = 512 * 1024 * 1024;

/**
 * Lee un ZIP clásico generado por `buildZip` (u otro compatible sin cifrado ni
 * ZIP64) y devuelve un `Map` con `nombre -> Buffer`, validando rutas, tamaños,
 * CRC-32 y descompresión. Pensado para restaurar backups subidos por el usuario.
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error("El archivo no es un ZIP válido.");
  }

  const minEocd = Math.max(0, buffer.length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let index = buffer.length - 22; index >= minEocd; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocdOffset = index;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("El archivo no es un ZIP válido.");
  }

  const diskNumber = buffer.readUInt16LE(eocdOffset + 4);
  const centralDisk = buffer.readUInt16LE(eocdOffset + 6);
  const diskEntries = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || centralDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error("No se soportan archivos ZIP multi-volumen.");
  }
  if (
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff
  ) {
    throw new Error("No se soportan archivos ZIP64.");
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error("El ZIP tiene demasiadas entradas.");
  }
  if (centralOffset + centralSize > buffer.length) {
    throw new Error("El ZIP está truncado o dañado.");
  }

  let cursor = centralOffset;
  let totalUncompressed = 0;
  const entries = new Map();

  for (let index = 0; index < totalEntries; index += 1) {
    if (
      cursor + 46 > buffer.length ||
      buffer.readUInt32LE(cursor) !== 0x02014b50
    ) {
      throw new Error("El directorio central del ZIP está dañado.");
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLength;
    if (nameEnd + extraLength + commentLength > buffer.length) {
      throw new Error("El directorio central del ZIP está truncado.");
    }

    const rawName = buffer.subarray(nameStart, nameEnd).toString("utf8");
    let name;
    try {
      name = normalizeEntryName(rawName);
    } catch {
      throw new Error(`Entrada inválida en el ZIP: ${rawName}`);
    }
    if (entries.has(name)) {
      throw new Error(`Entrada duplicada en el ZIP: ${name}`);
    }
    if (flags & 0x0001) {
      throw new Error("No se soportan archivos ZIP con contraseña.");
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`Método de compresión no soportado en ${name}.`);
    }
    if (uncompressedSize > MAX_ZIP_ENTRY_SIZE) {
      throw new Error(`La entrada ${name} supera el tamaño máximo permitido.`);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ZIP_TOTAL_SIZE) {
      throw new Error("El contenido descomprimido del ZIP es demasiado grande.");
    }

    if (
      localOffset + 30 > buffer.length ||
      buffer.readUInt32LE(localOffset) !== 0x04034b50
    ) {
      throw new Error(`Encabezado local inválido en ${name}.`);
    }
    const localMethod = buffer.readUInt16LE(localOffset + 8);
    if (localMethod !== method) {
      throw new Error(`Encabezado local inconsistente en ${name}.`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`Los datos de ${name} están truncados.`);
    }

    const compressed = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else {
      try {
        data = inflateRawSync(compressed, {
          maxOutputLength: Math.max(uncompressedSize, 1),
        });
      } catch {
        throw new Error(`No se pudo descomprimir ${name}.`);
      }
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`El tamaño descomprimido de ${name} no coincide.`);
    }
    if (crc32(data) !== expectedCrc) {
      throw new Error(`El CRC de ${name} no coincide: el archivo está dañado.`);
    }

    entries.set(name, data);
    cursor = nameEnd + extraLength + commentLength;
  }

  return entries;
}
