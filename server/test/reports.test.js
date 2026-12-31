import test from "node:test";
import assert from "node:assert/strict";

import {
  buildExportFilename,
  computeSupplierMetrics,
  describeFilters,
  formatExportValue,
  getReportColumns,
  normalizeReportFilters,
  ReportError,
  REPORT_CATEGORIES,
  REPORT_DEFINITIONS,
  rowsToCsv,
  summarizeSupplierMetrics,
} from "../src/services/reportLogic.js";
import { parseLogoDataUri, renderXlsxWorkbook } from "../src/services/reportXlsx.js";
import { readZip } from "../src/services/zipBuilder.js";
import {
  toAliasReportDto,
  toErrorLogDto,
  toMessageAuditDto,
  toOrderReportDto,
  toSupplierMetricsDto,
  toSyncStatusReportDto,
} from "../src/mappers/apiMappers.js";

test("catálogo define los seis reportes de la especificación", () => {
  assert.deepEqual(
    REPORT_DEFINITIONS.map((definition) => definition.key),
    ["messages", "sync-status", "aliases", "errors", "suppliers", "orders"]
  );
  for (const definition of REPORT_DEFINITIONS) {
    assert.ok(definition.title);
    assert.ok(definition.description);
    assert.equal(definition.category, "ESCUCHADOR");
    assert.match(definition.useCase, /^CU-0[2-7]$/);
    assert.ok(getReportColumns(definition.key).length > 0);
  }
  assert.deepEqual(
    REPORT_CATEGORIES.map((category) => category.key),
    ["ESCUCHADOR", "VENTAS"]
  );
  assert.equal(
    REPORT_DEFINITIONS.some((definition) => definition.category === "VENTAS"),
    false
  );
});

test("normaliza filtros de mensajes y recorta la búsqueda", () => {
  const filters = normalizeReportFilters("messages", {
    from: "2026-12-01",
    to: "2026-12-31",
    status: "error",
    q: "  trapiche  ",
  });

  assert.deepEqual(filters, {
    from: "2026-12-01",
    to: "2026-12-31",
    q: "trapiche",
    status: "ERROR",
  });
});

test("rechaza fechas, estados y reportes inválidos con ReportError", () => {
  assert.throws(
    () => normalizeReportFilters("messages", { from: "2026-13-01" }),
    (error) => error instanceof ReportError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeReportFilters("messages", { from: "2026-12-31", to: "2026-12-01" }),
    (error) => error instanceof ReportError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeReportFilters("messages", { status: "CUALQUIERA" }),
    (error) => error instanceof ReportError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeReportFilters("sync-status", { entity: "OTRA" }),
    (error) => error instanceof ReportError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeReportFilters("orders", { orderType: "OTRO" }),
    (error) => error instanceof ReportError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeReportFilters("desconocido", {}),
    (error) => error instanceof ReportError && error.httpStatus === 404
  );
});

test("describeFilters resume los filtros aplicados", () => {
  assert.equal(describeFilters({}), "Sin filtros");
  assert.equal(
    describeFilters({ from: "2026-12-01", status: "ERROR", q: "vino" }),
    'Desde 2026-12-01 · Estado ERROR · Búsqueda "vino"'
  );
});

test("formatExportValue formatea fechas, booleanos y nulos", () => {
  assert.equal(formatExportValue("2026-12-21T12:05:00.000Z", "createdAt"), "21/12/2026 12:05");
  assert.equal(formatExportValue(true, "syncedToCrm"), "Sí");
  assert.equal(formatExportValue(false, "productActive"), "No");
  assert.equal(formatExportValue(null, "notes"), "");
  assert.equal(formatExportValue(12500.5, "total"), "12500.5");
});

