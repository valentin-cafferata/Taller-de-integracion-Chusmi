import test from "node:test";
import assert from "node:assert/strict";

import { toSyncQueueItemDto } from "../src/mappers/apiMappers.js";
import {
  executeJob,
  getRetryDelayMs,
  isJobDue,
  parseQueuePayload,
  truncateQueueError,
  validateStockUpdatePayload,
} from "../src/services/syncQueueLogic.js";

test("backoff exponencial: primer intento inmediato y tope en el máximo", () => {
  assert.equal(getRetryDelayMs(0), 0);
  assert.equal(getRetryDelayMs(1), 10_000);
  assert.equal(getRetryDelayMs(2), 20_000);
  assert.equal(getRetryDelayMs(3), 40_000);
  assert.equal(getRetryDelayMs(6), 300_000);
  assert.equal(getRetryDelayMs(30), 300_000);
});

test("backoff respeta base y tope personalizados", () => {
  assert.equal(getRetryDelayMs(1, { baseDelayMs: 5_000, maxDelayMs: 12_000 }), 5_000);
  assert.equal(getRetryDelayMs(2, { baseDelayMs: 5_000, maxDelayMs: 12_000 }), 10_000);
  assert.equal(getRetryDelayMs(3, { baseDelayMs: 5_000, maxDelayMs: 12_000 }), 12_000);
});

test("isJobDue: intento nuevo siempre está listo; los reintentos esperan el backoff", () => {
  assert.equal(isJobDue({ attempts: 0, secondsSinceUpdate: 0 }), true);
  assert.equal(isJobDue({ attempts: 1, secondsSinceUpdate: 9 }), false);
  assert.equal(isJobDue({ attempts: 1, secondsSinceUpdate: 10 }), true);
  assert.equal(isJobDue({ attempts: 2, secondsSinceUpdate: 19 }), false);
  assert.equal(isJobDue({ attempts: 2, secondsSinceUpdate: 20 }), true);
});

test("parseQueuePayload acepta objeto o JSON string y devuelve null si es inválido", () => {
  assert.deepEqual(parseQueuePayload('{"a":1}'), { a: 1 });
  assert.deepEqual(parseQueuePayload({ a: 1 }), { a: 1 });
  assert.equal(parseQueuePayload("no-es-json"), null);
  assert.equal(parseQueuePayload(null), null);
});

test("validateStockUpdatePayload valida productId y stock entero >= 0", () => {
  assert.deepEqual(validateStockUpdatePayload({ productId: " p1 ", currentStock: 7 }), {
    productId: "p1",
    currentStock: 7,
  });
  assert.deepEqual(validateStockUpdatePayload({ productId: "p1", currentStock: "12" }), {
    productId: "p1",
    currentStock: 12,
  });

  assert.throws(() => validateStockUpdatePayload(null));
  assert.throws(() => validateStockUpdatePayload({ productId: "", currentStock: 7 }));
  assert.throws(() => validateStockUpdatePayload({ productId: "p1" }));
  assert.throws(() => validateStockUpdatePayload({ productId: "p1", currentStock: null }));
  assert.throws(() => validateStockUpdatePayload({ productId: "p1", currentStock: -1 }));
  assert.throws(() => validateStockUpdatePayload({ productId: "p1", currentStock: 1.5 }));
});

test("truncateQueueError recorta el mensaje a 500 caracteres", () => {
  const long = "x".repeat(700);
  const result = truncateQueueError(new Error(long));
  assert.equal(result.length, 500);
  assert.equal(truncateQueueError(new Error("fallo corto")), "fallo corto");
});

test("executeJob ACTUALIZAR_STOCK actualiza CProduct con el stock objetivo absoluto", async () => {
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
      entidad: "PEDIDO",
      operacion: "ACTUALIZAR_STOCK",
      payload: JSON.stringify({ productId: "p1", currentStock: 9 }),
    },
    { espo }
  );

  assert.deepEqual(calls, [["CProduct", "p1", { currentStock: 9 }]]);
  assert.deepEqual(result, { espoId: "p1" });
});

