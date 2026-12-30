import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSystemAlerts,
  deriveWhatsAppState,
  HelpError,
  MESSAGE_STATUS_GUIDE,
  normalizeHelpMessageFilters,
  normalizeMessageCounts,
} from "../src/services/helpLogic.js";
import { toHelpMessageDetailDto } from "../src/mappers/apiMappers.js";

test("guía de estados documenta los cuatro resultados de LogMensaje", () => {
  assert.deepEqual(
    MESSAGE_STATUS_GUIDE.map((entry) => entry.status),
    ["PROCESADO", "REVISION_MANUAL", "IGNORADO", "ERROR"]
  );
  for (const entry of MESSAGE_STATUS_GUIDE) {
    assert.ok(entry.title);
    assert.ok(entry.description);
  }
});

test("normaliza filtros de mensajes de ayuda y valida estado/límite", () => {
  assert.deepEqual(
    normalizeHelpMessageFilters({
      status: " revision_manual ",
      q: "  malbec  ",
      limit: "10",
    }),
    { status: "REVISION_MANUAL", q: "malbec", limit: 10 }
  );
  assert.deepEqual(normalizeHelpMessageFilters({}), {
    status: null,
    q: null,
    limit: 50,
  });

  assert.throws(
    () => normalizeHelpMessageFilters({ status: "OTRO" }),
    (error) => error instanceof HelpError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeHelpMessageFilters({ limit: "0" }),
    (error) => error instanceof HelpError && error.httpStatus === 400
  );
  assert.throws(
    () => normalizeHelpMessageFilters({ limit: "abc" }),
    (error) => error instanceof HelpError && error.httpStatus === 400
  );
});

test("normaliza contadores de LogMensaje completando estados en cero", () => {
  assert.deepEqual(
    normalizeMessageCounts([
      { estado: "PROCESADO", total: "3" },
      { estado: "IGNORADO", total: 2 },
    ]),
    {
      total: 5,
      PROCESADO: 3,
      REVISION_MANUAL: 0,
      IGNORADO: 2,
      ERROR: 0,
    }
  );
  assert.equal(normalizeMessageCounts([]).total, 0);
});

test("deriva el estado de WhatsApp igual que la UI", () => {
  assert.equal(deriveWhatsAppState({ connected: true }), "CONECTADO");
  assert.equal(deriveWhatsAppState({ qrAvailable: true, active: true }), "ESPERANDO_QR");
  assert.equal(deriveWhatsAppState({ active: true }), "CONECTANDO");
  assert.equal(deriveWhatsAppState({}), "DESCONECTADO");
});

test("sin fallas no genera alertas de sistema", () => {
  assert.deepEqual(
    buildSystemAlerts({
      whatsapp: { enabled: true, active: true, connected: true },
      queue: { pending: 0, error: 0, processed: 4 },
      unsyncedOrders: 0,
      unsyncedSales: 0,
    }),
    []
  );
});

test("genera alertas ante fallas de WhatsApp y de cola", () => {
  const alerts = buildSystemAlerts({
    whatsapp: {
      enabled: true,
      active: true,
      connected: false,
      lastError: "Sesión cerrada desde el teléfono.",
    },
    queue: { pending: 2, error: 1, processed: 0 },
    unsyncedOrders: 1,
    unsyncedSales: 1,
  });

  assert.deepEqual(
    alerts.map((alert) => alert.id),
    ["whatsapp-error", "sync-error", "sync-pending"]
  );
  assert.equal(alerts[0].level, "error");
  assert.match(alerts[0].message, /Sesión cerrada/);
  assert.match(alerts[2].message, /2 trabajo/);
  assert.match(alerts[2].message, /1 pedido/);
});

test("alerta cuando falta vincular QR, está inactivo o hay pendientes sin cola", () => {
  const qrAlert = buildSystemAlerts({
    whatsapp: { enabled: true, active: true, qrAvailable: true },
    queue: {},
  });
  assert.equal(qrAlert[0].id, "whatsapp-qr");
  assert.equal(qrAlert[0].level, "warning");

  const inactiveAlert = buildSystemAlerts({
    whatsapp: { enabled: true, active: false, connected: false },
    queue: {},
  });
  assert.equal(inactiveAlert[0].id, "whatsapp-inactive");

  const unsyncedAlert = buildSystemAlerts({
    whatsapp: { enabled: true, connected: true, active: true },
    queue: { pending: 0, error: 0 },
    unsyncedOrders: 2,
    unsyncedSales: 1,
  });
  assert.equal(unsyncedAlert.length, 1);
  assert.equal(unsyncedAlert[0].id, "sync-unsynced");
  assert.match(unsyncedAlert[0].message, /2 pedido/);
});

test("mapea detalle de mensaje con pedido asociado para redirigir al origen", () => {
  const dto = toHelpMessageDetailDto({
    id_log: 9,
    id_contacto: "c-1",
    contacto_nombre: "Valen",
    telefono_remitente: "5493434298668",
    texto_raw: "2 Trapiche",
    estado: "REVISION_MANUAL",
    detalle_error: "Producto ambiguo",
    id_pedido: 7,
    fecha_hora: new Date("2026-12-21T12:00:30.000Z"),
    wa_message_id: "wa-123",
    pedido_estado: "REVISION_MANUAL",
    pedido_tipo_orden: "COMPRA_PROVEEDOR",
    pedido_fecha_creacion: new Date("2026-12-21T12:00:35.000Z"),
  });

  assert.equal(dto.id, 9);
  assert.equal(dto.waMessageId, "wa-123");
  assert.deepEqual(dto.order, {
    id: 7,
    status: "REVISION_MANUAL",
    orderType: "COMPRA_PROVEEDOR",
    createdAt: "2026-12-21T12:00:35.000Z",
  });
  assert.equal(toHelpMessageDetailDto(null), null);

  const withoutOrder = toHelpMessageDetailDto({
    id_log: 10,
    telefono_remitente: "5493434298668",
    texto_raw: "hola",
    estado: "IGNORADO",
    id_pedido: null,
    fecha_hora: new Date("2026-12-21T12:01:00.000Z"),
  });
  assert.equal(withoutOrder.order, null);
});