test("rowsToCsv arma UTF-8 con BOM, encabezados y escape correcto", () => {
  const columns = [
    { key: "id", label: "ID" },
    { key: "rawText", label: "Texto original" },
    { key: "syncedToCrm", label: "Sincronizado CRM" },
    { key: "createdAt", label: "Fecha" },
  ];
  const rows = [
    {
      id: 1,
      rawText: '2 "Trapiche", 750 ml',
      syncedToCrm: true,
      createdAt: "2026-12-21T12:00:00.000Z",
    },
    { id: 2, rawText: "linea1\nlinea2", syncedToCrm: false, createdAt: null },
  ];

  const csv = rowsToCsv(columns, rows);
  assert.ok(csv.startsWith("\uFEFF"));
  const lines = csv.slice(1).split("\r\n");
  assert.equal(lines[0], "ID,Texto original,Sincronizado CRM,Fecha");
  assert.equal(lines[1], '1,"2 ""Trapiche"", 750 ml",Sí,21/12/2026 12:00');
  assert.equal(lines[2], '2,"linea1\nlinea2",No,');
});

const TINY_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

test("renderXlsxWorkbook incluye logo embebido, título y escapa contenido", () => {
  const buffer = renderXlsxWorkbook({
    title: "Auditoría <script>",
    subtitle: "Mensajes",
    columns: [
      { key: "id", label: "ID" },
      { key: "rawText", label: "Texto" },
    ],
    rows: [{ id: 1, rawText: "<b>hola</b>" }],
    logoDataUri: `data:image/png;base64,${TINY_PNG_BASE64}`,
    generatedAt: "2026-12-29T15:30:00.000Z",
    filterSummary: "Desde 2026-12-01",
    summary: [{ key: "total", label: "Total", value: 1 }],
    now: new Date("2026-12-29T15:30:00.000Z"),
  });

  assert.ok(Buffer.isBuffer(buffer));
  const entries = readZip(buffer);
  assert.ok(entries.has("[Content_Types].xml"));
  assert.ok(entries.has("xl/workbook.xml"));
  assert.ok(entries.has("xl/styles.xml"));
  assert.ok(entries.has("xl/drawings/drawing1.xml"));
  assert.ok(entries.has("xl/drawings/_rels/drawing1.xml.rels"));
  assert.ok(entries.has("xl/worksheets/_rels/sheet1.xml.rels"));
  assert.ok(entries.has("xl/media/logo.png"));
  assert.deepEqual(entries.get("xl/media/logo.png"), Buffer.from(TINY_PNG_BASE64, "base64"));

  const sheet = entries.get("xl/worksheets/sheet1.xml").toString("utf8");
  assert.ok(sheet.includes("<drawing r:id=\"rId1\"/>"));
  assert.ok(sheet.includes("Auditoría &lt;script&gt;"));
  assert.ok(sheet.includes("&lt;b&gt;hola&lt;/b&gt;"));
  assert.ok(sheet.includes("Generado: 29/12/2026 15:30"));
  assert.ok(sheet.includes("Filtros: Desde 2026-12-01"));
  assert.ok(sheet.includes("Total: 1"));
  assert.ok(sheet.includes("Texto"));
  assert.ok(!sheet.includes("<script>"));

  const drawingRels = entries.get("xl/drawings/_rels/drawing1.xml.rels").toString("utf8");
  assert.ok(drawingRels.includes("../media/logo.png"));
  assert.ok(
    entries.get("[Content_Types].xml").toString("utf8").includes("/xl/drawings/drawing1.xml")
  );
});

test("renderXlsxWorkbook sin datos omite el logo y muestra respaldo textual", () => {
  const buffer = renderXlsxWorkbook({
    title: "Historial",
    columns: [{ key: "id", label: "Nº pedido" }],
    rows: [],
    logoDataUri: null,
    now: new Date("2026-12-29T15:30:00.000Z"),
  });

  const entries = readZip(buffer);
  assert.ok(!entries.has("xl/drawings/drawing1.xml"));
  assert.ok(!entries.has("xl/worksheets/_rels/sheet1.xml.rels"));
  const sheet = entries.get("xl/worksheets/sheet1.xml").toString("utf8");
  assert.ok(sheet.includes("Vinoteca Sakura"));
  assert.ok(sheet.includes("Sin datos para los filtros seleccionados."));
  assert.ok(!entries.get("[Content_Types].xml").toString("utf8").includes("/xl/drawings/"));
});

