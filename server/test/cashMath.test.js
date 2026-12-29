import test from "node:test";
import assert from "node:assert/strict";

import {
  calculateLine,
  calculateSaleStockDeltas,
  calculateShiftSummary,
  calculateTheoreticalCash,
  CashMathError,
  normalizeBonification,
  normalizePayment,
  PAYMENT_METHODS,
  roundMoney,
} from "../src/services/cashMath.js";

test("roundMoney redondea a 2 decimales", () => {
  assert.equal(roundMoney(10.005), 10.01);
  assert.equal(roundMoney(10.004), 10);
  assert.equal(roundMoney("125.5"), 125.5);
});

test("bonificación por monto fijo se descuenta del subtotal", () => {
  const line = calculateLine({
    quantity: 2,
    unitPrice: 12500,
    bonification: { type: "MONTO", value: 5000 },
  });
  assert.equal(line.gross, 25000);
  assert.equal(line.bonificationAmount, 5000);
  assert.equal(line.subtotal, 20000);
});

test("bonificación porcentual entera se calcula sobre el bruto", () => {
  const line = calculateLine({
    quantity: 3,
    unitPrice: 12500,
    bonification: { type: "PORCENTAJE", value: 30 },
  });
  assert.equal(line.gross, 37500);
  assert.equal(line.bonificationAmount, 11250);
  assert.equal(line.subtotal, 26250);
});

test("bonificación porcentual con decimales se rechaza", () => {
  assert.throws(
    () => normalizeBonification({ type: "PORCENTAJE", value: 28.5 }),
    (error) => error instanceof CashMathError && /entero/.test(error.message)
  );
});

test("bonificación porcentual mayor a 100 o negativa se rechaza", () => {
  assert.throws(() => normalizeBonification({ type: "PORCENTAJE", value: 101 }), CashMathError);
  assert.throws(() => normalizeBonification({ type: "PORCENTAJE", value: -1 }), CashMathError);
});

test("bonificación por monto mayor al bruto se rechaza", () => {
  assert.throws(
    () =>
      calculateLine({
        quantity: 1,
        unitPrice: 1000,
        bonification: { type: "MONTO", value: 1000.01 },
      }),
    (error) => error instanceof CashMathError && /no puede superar/.test(error.message)
  );
});

test("sin bonificación el subtotal es cantidad por precio", () => {
  const line = calculateLine({ quantity: 4, unitPrice: 8900 });
  assert.equal(line.gross, 35600);
  assert.equal(line.bonificationAmount, 0);
  assert.equal(line.subtotal, 35600);
});

test("bonificación porcentual redondea a centavos", () => {
  const line = calculateLine({
    quantity: 3,
    unitPrice: 333.33,
    bonification: { type: "PORCENTAJE", value: 10 },
  });
  assert.equal(line.gross, 999.99);
  assert.equal(line.bonificationAmount, 100);
  assert.equal(line.subtotal, 899.99);
});

test("pago en efectivo calcula el vuelto", () => {
  const payment = normalizePayment({
    paymentMethod: "EFECTIVO",
    paymentDetail: { received: 15000 },
    total: 12500,
  });
  assert.equal(payment.paymentMethod, "EFECTIVO");
  assert.deepEqual(payment.paymentDetail, { received: 15000, change: 2500 });
});

test("pago en efectivo sin monto recibido asume pago exacto", () => {
  const payment = normalizePayment({
    paymentMethod: "EFECTIVO",
    total: 12500,
  });
  assert.deepEqual(payment.paymentDetail, { received: 12500, change: 0 });
});

test("pago en efectivo con monto insuficiente se rechaza", () => {
  assert.throws(
    () =>
      normalizePayment({
        paymentMethod: "EFECTIVO",
        paymentDetail: { received: 10000 },
        total: 12500,
      }),
    (error) => error instanceof CashMathError && /insuficiente/.test(error.message)
  );
});

test("pago combinado válido devuelve las partes normalizadas", () => {
  const payment = normalizePayment({
    paymentMethod: "COMBINADO",
    paymentDetail: {
      parts: [
        { method: "EFECTIVO", amount: 10000 },
        { method: "TARJETA_DEBITO", amount: 15000.5 },
      ],
    },
    total: 25000.5,
  });
  assert.equal(payment.paymentMethod, "COMBINADO");
  assert.deepEqual(payment.paymentDetail.parts, [
    { method: "EFECTIVO", amount: 10000 },
    { method: "TARJETA_DEBITO", amount: 15000.5 },
  ]);
});