test("executeJob ACTUALIZAR_STOCK de VENTA_POS acepta el payload de Caja con stock absoluto", async () => {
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
      entidad: "VENTA_POS",
      operacion: "ACTUALIZAR_STOCK",
      payload: {
        productId: "p2",
        currentStock: 5,
        productName: "Catena Zapata Malbec",
        saleId: 7,
      },
    },
    { espo }
  );

  assert.deepEqual(calls, [["CProduct", "p2", { currentStock: 5 }]]);
  assert.deepEqual(result, { espoId: "p2" });
});

test("executeJob CREAR crea el registro en Espo y devuelve el crmId", async () => {
  const calls = [];
  const espo = {
    updateEspoRecord: async () => ({}),
    createEspoRecord: async (entityName, data) => {
      calls.push([entityName, data]);
      return { id: "crm-123" };
    },
    deleteEspoRecord: async () => ({}),
  };

  const result = await executeJob(
    {
      entidad: "VENTA_POS",
      operacion: "CREAR",
      payload: { espoEntity: "CProduct", data: { name: "Malbec" } },
    },
    { espo }
  );

  assert.deepEqual(calls, [["CProduct", { name: "Malbec" }]]);
  assert.deepEqual(result, { crmId: "crm-123", espoEntity: "CProduct" });
});

test("executeJob ANULAR borra en Espo el registro indicado", async () => {
  const calls = [];
  const espo = {
    updateEspoRecord: async () => ({}),
    createEspoRecord: async () => ({}),
    deleteEspoRecord: async (...args) => {
      calls.push(args);
      return {};
    },
  };

  await executeJob(
    {
      entidad: "PRODUCTO",
      operacion: "ANULAR",
      payload: { espoEntity: "CProduct", espoId: "abc" },
    },
    { espo }
  );

  assert.deepEqual(calls, [["CProduct", "abc"]]);
});

test("executeJob rechaza payloads incompletos y operaciones desconocidas", async () => {
  const espo = {
    updateEspoRecord: async () => ({}),
    createEspoRecord: async () => ({}),
    deleteEspoRecord: async () => ({}),
  };

  await assert.rejects(() =>
    executeJob({ operacion: "CREAR", payload: { data: {} } }, { espo })
  );
  await assert.rejects(() =>
    executeJob({ operacion: "CREAR", payload: { espoEntity: "CProduct" } }, { espo })
  );
  await assert.rejects(() =>
    executeJob({ operacion: "ANULAR", payload: { espoEntity: "CProduct" } }, { espo })
  );
  await assert.rejects(() =>
    executeJob({ operacion: "BORRAR_TODO", payload: {} }, { espo })
  );
  await assert.rejects(() => executeJob({ operacion: "ACTUALIZAR_STOCK", payload: {} }, {}));
});

test("toSyncQueueItemDto traduce la fila de la cola al contrato camelCase", () => {
  const dto = toSyncQueueItemDto({
    id_cola: 5,
    entidad: "PEDIDO",
    id_referencia: "12",
    operacion: "ACTUALIZAR_STOCK",
    payload: '{"productId":"p1","currentStock":3}',
    estado: "ERROR",
    intentos: 8,
    ultimo_error: "Timeout",
    created_at: new Date("2026-12-29T10:00:00.000Z"),
    updated_at: new Date("2026-12-29T10:05:00.000Z"),
  });

  assert.deepEqual(dto, {
    id: 5,
    entity: "PEDIDO",
    referenceId: "12",
    operation: "ACTUALIZAR_STOCK",
    payload: { productId: "p1", currentStock: 3 },
    status: "ERROR",
    attempts: 8,
    lastError: "Timeout",
    createdAt: "2026-12-29T10:00:00.000Z",
    updatedAt: "2026-12-29T10:05:00.000Z",
  });
});
