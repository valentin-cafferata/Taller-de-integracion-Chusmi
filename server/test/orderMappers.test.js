import test from "node:test";
import assert from "node:assert/strict";

import {
  toOrderDetailDto,
  toOrderItemDto,
  toOrderMessageDto,
  toOrderSummaryDto,
} from "../src/mappers/apiMappers.js";

const SUMMARY_ROW = {
  id_pedido: 7,
  id_contacto: "c-1",
  contacto_nombre: "Valen",
  contacto_telefono_wa: "5493434298668",
  tipo_orden: "COMPRA_PROVEEDOR",
  estado: "REVISION_MANUAL",
  monto_total: "25000.50",
  observaciones: "producto ambiguo",
  sincronizado_crm: 0,
  id_crm: null,
  fecha_creacion: new Date("2026-12-21T12:00:00.000Z"),
  fecha_actualizacion: new Date("2026-12-21T12:05:00.000Z"),
  items_count: 2,
};

const ITEM_ROWS = [
  {
    id_detalle: 11,
    id_producto: "p-trapiche",
    producto_nombre: "Trapiche Oak Cask Malbec 750 ml",
    texto_detectado: "2 Trapiche",
    cantidad: 2,
    precio_unitario: "12500.25",
  },
  {
    id_detalle: 12,
    id_producto: null,
    producto_nombre: null,
    texto_detectado: "2 cajas de algo",
    cantidad: 1,
    precio_unitario: "0.00",
  },
];

const MESSAGE_ROW = {
  id_log: 9,
  wa_message_id: "wa-123",
  telefono_remitente: "5493434298668",
  texto_raw: "2 Trapiche",
  estado: "REVISION_MANUAL",
  detalle_error: "Revisión manual: producto ambiguo",
  fecha_hora: new Date("2026-12-21T12:00:30.000Z"),
};

test("mapea fila resumen de Pedido al contrato camelCase", () => {
  assert.deepEqual(toOrderSummaryDto(SUMMARY_ROW), {
    id: 7,
    contact: {
      id: "c-1",
      name: "Valen",
      phoneWA: "5493434298668",
    },
    orderType: "COMPRA_PROVEEDOR",
    status: "REVISION_MANUAL",
    total: 25000.5,
    notes: "producto ambiguo",
    itemsCount: 2,
    syncedToCrm: false,
    crmId: null,
    createdAt: "2026-12-21T12:00:00.000Z",
    receivedAt: null,
    updatedAt: "2026-12-21T12:05:00.000Z",
  });
});

test("mapea ítem con subtotal y producto sin asignar", () => {
  assert.deepEqual(toOrderItemDto(ITEM_ROWS[0]), {
    id: 11,
    productId: "p-trapiche",
    productName: "Trapiche Oak Cask Malbec 750 ml",
    detectedText: "2 Trapiche",
    quantity: 2,
    unitPrice: 12500.25,
    subtotal: 25000.5,
  });

  const unassigned = toOrderItemDto(ITEM_ROWS[1]);
  assert.equal(unassigned.productId, null);
  assert.equal(unassigned.productName, null);
  assert.equal(unassigned.subtotal, 0);
});

test("mapea el LogMensaje asociado al pedido", () => {
  assert.deepEqual(toOrderMessageDto(MESSAGE_ROW), {
    id: 9,
    waMessageId: "wa-123",
    senderPhone: "5493434298668",
    rawText: "2 Trapiche",
    status: "REVISION_MANUAL",
    detail: "Revisión manual: producto ambiguo",
    createdAt: "2026-12-21T12:00:30.000Z",
  });
  assert.equal(toOrderMessageDto(null), null);
});

test("arma el detalle completo con resumen, ítems y mensaje", () => {
  const dto = toOrderDetailDto({
    orderRow: SUMMARY_ROW,
    itemsRows: ITEM_ROWS,
    messageRow: MESSAGE_ROW,
  });

  assert.equal(dto.id, 7);
  assert.equal(dto.items.length, 2);
  assert.equal(dto.items[0].subtotal, 25000.5);
  assert.equal(dto.message.rawText, "2 Trapiche");
  assert.equal(toOrderDetailDto(null), null);
});
