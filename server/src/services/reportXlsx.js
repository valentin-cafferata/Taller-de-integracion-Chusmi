/**
 * Generador mínimo de libros `.xlsx` (Office Open XML) para los reportes.
 *
 * No usa dependencias externas: arma las partes XML y el logo PNG/JPEG dentro
 * de un ZIP con `buildZip`. Es un libro de una sola hoja con estilos básicos,
 * encabezado fijo, filas cebra y el logo embebido como imagen nativa de Excel
 * (a diferencia del viejo HTML `.xls`, Excel no muestra imágenes data URI).
 */

import { buildZip } from "./zipBuilder.js";
import { formatExportValue } from "./reportLogic.js";

const EMU_PER_PIXEL = 9525;
const LOGO_WIDTH_PX = 210;
const LOGO_HEIGHT_PX = 55;

function escapeXml(value) {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnLetter(index) {
  let current = index;
  let result = "";
  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }
  return result;
}

function normalizeIsoDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** Extrae buffer y extensión de un data URI de imagen raster soportado. */
export function parseLogoDataUri(dataUri) {
  if (typeof dataUri !== "string") return null;
  const match = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUri.trim()
  );
  if (!match) return null;

  const normalized = match[1].toLowerCase();
  const extension = normalized === "jpg" || normalized === "jpeg" ? "jpeg" : "png";
  const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (buffer.length === 0) return null;
  return { buffer, extension };
}

function cellXml(ref, value, styleIndex) {
  const text = value === null || value === undefined ? "" : String(value);
  if (text === "") {
    return `<c r="${ref}" s="${styleIndex}"/>`;
  }
  return `<c r="${ref}" s="${styleIndex}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
    text
  )}</t></is></c>`;
}

function rowXml(rowNumber, cells, { height = null } = {}) {
  const heightAttr = height ? ` ht="${height}" customHeight="1"` : "";
  return `<row r="${rowNumber}"${heightAttr}>${cells.join("")}</row>`;
}

function buildColumnWidths(columns, rows) {
  return columns.map((column) => {
    let maxLength = String(column.label ?? "").length;
    for (const row of rows) {
      const value = formatExportValue(row?.[column.key], column.key);
      for (const line of String(value).split(/\r?\n/)) {
        if (line.length > maxLength) maxLength = line.length;
      }
    }
    return Math.min(50, Math.max(10, Math.round(maxLength * 1.05 + 2)));
  });
}

function buildSheetXml({
  columns,
  rows,
  headerRow,
  sheetRows,
  widths,
  hasLogo,
}) {
  const lastColumn = columnLetter(Math.max(columns.length, 1));
  const lastRow = headerRow + Math.max(rows.length, 1);
  const colsXml = widths
    .map(
      (width, index) =>
        `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
    )
    .join("");

  const drawingXml = hasLogo ? '<drawing r:id="rId1"/>' : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${lastColumn}${lastRow}"/>
<sheetViews>
<sheetView tabSelected="1" workbookViewId="0">
<pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/>
<selection pane="bottomLeft" activeCell="A${headerRow + 1}" sqref="A${headerRow + 1}"/>
</sheetView>
</sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${colsXml}</cols>
<sheetData>${sheetRows.join("")}</sheetData>
${drawingXml}
</worksheet>`;
}

function buildStylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="8">
<font><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
<font><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/></font>
<font><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><sz val="10"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
<font><i/><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/></font>
<font><b/><sz val="16"/><color rgb="FF7C3AED"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF6D28D9"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF5B21B6"/></left><right style="thin"><color rgb="FF5B21B6"/></right><top style="thin"><color rgb="FF5B21B6"/></top><bottom style="thin"><color rgb="FF5B21B6"/></bottom><diagonal/></border>
<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
<xf numFmtId="49" fontId="5" fillId="4" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="49" fontId="5" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/>
<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;
}

