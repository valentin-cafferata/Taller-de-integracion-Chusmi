import {
  toAliasReportDto,
  toErrorLogDto,
  toMessageAuditDto,
  toOrderReportDto,
  toSupplierMetricsDto,
  toSyncStatusReportDto,
} from "../mappers/apiMappers.js";
import {
  buildExportFilename,
  describeFilters,
  getReportColumns,
  getReportDefinition,
  normalizeReportFilters,
  ReportError,
  REPORT_CATEGORIES,
  REPORT_DEFINITIONS,
  REPORT_KEYS,
  rowsToCsv,
} from "../services/reportLogic.js";
import { renderXlsxWorkbook } from "../services/reportXlsx.js";
import { getReportData, loadLogoDataUri } from "../services/reportService.js";

const ROW_MAPPERS = {
  messages: toMessageAuditDto,
  "sync-status": toSyncStatusReportDto,
  aliases: toAliasReportDto,
  errors: toErrorLogDto,
  suppliers: toSupplierMetricsDto,
  orders: toOrderReportDto,
};

function respondReportError(res, error) {
  if (error instanceof ReportError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Reports]", error);
  return res.status(500).json({
    ok: false,
    error: error?.message || "Error interno al generar el reporte.",
  });
}

/**
 * Valida la clave del reporte y los filtros de la query.
 * Lanza `ReportError` (404/400) si algo no corresponde.
 */
function resolveReportRequest(req) {
  const reportKey = String(req.params?.report ?? "").trim();
  if (!REPORT_KEYS.has(reportKey)) {
    throw new ReportError(404, "Reporte no encontrado.");
  }
  const definition = getReportDefinition(reportKey);
  const filters = normalizeReportFilters(reportKey, req.query ?? {});
  return { reportKey, definition, filters };
}

/**
 * Arma la respuesta pública de un reporte: metadatos, columnas, resumen y
 * filas mapeadas al contrato camelCase.
 */
async function buildReportPayload(reportKey, definition, filters) {
  const data = await getReportData(reportKey, filters);
  const mapper = ROW_MAPPERS[reportKey];
  const rows = data.rows.map(mapper);

  return {
    key: reportKey,
    title: definition.title,
    description: definition.description,
    useCase: definition.useCase,
    generatedAt: data.generatedAt,
    filters,
    filterSummary: describeFilters(filters),
    columns: getReportColumns(reportKey),
    summary: data.summary,
    total: rows.length,
    rows,
  };
}

/**
 * GET /api/reports
 * Catálogo de reportes disponibles (clave, título, descripción y caso de uso).
 */
function listReports(req, res) {
  return res.json({
    ok: true,
    categories: REPORT_CATEGORIES.map((category) => ({ ...category })),
    items: REPORT_DEFINITIONS.map((definition) => ({ ...definition })),
  });
}

/**
 * GET /api/reports/:report
 * Devuelve un reporte filtrado (`?from=&to=&q=&status=...`).
 */
async function getReport(req, res) {
  try {
    const { reportKey, definition, filters } = resolveReportRequest(req);
    const payload = await buildReportPayload(reportKey, definition, filters);
    return res.json({ ok: true, report: payload });
  } catch (error) {
    return respondReportError(res, error);
  }
}

/**
 * GET /api/reports/:report/export?format=xlsx|csv
 * Exporta el reporte filtrado. `.xlsx` es un libro real de Excel con logo
 * institucional embebido, estilos y encabezado con filtros; `.csv` es texto
 * plano UTF-8 con BOM. Se acepta `xls` como alias de `xlsx` por compatibilidad.
 */
async function exportReport(req, res) {
  try {
    const { reportKey, definition, filters } = resolveReportRequest(req);
    const rawFormat = req.query?.format;
    const requestedFormat = String(
      Array.isArray(rawFormat) ? rawFormat[0] : (rawFormat ?? "xlsx")
    )
      .trim()
      .toLowerCase();
    const format = requestedFormat === "xls" ? "xlsx" : requestedFormat;

    if (format !== "xlsx" && format !== "csv") {
      return res.status(400).json({
        ok: false,
        error: "El parámetro 'format' debe ser 'xlsx' o 'csv'.",
      });
    }

    const payload = await buildReportPayload(reportKey, definition, filters);
    const filename = buildExportFilename(reportKey, format);

    if (format === "csv") {
      const csv = rowsToCsv(payload.columns, payload.rows);
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      return res.send(csv);
    }

    const logoDataUri = await loadLogoDataUri();
    const workbook = renderXlsxWorkbook({
      title: definition.title,
      subtitle: definition.description,
      columns: payload.columns,
      rows: payload.rows,
      logoDataUri,
      generatedAt: payload.generatedAt,
      filterSummary: payload.filterSummary,
      summary: payload.summary,
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    return res.send(workbook);
  } catch (error) {
    return respondReportError(res, error);
  }
}

export { listReports, getReport, exportReport };
