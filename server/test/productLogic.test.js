import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeNewProduct,
  normalizeProductChanges,
  ProductError,
} from "../src/services/productLogic.js";
import {
  executeJob,
  validateProductUpdatePayload,
} from "../src/services/syncQueueLogic.js";

test("normalizeProductChanges normaliza nombre, EAN, precio y stocks", () => {
  assert.deepEqual(
    normalizeProductChanges({
      name: "  Trapiche Oak Cask Malbec 750 ml  ",
      ean13Code: " 7790 8950 0001 0 ",
      salePrice: "12500.555",
      currentStock: "24",
      minStock: 6,
    }),
    {
      name: "Trapiche Oak Cask Malbec 750 ml",
      ean13Code: "7790895000010",
      salePrice: 12500.56,
      currentStock: 24,
      minStock: 6,
    }
  );
});

test("normalizeProductChanges acepta actualización parcial y rechaza datos inválidos", () => {
  assert.deepEqual(normalizeProductChanges({ salePrice: 0 }), { salePrice: 0 });
  assert.deepEqual(normalizeProductChanges({ currentStock: 0 }), { currentStock: 0 });

  const invalidPayloads = [
    {},
    { name: "   " },
    { name: "x".repeat(256) },
    { ean13Code: "123" },
    { ean13Code: "7790895000011" },
    { salePrice: -1 },
    { salePrice: "abc" },
    { salePrice: null },
    { currentStock: 1.5 },
    { currentStock: -2 },
    { currentStock: "" },
    { minStock: "3.2" },
  ];

  for (const payload of invalidPayloads) {
    assert.throws(
      () => normalizeProductChanges(payload),
      (error) => error instanceof ProductError && error.httpStatus === 400
    );
  }
});

test("normalizeNewProduct exige todos los campos y acepta ceros válidos", () => {
  assert.deepEqual(
    normalizeNewProduct({
      name: "  Malbec joven  ",
      ean13Code: "7791234567898",
      salePrice: "9500.5",
      currentStock: 0,
      minStock: 0,
    }),
    {
      name: "Malbec joven",
      ean13Code: "7791234567898",
      salePrice: 9500.5,
      currentStock: 0,
      minStock: 0,
    }
  );

  assert.throws(
    () =>
      normalizeNewProduct({
        name: "Malbec joven",
        ean13Code: "7791234567898",
        salePrice: 9500,
        currentStock: 5,
      }),
    (error) =>
      error instanceof ProductError &&
      error.httpStatus === 400 &&
      /minStock/.test(error.message)
  );

  assert.throws(() => normalizeNewProduct({}), ProductError);
});

test("validateProductUpdatePayload valida productId y campos editables", () => {
  assert.deepEqual(
    validateProductUpdatePayload({
      productId: " p1 ",
      name: "Malbec",
      salePrice: 100.5,
      currentStock: 3,
      minStock: 1,
    }),
    {
      productId: "p1",
      fields: {
        name: "Malbec",
        salePrice: 100.5,
        currentStock: 3,
        minStock: 1,
      },
    }
  );

  assert.throws(() => validateProductUpdatePayload(null));
  assert.throws(() => validateProductUpdatePayload({ name: "Malbec" }));
  assert.throws(() =>
    validateProductUpdatePayload({ productId: "p1", currentStock: -1 })
  );
});

test("executeJob ACTUALIZAR_PRODUCTO actualiza CProduct con el estado objetivo", async () => {
  const calls = [];
  const espo = {
    updateEspoRecord: async (...args) => {
      calls.push(args);
      return { id: args[1] };
    },
    createEspoRecord: async () => {
      throw new Error("no debería crear");
    },
    deleteEspoRecord: async () => {
      throw new Error("no debería borrar");
    },
  };

  const result = await executeJob(
    {
      entidad: "PRODUCTO",
      operacion: "ACTUALIZAR_PRODUCTO",
      payload: {
        productId: "p1",
        name: "Malbec",
        ean13Code: "7790895000010",
        salePrice: 12500,
        currentStock: 7,
        minStock: 3,
      },
    },
    { espo }
  );

  assert.deepEqual(calls, [
    [
      "CProduct",
      "p1",
      {
        name: "Malbec",
        ean13Code: "7790895000010",
        salePrice: 12500,
        currentStock: 7,
        minStock: 3,
      },
    ],
  ]);
  assert.deepEqual(result, { espoId: "p1" });
});