function buildDrawingXml(logo) {
  const cx = LOGO_WIDTH_PX * EMU_PER_PIXEL;
  const cy = LOGO_HEIGHT_PX * EMU_PER_PIXEL;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<xdr:oneCellAnchor>
<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>
<xdr:ext cx="${cx}" cy="${cy}"/>
<xdr:pic>
<xdr:nvPicPr><xdr:cNvPr id="2" name="Logo Sakura" descr="Vinoteca Sakura"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>
<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>
</xdr:pic>
<xdr:clientData/>
</xdr:oneCellAnchor>
</xdr:wsDr>`;
}

/**
 * Arma un libro `.xlsx` con el reporte: logo (si se pasa un data URI PNG/JPEG),
 * título, subtítulo, filtros, resumen, encabezados y filas.
 * Devuelve un `Buffer`.
 */
export function renderXlsxWorkbook({
  title = "",
  subtitle = "",
  columns = [],
  rows = [],
  logoDataUri = null,
  generatedAt = new Date(),
  filterSummary = "Sin filtros",
  summary = [],
  now = new Date(),
}) {
  const safeColumns =
    Array.isArray(columns) && columns.length > 0
      ? columns
      : [{ key: "value", label: "Valor" }];
  const safeRows = Array.isArray(rows) ? rows : [];
  const logo = parseLogoDataUri(logoDataUri);
  const generatedText = formatExportValue(generatedAt, "createdAt");
  const summaryText = Array.isArray(summary)
    ? summary
        .filter((entry) => entry && entry.value !== undefined && entry.value !== null)
        .map((entry) => `${entry.label}: ${formatExportValue(entry.value, null)}`)
        .join(" · ")
    : "";

  const widths = buildColumnWidths(safeColumns, safeRows);
  const lastColumn = columnLetter(safeColumns.length);
  const sheetRows = [];
  let rowNumber = 1;

  // Fila 1 reservada para el logo (alto suficiente para 55 px) o marca textual.
  if (logo) {
    sheetRows.push(`<row r="${rowNumber}" ht="44" customHeight="1"/>`);
  } else {
    sheetRows.push(
      rowXml(rowNumber, [cellXml("A1", "Vinoteca Sakura", 8)], { height: 24 })
    );
  }
  rowNumber += 1;

  if (title) {
    sheetRows.push(
      rowXml(rowNumber, [cellXml(`A${rowNumber}`, title, 1)], { height: 22 })
    );
    rowNumber += 1;
  }
  if (subtitle) {
    sheetRows.push(rowXml(rowNumber, [cellXml(`A${rowNumber}`, subtitle, 2)]));
    rowNumber += 1;
  }

  sheetRows.push(
    rowXml(rowNumber, [
      cellXml(`A${rowNumber}`, `Generado: ${generatedText} · Filtros: ${filterSummary}`, 3),
    ])
  );
  rowNumber += 1;

  if (summaryText) {
    sheetRows.push(rowXml(rowNumber, [cellXml(`A${rowNumber}`, summaryText, 3)]));
    rowNumber += 1;
  }

  // Separación antes de la tabla.
  sheetRows.push(`<row r="${rowNumber}" ht="8" customHeight="1"/>`);
  rowNumber += 1;

  const headerRow = rowNumber;
  const headerCells = safeColumns.map((column, index) =>
    cellXml(`${columnLetter(index + 1)}${rowNumber}`, column.label ?? "", 4)
  );
  sheetRows.push(rowXml(rowNumber, headerCells, { height: 22 }));
  rowNumber += 1;

  if (safeRows.length === 0) {
    sheetRows.push(
      rowXml(rowNumber, [
        cellXml(`A${rowNumber}`, "Sin datos para los filtros seleccionados.", 7),
      ])
    );
  } else {
    safeRows.forEach((row, rowIndex) => {
      const style = rowIndex % 2 === 0 ? 5 : 6;
      const cells = safeColumns.map((column, columnIndex) =>
        cellXml(
          `${columnLetter(columnIndex + 1)}${rowNumber}`,
          formatExportValue(row?.[column.key], column.key),
          style
        )
      );
      sheetRows.push(rowXml(rowNumber, cells));
      rowNumber += 1;
    });
  }

  const sheetXml = buildSheetXml({
    columns: safeColumns,
    rows: safeRows,
    headerRow,
    sheetRows,
    widths,
    hasLogo: Boolean(logo),
  });

  const isoDate = normalizeIsoDate(now);
  const contentTypes = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="png" ContentType="image/png"/>',
    '<Default Extension="jpeg" ContentType="image/jpeg"/>',
    '<Default Extension="jpg" ContentType="image/jpeg"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    logo
      ? '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>'
      : "",
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    "</Types>",
  ]
    .filter(Boolean)
    .join("");

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Reporte" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escapeXml(title || "Reporte")}</dc:title>
<dc:creator>Vinoteca Sakura</dc:creator>
<cp:lastModifiedBy>Vinoteca Sakura</cp:lastModifiedBy>
<dcterms:created xsi:type="dcterms:W3CDTF">${isoDate}</dcterms:created>
<dcterms:modified xsi:type="dcterms:W3CDTF">${isoDate}</dcterms:modified>
</cp:coreProperties>`;

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">
<Application>Vinoteca Sakura</Application>
</Properties>`;

  const entries = [
    { name: "[Content_Types].xml", data: contentTypes },
    { name: "_rels/.rels", data: rootRels },
    { name: "docProps/core.xml", data: coreXml },
    { name: "docProps/app.xml", data: appXml },
    { name: "xl/workbook.xml", data: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
    { name: "xl/styles.xml", data: buildStylesXml() },
    { name: "xl/worksheets/sheet1.xml", data: sheetXml },
  ];

  if (logo) {
    const mediaName = `logo.${logo.extension}`;
    entries.push(
      {
        name: "xl/worksheets/_rels/sheet1.xml.rels",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`,
      },
      { name: "xl/drawings/drawing1.xml", data: buildDrawingXml(logo) },
      {
        name: "xl/drawings/_rels/drawing1.xml.rels",
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${mediaName}"/>
</Relationships>`,
      },
      { name: `xl/media/${mediaName}`, data: logo.buffer }
    );
  }

  return buildZip(entries, { now: now instanceof Date ? now : new Date() });
}
