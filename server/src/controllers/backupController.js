import { toBackupDto } from "../mappers/apiMappers.js";
import { BackupError } from "../services/backupLogic.js";
import {
  createBackup,
  getBackupForDownload,
  listBackups,
} from "../services/backupService.js";
import {
  inspectBackupZip,
  restoreBackupFromZip,
} from "../services/restoreService.js";

function respondBackupError(res, error, fallbackMessage) {
  if (error instanceof BackupError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Backups]", error);
  return res.status(500).json({
    ok: false,
    error: error?.message || fallbackMessage,
  });
}

/**
 * GET /api/backups
 * Lista los backups disponibles con tamaño y fecha de generación.
 */
async function list(req, res) {
  try {
    const items = await listBackups();
    return res.json({
      ok: true,
      total: items.length,
      items: items.map(toBackupDto),
    });
  } catch (error) {
    return respondBackupError(res, error, "No se pudieron listar los backups.");
  }
}

/**
 * POST /api/backups
 * Genera un backup nuevo (CU-02: actualizar/generar backup).
 */
async function create(req, res) {
  try {
    const item = await createBackup();
    return res.status(201).json({ ok: true, item: toBackupDto(item) });
  } catch (error) {
    return respondBackupError(res, error, "No se pudo generar el backup.");
  }
}

/**
 * GET /api/backups/:id/download
 * Descarga el ZIP del backup indicado (CU-01: descargar backup).
 */
async function download(req, res) {
  try {
    const backup = await getBackupForDownload(req.params?.id);

    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${backup.filename}"`
    );
    res.setHeader("Content-Length", String(backup.sizeBytes));
    res.setHeader("Cache-Control", "no-store");

    return res.sendFile(backup.filePath, (error) => {
      if (error && !res.headersSent) {
        respondBackupError(res, error, "No se pudo descargar el backup.");
      }
    });
  } catch (error) {
    return respondBackupError(res, error, "No se pudo descargar el backup.");
  }
}

/**
 * POST /api/backups/inspect
 * Recibe un ZIP de backup y devuelve el resumen del manifiesto sin modificar nada.
 */
async function inspect(req, res) {
  try {
    const { preview } = await inspectBackupZip(req.body);
    return res.json({ ok: true, preview });
  } catch (error) {
    return respondBackupError(res, error, "No se pudo leer el backup.");
  }
}

/**
 * POST /api/backups/restore
 * Restaura el backup subido: genera antes un backup de seguridad y reemplaza
 * bases, configuración y sesión de WhatsApp incluidas en el ZIP.
 */
async function restore(req, res) {
  try {
    const result = await restoreBackupFromZip(req.body);
    return res.json({
      ok: true,
      result: {
        ...result,
        safetyBackup: toBackupDto(result.safetyBackup),
      },
    });
  } catch (error) {
    return respondBackupError(res, error, "No se pudo restaurar el backup.");
  }
}

export { list, create, download, inspect, restore };