test("pago combinado con suma distinta al total se rechaza", () => {
  assert.throws(
    () =>
      normalizePayment({
        paymentMethod: "COMBINADO",
        paymentDetail: {
          parts: [
            { method: "EFECTIVO", amount: 10000 },
            { method: "TARJETA_DEBITO", amount: 10000 },
          ],
        },
        total: 25000,
      }),
    (error) => error instanceof CashMathError && /debe coincidir/.test(error.message)
  );
});

test("pago combinado requiere al menos dos partes y no admite COMBINADO anidado", () => {
  assert.throws(
    () =>
      normalizePayment({
        paymentMethod: "COMBINADO",
        paymentDetail: { parts: [{ method: "EFECTIVO", amount: 100 }] },
        total: 100,
      }),
    /al menos dos partes/
  );
  assert.throws(
    () =>
      normalizePayment({
        paymentMethod: "COMBINADO",
        paymentDetail: {
          parts: [
            { method: "COMBINADO", amount: 50 },
            { method: "EFECTIVO", amount: 50 },
          ],
        },
        total: 100,
      }),
    /COMBINADO dentro de COMBINADO/
  );
});

test("medio de pago inválido se rechaza", () => {
  assert.throws(
    () => normalizePayment({ paymentMethod: "CHEQUE", total: 100 }),
    (error) => error instanceof CashMathError && /medio de pago/i.test(error.message)
  );
});

test("resumen de turno ignora anuladas y separa las partes de pagos combinados", () => {
  const summary = calculateShiftSummary([
    {
      status: "COMPLETADA",
      paymentMethod: "EFECTIVO",
      total: 12500,
      paymentDetail: { received: 15000, change: 2500 },
    },
    {
      status: "COMPLETADA",
      paymentMethod: "COMBINADO",
      total: 30000,
      paymentDetail: {
        parts: [
          { method: "EFECTIVO", amount: 10000 },
          { method: "TARJETA_DEBITO", amount: 20000 },
        ],
      },
    },
    {
      status: "COMPLETADA",
      paymentMethod: "QR",
      total: 5000,
      paymentDetail: null,
    },
    {
      status: "ANULADA",
      paymentMethod: "EFECTIVO",
      total: 99999,
      paymentDetail: null,
    },
  ]);

  assert.equal(summary.salesCount, 3);
  assert.equal(summary.voidedCount, 1);
  assert.equal(summary.totalAmount, 47500);
  assert.equal(summary.cashTotal, 22500);
  assert.deepEqual(summary.byPaymentMethod, {
    EFECTIVO: 22500,
    TARJETA_DEBITO: 20000,
    TARJETA_CREDITO: 0,
    TRANSFERENCIA: 0,
    QR: 5000,
    COMBINADO: 0,
  });
  assert.equal(Object.keys(summary.byPaymentMethod).length, PAYMENT_METHODS.length);
});

test("monto teórico de cierre suma monto inicial y efectivo de ventas completadas", () => {
  const sales = [
    { status: "COMPLETADA", paymentMethod: "EFECTIVO", total: 12500 },
    {
      status: "COMPLETADA",
      paymentMethod: "COMBINADO",
      total: 20000,
      paymentDetail: {
        parts: [
          { method: "EFECTIVO", amount: 5000 },
          { method: "TARJETA_CREDITO", amount: 15000 },
        ],
      },
    },
    { status: "COMPLETADA", paymentMethod: "TRANSFERENCIA", total: 9000 },
    { status: "ANULADA", paymentMethod: "EFECTIVO", total: 7000 },
  ];
  assert.equal(calculateTheoreticalCash(8000, sales), 25500);
});

test("delta de stock al modificar venta: aumentar cantidad descuenta más", () => {
  const deltas = calculateSaleStockDeltas(
    [{ productId: "p1", quantity: 2 }],
    [{ productId: "p1", quantity: 3 }]
  );
  assert.equal(deltas.get("p1"), -1);
  assert.equal(deltas.size, 1);
});

test("delta de stock al modificar venta: reducir o quitar restituye", () => {
  const deltas = calculateSaleStockDeltas(
    [
      { productId: "p1", quantity: 3 },
      { productId: "p2", quantity: 1 },
    ],
    [{ productId: "p1", quantity: 1 }]
  );
  assert.equal(deltas.get("p1"), 2);
  assert.equal(deltas.get("p2"), 1);
  assert.equal(deltas.size, 2);
});

test("delta de stock al modificar venta: producto nuevo descuenta todo", () => {
  const deltas = calculateSaleStockDeltas(
    [{ productId: "p1", quantity: 1 }],
    [
      { productId: "p1", quantity: 1 },
      { productId: "p2", quantity: 4 },
    ]
  );
  assert.equal(deltas.has("p1"), false);
  assert.equal(deltas.get("p2"), -4);
});