test("parseLogoDataUri acepta PNG/JPEG y descarta otros formatos", () => {
  const png = parseLogoDataUri(`data:image/png;base64,${TINY_PNG_BASE64}`);
  assert.equal(png.extension, "png");
  assert.equal(png.buffer.length > 0, true);
  assert.equal(parseLogoDataUri("data:image/jpeg;base64,AAAA").extension, "jpeg");
  assert.equal(parseLogoDataUri("data:image/svg+xml;base64,AAAA"), null);
  assert.equal(parseLogoDataUri("data:image/png;base64,"), null);
  assert.equal(parseLogoDataUri(null), null);
});

test("buildExportFilename arma un nombre seguro y fechado para Excel y CSV", () => {
  const now = new Date("2026-12-29T15:30:00.000Z");
  assert.equal(
    buildExportFilename("messages", "xlsx", now),
    "reporte-messages-20261229-1530.xlsx"
  );
  assert.equal(
    buildExportFilename("messages", "xls", now),
    "reporte-messages-20261229-1530.xlsx"
  );
  assert.equal(
    buildExportFilename("sync-status", "csv", now),
    "reporte-sync-status-20261229-1530.csv"
  );
  assert.equal(
    buildExportFilename("a/b c", "otro", now),
    "reporte-a-b-c-20261229-1530.xlsx"
  );
});

test("computeSupplierMetrics calcula tasa de fallo y demora promedio", () => {
  const metrics = computeSupplierMetrics({
    total_pedidos: "4",
    recibidos: "3",
    pendientes: "0",
    cancelados: "1",
    demora_promedio_minutos: "1440",
  });

  assert.deepEqual(metrics, {
    orderCount: 4,
    receivedCount: 3,
    pendingCount: 0,
    cancelledCount: 1,
    failureRate: 25,
    averageDeliveryHours: 24,
  });

  const empty = computeSupplierMetrics({
    total_pedidos: 0,
    cancelados: 0,
    demora_promedio_minutos: null,
  });
  assert.equal(empty.failureRate, 0);
  assert.equal(empty.averageDeliveryHours, null);
});

test("summarizeSupplierMetrics pondera la demora por pedidos recibidos", () => {
  const rows = [
    {
      total_pedidos: 2,
      recibidos: 2,
      cancelados: 0,
      demora_promedio_minutos: 120,
      monto_total: "1000.50",
    },
    {
      total_pedidos: 2,
      recibidos: 1,
      cancelados: 1,
      demora_promedio_minutos: 600,
      monto_total: "500.00",
    },
  ];

  const summary = summarizeSupplierMetrics(rows);
  assert.equal(summary.totalSuppliers, 2);
  assert.equal(summary.totalOrders, 4);
  assert.equal(summary.totalAmount, 1500.5);
  assert.equal(summary.overallFailureRate, 25);
  // (120*2 + 600*1) / 3 = 280 min = 4.666... hs -> 4.7
  assert.equal(summary.averageDeliveryHours, 4.7);
});

