import test from "node:test";
import assert from "node:assert/strict";

import {
  aggregateQuantities,
  computeStockAdjustmentDeltas,
} from "../src/services/orderStockMath.js";

test("CONFIRMADO: aumentar cantidad descuenta más stock", () => {
  const deltas = computeStockAdjustmentDeltas(
    "CONFIRMADO",
    new Map([["p1", 2]]),
    new Map([["p1", 3]])
  );
  assert.deepEqual([...deltas], [["p1", -1]]);
});

test("CONFIRMADO: reducir cantidad devuelve stock", () => {
  const deltas = computeStockAdjustmentDeltas(
    "CONFIRMADO",
    new Map([["p1", 4]]),
    new Map([["p1", 1]])
  );
  assert.deepEqual([...deltas], [["p1", 3]]);
});

test("CONFIRMADO: quitar un producto devuelve todo su stock y agregar otro lo descuenta", () => {
  const deltas = computeStockAdjustmentDeltas(
    "CONFIRMADO",
    new Map([["p1", 2]]),
    new Map([["p2", 5]])
  );
  assert.deepEqual([...deltas].sort(), [
    ["p1", 2],
    ["p2", -5],
  ]);
});

test("RECIBIDO: aumentar cantidad suma stock", () => {
  const deltas = computeStockAdjustmentDeltas(
    "RECIBIDO",
    new Map([["p1", 3]]),
    new Map([["p1", 5]])
  );
  assert.deepEqual([...deltas], [["p1", 2]]);
});

test("RECIBIDO: reducir cantidad descuenta stock", () => {
  const deltas = computeStockAdjustmentDeltas(
    "RECIBIDO",
    new Map([["p1", 3]]),
    new Map([["p1", 2]])
  );
  assert.deepEqual([...deltas], [["p1", -1]]);
});

test("sin cambios de cantidad no hay deltas", () => {
  const deltas = computeStockAdjustmentDeltas(
    "CONFIRMADO",
    new Map([["p1", 2]]),
    new Map([["p1", 2]])
  );
  assert.equal(deltas.size, 0);
});

test("estados sin stock involucrado no generan deltas", () => {
  for (const estado of ["REVISION_MANUAL", "PENDIENTE_RECEPCION", "CANCELADO"]) {
    const deltas = computeStockAdjustmentDeltas(
      estado,
      new Map([["p1", 2]]),
      new Map([["p1", 5]])
    );
    assert.equal(deltas.size, 0, `estado ${estado}`);
  }
});

test("aggregateQuantities suma ítems repetidos e ignora cantidades no positivas", () => {
  const quantities = aggregateQuantities([
    { productId: "p1", quantity: 2 },
    { productId: "p2", quantity: 1 },
    { productId: "p1", quantity: 3 },
    { productId: "p3", quantity: 0 },
  ]);
  assert.deepEqual([...quantities], [
    ["p1", 5],
    ["p2", 1],
  ]);
});
