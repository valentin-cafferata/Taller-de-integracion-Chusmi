import test from "node:test";
import assert from "node:assert/strict";

import {
  extractQuantity,
  normalizeText,
  parseOrderMessage,
  splitMessageSegments,
} from "../src/services/orderParserService.js";

const PRODUCTS = [
  {
    id_producto: "p-trapiche",
    codigo_ean13: "7790895000010",
    nombre: "Trapiche Oak Cask Malbec 750 ml",
    precio_venta: "12500.00",
  },
  {
    id_producto: "p-santa",
    codigo_ean13: "7790895000072",
    nombre: "Santa Julia Malbec 750 ml",
    precio_venta: "8900.00",
  },
  {
    id_producto: "p-chandon",
    codigo_ean13: "7790895000096",
    nombre: "Chandon Extra Brut 750 ml",
    precio_venta: "24500.00",
  },
  {
    id_producto: "p-norton",
    codigo_ean13: "7790895000041",
    nombre: "Norton Reserva Malbec 750 ml",
    precio_venta: "15800.00",
  },
];

const ALIASES = [
  { id_producto: "p-trapiche", texto_alias: "trapiche", umbral_certeza: "0.80" },
  {
    id_producto: "p-trapiche",
    texto_alias: "trapiche oak cask",
    umbral_certeza: "0.80",
  },
  { id_producto: "p-trapiche", texto_alias: "oak cask", umbral_certeza: "0.80" },
  { id_producto: "p-santa", texto_alias: "santa julia", umbral_certeza: "0.80" },
  { id_producto: "p-chandon", texto_alias: "chandon", umbral_certeza: "0.80" },
  { id_producto: "p-norton", texto_alias: "norton", umbral_certeza: "0.80" },
];

function parseProvider(text, aliases = ALIASES) {
  return parseOrderMessage(text, {
    contactType: "PROVEEDOR",
    products: PRODUCTS,
    aliases,
  });
}

test("normaliza texto a minúsculas, sin acentos ni signos", () => {
  assert.equal(normalizeText("  ¡Doña PAULA! 750 ml "), "dona paula 750 ml");
  assert.equal(normalizeText(null), "");
});

test("separa ítems por saltos de línea, comas y 'y'", () => {
  assert.deepEqual(splitMessageSegments("Hola, 2 Trapiche y 3 Norton\nChandon"), [
    "Hola",
    "2 Trapiche",
    "3 Norton",
    "Chandon",
  ]);
});

test("extrae cantidades en dígitos, palabras, docenas y unidades", () => {
  assert.deepEqual(extractQuantity("2 botellas de trapiche"), {
    status: "ok",
    quantity: 2,
    unit: "botella",
  });
  assert.deepEqual(extractQuantity("tres botellas de norton"), {
    status: "ok",
    quantity: 3,
    unit: "botella",
  });
  assert.deepEqual(extractQuantity("docena de santa julia"), {
    status: "ok",
    quantity: 12,
    unit: "unidad",
  });
  assert.deepEqual(extractQuantity("media docena de chandon"), {
    status: "ok",
    quantity: 6,
    unit: "unidad",
  });
  assert.deepEqual(extractQuantity("2 docenas de trapiche"), {
    status: "ok",
    quantity: 24,
    unit: "unidad",
  });
  assert.equal(extractQuantity("trapiche 750 ml").status, "missing");
  assert.deepEqual(extractQuantity("2 cajas de trapiche"), {
    status: "ambiguous_unit",
    quantity: 2,
    unit: "caja",
  });
});

test("pedido de proveedor nítido -> PROCESADO / PENDIENTE_RECEPCION", () => {
  const parsed = parseProvider("Hola, necesito 2 botellas de Trapiche Oak Cask");

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.orderType, "COMPRA_PROVEEDOR");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[0].quantity, 2);
  assert.equal(parsed.items[0].unitPrice, 12500);
  assert.equal(parsed.total, 25000);
  assert.deepEqual(parsed.reviewReasons, []);
  assert.equal(parsed.detail, null);
});