test("mapea filas de los reportes al contrato camelCase", () => {
  assert.deepEqual(
    toMessageAuditDto({
      id_log: 9,
      id_contacto: "c-1",
      contacto_nombre: "Valen",
      telefono_remitente: "5493434298668",
      texto_raw: "2 Trapiche",
      estado: "PROCESADO",
      detalle_error: null,
      id_pedido: 7,
      fecha_hora: new Date("2026-12-21T12:00:30.000Z"),
    }),
    {
      id: 9,
      createdAt: "2026-12-21T12:00:30.000Z",
      contactId: "c-1",
      senderName: "Valen",
      senderPhone: "5493434298668",
      status: "PROCESADO",
      orderId: 7,
      rawText: "2 Trapiche",
      errorDetail: null,
    }
  );

  assert.deepEqual(
    toSyncStatusReportDto({
      id_cola: "4",
      entidad: "PEDIDO",
      id_referencia: "7",
      operacion: "ACTUALIZAR_STOCK",
      estado: "ERROR",
      intentos: 8,
      ultimo_error: "404",
      origen_nombre: "Pedido #7 · Valen",
      created_at: new Date("2026-12-21T12:00:00.000Z"),
      updated_at: new Date("2026-12-21T12:10:00.000Z"),
    }),
    {
      id: 4,
      entity: "PEDIDO",
      referenceId: "7",
      operation: "ACTUALIZAR_STOCK",
      status: "ERROR",
      attempts: 8,
      lastError: "404",
      originName: "Pedido #7 · Valen",
      createdAt: "2026-12-21T12:00:00.000Z",
      updatedAt: "2026-12-21T12:10:00.000Z",
    }
  );

  assert.deepEqual(
    toAliasReportDto({
      id_alias: 3,
      id_producto: "p-1",
      producto_nombre: "Trapiche",
      codigo_ean13: "7791234567890",
      texto_alias: "trapi",
      umbral_certeza: "0.80",
      producto_activo: 1,
      created_at: new Date("2026-12-21T12:00:00.000Z"),
    }),
    {
      id: 3,
      alias: "trapi",
      productId: "p-1",
      productName: "Trapiche",
      ean13Code: "7791234567890",
      certaintyThreshold: 0.8,
      productActive: true,
      createdAt: "2026-12-21T12:00:00.000Z",
    }
  );

  assert.deepEqual(
    toErrorLogDto({
      fecha_hora: new Date("2026-12-21T12:00:00.000Z"),
      origen: "CRM",
      categoria: "ERROR_CRM_ACTUALIZAR_STOCK",
      id_referencia: "Cola #4",
      contacto_nombre: "Valen",
      detalle: "404",
      intentos: 8,
    }),
    {
      createdAt: "2026-12-21T12:00:00.000Z",
      source: "CRM",
      category: "ERROR_CRM_ACTUALIZAR_STOCK",
      referenceId: "Cola #4",
      contactName: "Valen",
      detail: "404",
      attempts: 8,
    }
  );

  assert.deepEqual(
    toSupplierMetricsDto({
      id_contacto: "s-1",
      proveedor_nombre: "Bodega Sur",
      telefono_wa: "5493434298668",
      total_pedidos: 2,
      monto_total: "15000.00",
      recibidos: 1,
      pendientes: 0,
      cancelados: 1,
      demora_promedio_minutos: 180,
      ultimo_pedido: new Date("2026-12-21T12:00:00.000Z"),
    }),
    {
      supplierId: "s-1",
      supplierName: "Bodega Sur",
      phoneWA: "5493434298668",
      orderCount: 2,
      totalAmount: 15000,
      receivedCount: 1,
      pendingCount: 0,
      cancelledCount: 1,
      failureRate: 50,
      averageDeliveryHours: 3,
      lastOrderAt: "2026-12-21T12:00:00.000Z",
    }
  );

  assert.deepEqual(
    toOrderReportDto({
      id_pedido: 7,
      contacto_nombre: "Valen",
      contacto_telefono_wa: "5493434298668",
      tipo_orden: "COMPRA_PROVEEDOR",
      estado: "RECIBIDO",
      monto_total: "25000.50",
      observaciones: null,
      sincronizado_crm: 1,
      id_crm: "crm-1",
      fecha_creacion: new Date("2026-12-21T12:00:00.000Z"),
      fecha_recepcion: new Date("2026-12-22T15:00:00.000Z"),
      items_count: 2,
      items_resumen: "2x Trapiche | 1x Malbec",
    }),
    {
      id: 7,
      createdAt: "2026-12-21T12:00:00.000Z",
      receivedAt: "2026-12-22T15:00:00.000Z",
      orderType: "COMPRA_PROVEEDOR",
      status: "RECIBIDO",
      contactName: "Valen",
      contactPhone: "5493434298668",
      itemsSummary: "2x Trapiche | 1x Malbec",
      itemsCount: 2,
      total: 25000.5,
      syncedToCrm: true,
      crmId: "crm-1",
      notes: null,
    }
  );
});