test("soporta varios productos, números en palabras y docenas", () => {
  const parsed = parseProvider(
    "tres botellas de Norton\ndocena de Santa Julia"
  );

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].productId, "p-norton");
  assert.equal(parsed.items[0].quantity, 3);
  assert.equal(parsed.items[1].productId, "p-santa");
  assert.equal(parsed.items[1].quantity, 12);
  assert.equal(parsed.total, 3 * 15800 + 12 * 8900);
});

test("soporta 'media docena'", () => {
  const parsed = parseProvider("media docena de Chandon");

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.items[0].productId, "p-chandon");
  assert.equal(parsed.items[0].quantity, 6);
  assert.equal(parsed.total, 6 * 24500);
});

test("varios ítems separados por 'y'", () => {
  const parsed = parseProvider("2 Trapiche y 3 Norton");

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[1].productId, "p-norton");
  assert.equal(parsed.total, 2 * 12500 + 3 * 15800);
});

test("pedido de cliente -> REVISION_MANUAL (VENTA_MAYORISTA)", () => {
  const parsed = parseOrderMessage("6 botellas de Santa Julia", {
    contactType: "CLIENTE",
    products: PRODUCTS,
    aliases: ALIASES,
  });

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.orderType, "VENTA_MAYORISTA");
  assert.equal(parsed.items[0].productId, "p-santa");
  assert.equal(parsed.items[0].quantity, 6);
  assert.ok(
    parsed.reviewReasons.includes("venta mayorista pendiente de aprobación manual")
  );
});

test("alias que coincide con dos productos -> producto ambiguo", () => {
  const parsed = parseProvider("2 botellas de malbec", [
    ...ALIASES,
    { id_producto: "p-trapiche", texto_alias: "malbec", umbral_certeza: "0.80" },
    { id_producto: "p-santa", texto_alias: "malbec", umbral_certeza: "0.80" },
  ]);

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.items[0].productId, null);
  assert.ok(parsed.items[0].issues.includes("producto ambiguo"));
});

test("producto sin cantidad -> revisión manual con producto detectado", () => {
  const parsed = parseProvider("Trapiche Oak Cask");

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[0].quantity, null);
  assert.ok(parsed.items[0].issues.includes("cantidad faltante"));
});

test("cantidad en cajas -> revisión manual sin asumir equivalencia", () => {
  const parsed = parseProvider("2 cajas de Trapiche");

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[0].quantity, 2);
  assert.ok(
    parsed.items[0].issues.includes("unidad de cantidad ambigua (caja/cajon/pack)")
  );
});

test("cantidad sin producto identificado -> revisión manual", () => {
  const parsed = parseProvider("12 botellas de whisky");

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.items[0].productId, null);
  assert.equal(parsed.items[0].quantity, 12);
  assert.ok(parsed.items[0].issues.includes("producto no identificado"));
});

test("mensaje sin productos ni cantidades -> IGNORADO", () => {
  for (const text of ["Hola", "Super gay", "Gay?"]) {
    const parsed = parseProvider(text);
    assert.equal(parsed.status, "IGNORADO", `texto: ${text}`);
    assert.equal(parsed.items.length, 0);
    assert.equal(parsed.detail, "Sin productos ni cantidades detectadas.");
  }
});

test("detecta producto por EAN-13", () => {
  const parsed = parseProvider("2 x 7790895000010");

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[0].quantity, 2);
});

test("tolera errores de tipeo leves dentro del umbral", () => {
  const parsed = parseProvider("2 botellas de trapche");

  assert.equal(parsed.status, "PROCESADO");
  assert.equal(parsed.items[0].productId, "p-trapiche");
  assert.equal(parsed.items[0].confidence, 0.85);
});

test("coincidencia por debajo del umbral -> revisión manual", () => {
  const parsed = parseProvider("2 botellas de burbujs", [
    ...ALIASES,
    { id_producto: "p-chandon", texto_alias: "burbuja", umbral_certeza: "0.95" },
  ]);

  assert.equal(parsed.status, "REVISION_MANUAL");
  assert.equal(parsed.items[0].productId, null);
  assert.ok(
    parsed.items[0].issues.includes(
      "coincidencia de producto por debajo del umbral"
    )
  );
});
