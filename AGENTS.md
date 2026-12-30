# Guía de Arquitectura y Decisiones — Taller Escuchador Chusmi (Vinoteca Sakura)

Este archivo documenta las decisiones técnicas y la distribución de datos del proyecto para mantener alineados tanto al equipo como a los asistentes de código. La especificación funcional completa está en `docs/Taller Escuchador Chusmi.pdf`.

## Stack del Repositorio

- **CRM / Núcleo (`docker-compose.yml`):** EspoCRM (`http://localhost:8080`) + MariaDB (`espocrm-mariadb`).
- **Backend / Middleware (`server/`):** Node.js + Express + `@whiskeysockets/baileys`.
- **Frontend (`client/`):** React + Vite + Tailwind CSS.

## Regla de Oro de Integración (EspoCRM vs. BD Local)

1. **Nunca escribir SQL directo en la base `espocrm`.** Toda comunicación con EspoCRM desde `server/` se hace exclusivamente mediante su **API REST** usando API Key/Tokens.
2. **Base de datos local separada:** Las tablas propias del middleware (escuchador y caja) viven en un esquema/base de datos aparte dentro de MariaDB (por ejemplo `sakura_middleware`), nunca mezcladas con las tablas internas de EspoCRM.

## Dónde Vive Cada Entidad (Modelo Relacional — Sección 4.3)

### 1. En EspoCRM (Fuente de verdad del negocio, vía API REST)

| Entidad | Campos principales | Notas de implementación |
|---|---|---|
| **`Producto`** | `id_producto`, `codigo_ean13`, `nombre`, `precio_venta`, `stock_actual`, `stock_minimo` | Catálogo e inventario oficial. Conviene mantener una **copia/caché local** sincronizada en el middleware para que la Caja busque por EAN-13 en `< 1s` y siga operando si EspoCRM cae. |
| **`Contacto`** | `id_contacto`, `nombre`, `telefono_wa`, `tipo` (proveedor/cliente) | Se administra en EspoCRM. El flag `en_whitelist` conviene tenerlo en la BD local (referenciando al ID de EspoCRM) o cacheado localmente para filtrar mensajes de Baileys sin pegarle a la API en cada mensaje. |
| **Transacciones confirmadas** | Ventas de Caja cerradas y Pedidos confirmados/recibidos | Al concretarse una venta o confirmarse la recepción de mercadería, se registra la transacción en EspoCRM y se impacta el stock. |

### 2. En la BD Local del Middleware (MariaDB propia)

| Entidad | Campos principales | Por qué vive acá |
|---|---|---|
| **`AliasProducto`** | `id_alias`, `id_producto` (ref. EspoCRM), `texto_alias`, `umbral_certeza` | Diccionario interno del parser de lenguaje informal de WhatsApp; no es una entidad de negocio del CRM. |
| **`LogMensaje`** | `id_log`, `id_contacto`, `id_pedido`, `texto_raw`, `estado`, `fecha_hora` | Auditoría de mensajes interceptados, ignorados o con error. Evita llenar EspoCRM con ruido crudo de chats. |
| **`TurnoCaja`** | `id_turno`, `usuario_cajero`, `fecha_apertura`, `fecha_cierre`, `monto_inicial`, `monto_final_real`, `estado` | Control operativo de apertura y arqueo diario de efectivo del mostrador. |
| **`VentaPOS` / `DetalleVenta`** | `id_venta`, `id_turno`, `fecha_hora`, `medio_pago`, `detalle_pago`, `monto_total`, `estado`, detalle de ítems | Permite velocidad instantánea en mostrador, anulación/consulta del turno y funciona como **cola offline** (con un flag tipo `sincronizado_crm`) para reintentar el envío a EspoCRM si el servicio está caído (la cola efectiva se implementa en Fase 4). |
| **`Pedido` / `DetallePedido`** | `id_pedido`, `id_contacto`, `tipo_orden`, `estado`, `monto_total`, `fecha_creacion`, detalle de ítems | Gestiona localmente los estados intermedios (`REVISIÓN MANUAL` en Bandeja de Conciliación y `PENDIENTE DE RECEPCIÓN` en Pedidos en Tránsito). Al confirmarse/recibirse (`RECIBIDO`), se sincroniza con EspoCRM e impacta el stock. |

## Restricciones Clave a Respetar

- **Whitelist estricta:** El escuchador de Baileys solo interpreta mensajes de contactos autorizados; el resto se ignora o se registra según auditoría sin afectar pedidos.
- **Caja rápida:** Finalizar una venta en mostrador en un máximo de 3 interacciones en pantalla; lectura por escáner EAN-13 en `< 1` segundo.
- **Resiliencia:** Una caída de WhatsApp no debe bloquear la Caja, y una caída de EspoCRM debe encolar las operaciones localmente para sincronizar al recuperar conexión.

## Contrato de la API (idioma y forma)

- **La BD local usa nombres en español, y es deliberado.** El modelo de datos de la especificación (sección 4.3) nombra entidades y campos en español (`ProductoCache`, `telefono_wa`, `precio_venta`); mantener los mismos nombres hace trazable la comparación entre esquema, documento del taller y defensa.
- **La API REST habla inglés camelCase, con el vocabulario de EspoCRM.** Contactos: `id`, `name`, `phoneWA`, `type`, `inWhitelist`, `active`, `lastSyncedAt`. Productos: `id`, `ean13Code`, `name`, `salePrice`, `currentStock`, `minStock`, `active`, `lastSyncedAt`.
- **Nunca devolver una fila de la BD directamente.** La traducción español → inglés vive en `server/src/mappers/apiMappers.js`. Renombrar una columna no debe romper el contrato con el cliente.
- **Los valores de enum se mantienen en español** (`PROVEEDOR`, `CLIENTE`): son términos del dominio, no de la infraestructura.
- **Forma de las respuestas:** éxito `{ ok: true, ... }`; error `{ ok: false, error: "mensaje" }` con el código HTTP correspondiente.
- **Identificadores en JS sin híbridos:** `inWhitelist`, no `enWhitelist`. El español solo aparece en las consultas SQL y en las etiquetas de la UI.

## Validación y forma canónica de teléfonos (decisión: Opción 2)

**Regla única:** el teléfono canónico se guarda **solo con dígitos, entre 8 y 15, sin `+` y sin `00` inicial**. Es la forma que usa WhatsApp en el JID (`5491155550101@s.whatsapp.net`); si lo guardado difiere, el filtro de whitelist de Baileys falla en silencio.

Responsabilidades por capa (no duplicar la misma regla en todas):

| Capa | Qué hace |
|---|---|
| `client/` | **UX + normalización**: `toCanonicalPhone` exige móvil argentino (`AR` + `MOBILE`) y acepta formatos locales (`15`), con `+`/`00` o sin `54`; los convierte a la forma canónica (`549…`, sin `+`) antes de enviar. |
| `server/` (middleware) | **Borde de confianza**: usa el mismo parser (`libphonenumber-js/mobile`): si es un móvil válido lo normaliza a E.164 sin `+` (así `93434298668` y `5493434298668` son el mismo número y el hook detecta duplicados); si no, exige solo dígitos de 8–15, sin `+`, sin `00` inicial y sin `0` inicial. No exige móvil AR en ese fallback. |
| `espocrm/` | **Autoridad**: el hook `UniquePhoneWA.php` normaliza a dígitos y garantiza **unicidad**, porque ve todas las escrituras (API, UI del CRM, importaciones). |

Decisiones asociadas:

- `client/` y `server/` usan la misma librería (`libphonenumber-js/mobile`) con la misma regla de normalización a canónico, para que no existan dos interpretaciones distintas del mismo número (el hook de EspoCRM sigue siendo la autoridad de unicidad).
- El hook de EspoCRM **no** valida que sea móvil ni argentino; eso es aceptable: un número no-móvil simplemente nunca recibirá WhatsApp.
- Cuidado con el `9` argentino: un móvil es `+54 9 …`. Tanto el cliente como el servidor normalizan variantes sin `54` (ej. `93434298668`) a `5493434298668` al cargar; no se "adivina" al sincronizar.
- `toCanonicalPhone` en `client/src/lib/validation.js` devuelve solo dígitos canónicos (sin `+`), no el formato internacional con `+` (el viejo `normalizePhone` eliminado contradecía la forma canónica).

## Parser de pedidos por WhatsApp (2.2)

- **Módulo puro:** `server/src/services/orderParserService.js` no toca la base ni EspoCRM; recibe texto + `contactType` + catálogo local (`ProductoCache` activo y `AliasProducto`).
- **Persistencia:** `server/src/services/orderProcessingService.js` reemplaza el log directo de mensajes aceptados (lo invoca `whatsappService` como `onResult`), deduplica por `wa_message_id` y guarda `Pedido` + `DetallePedido` + `LogMensaje` en una transacción.
- **Coincidencias:** alias explícitos (con su `umbral_certeza`), nombre completo, nombre sin volumen (`750 ml`) y EAN-13. Scores: frase exacta `1.00`, mismas palabras en otro orden `0.95`, error de tipeo leve `0.85`; se acepta si `score >= umbral_certeza`. Empate entre productos distintos = ambiguo.
- **Cantidades:** dígitos, números en palabras, `docena` = 12 y `media docena` = 6. `caja` / `cajón` / `pack` no asumen equivalencia en botellas: derivan a revisión manual.
- **Estados:** proveedor nítido → `Pedido.estado = PENDIENTE_RECEPCION` y `LogMensaje.estado = PROCESADO`; dato dudoso o contacto `CLIENTE` (`VENTA_MAYORISTA`) → `Pedido.estado = REVISION_MANUAL` y `LogMensaje.estado = REVISION_MANUAL`; mensaje sin productos ni cantidades → `LogMensaje.estado = IGNORADO` sin `Pedido`.
- **Stock:** el parser 2.2 no modifica `ProductoCache` ni llama a EspoCRM. La aprobación/recepción y el impacto de stock quedan para Bandeja de Conciliación y Pedidos en Tránsito.
- **Alias:** `npm run seed:aliases` carga el diccionario de prueba de forma idempotente. Evitar alias genéricos compartidos (por ejemplo `malbec`) porque el parser los marca ambiguos a propósito.

## Bandeja de Conciliación (2.3)

- **Servicio:** `server/src/services/orderWorkflowService.js` concentra listado, detalle, edición de ítems, aprobación y descarte; los controladores solo validan HTTP y traducen con `apiMappers.js`.
- **Endpoints:** `GET /api/orders?status=REVISION_MANUAL`, `GET /api/orders/:id`, `PUT /api/orders/:id/items`, `POST /api/orders/:id/approve`, `POST /api/orders/:id/cancel`. El detalle incluye `items` y el último `LogMensaje` asociado (`message`).
- **Estados editables:** solo pedidos en `REVISION_MANUAL` aceptan edición, aprobación o descarte; cualquier otro estado responde `409`. Un pedido inexistente responde `404`.
- **Edición:** reemplaza `DetallePedido` y recalcula `monto_total` con los precios actuales de `ProductoCache` (nunca se confía en un precio enviado por el cliente). Cantidad entera positiva; producto activo obligatorio.
- **Aprobación:** `COMPRA_PROVEEDOR` → `PENDIENTE_RECEPCION` sin tocar stock. `VENTA_MAYORISTA` → `CONFIRMADO` descontando stock en `ProductoCache` dentro de la transacción e intentando actualizar `CProduct` vía API REST. Si falta stock (`409`) no se aprueba; si EspoCRM falla, el stock objetivo se encola en `ColaSincronizacion` y el pedido igual se aprueba (Fase 4).
- **Descarte:** marca `CANCELADO`, conserva `Pedido`, `DetallePedido` y `LogMensaje`, y agrega el motivo a `observaciones` sin pisar las observaciones previas.
- **UI:** `client/src/components/views/ConciliationView.jsx` en la ruta `/conciliacion`, con modal para editar ítems, notas, total en vivo y confirmaciones de aprobar/descartar. Solo Tailwind.

## Pedidos en Tránsito (2.4)

- **Servicio:** `orderWorkflowService.receiveOrder` + `POST /api/orders/:id/receive`. La UI está en `client/src/components/views/TransitOrdersView.jsx` (ruta `/pedidos`) y usa `receiveOrder(id)` de `api.js`.
- **Alcance:** solo pedidos `COMPRA_PROVEEDOR` en `PENDIENTE_RECEPCION`; recepción **total** (no parcial). Cualquier otro estado/tipo responde `409`; inexistente `404`; ID inválido `400`.
- **Stock:** al recibir se suman las cantidades de todos los ítems al stock en `ProductoCache` dentro de la transacción e intentando actualizar `CProduct` vía API REST, y el pedido pasa a `RECIBIDO`. Si EspoCRM falla, el stock objetivo se encola en `ColaSincronizacion` (Fase 4) y la recepción igual se completa (`applyStockDeltas`/`restoreStockDeltas`, compartidos con la venta mayorista). El stock se actualiza con `currentStock` de `ProductoCache` bloqueado (`FOR UPDATE`).
- **Historial:** el `LogMensaje` original (`PROCESADO`) se conserva; cancelación/ajuste con reversión de stock se detalla en la sección siguiente.

## Historial de Pedidos (2.5)

- **Cálculo puro:** `server/src/services/orderStockMath.js` (`computeStockAdjustmentDeltas`, `aggregateQuantities`) calcula el delta de stock por producto al ajustar ítems y agrupa cantidades. En `CONFIRMADO` (venta) la contribución es `-cantidad`; en `RECIBIDO` (compra) es `+cantidad`. El servicio nunca confía en precios del cliente.
- **Ajuste (`PUT /api/orders/:id/items`):** permitido en `REVISION_MANUAL`, `PENDIENTE_RECEPCION`, `CONFIRMADO` y `RECIBIDO`; `CANCELADO` → `409`. Reemplaza `DetallePedido`, recalcula `monto_total` con precios actuales de `ProductoCache` y actualiza observaciones si se envían. En `CONFIRMADO`/`RECIBIDO` calcula el delta contra el detalle previo, valida stock suficiente (`409`) y aplica `ProductoCache` dentro de la transacción intentando actualizar `CProduct.currentStock` vía API REST; si EspoCRM falla, encola el stock objetivo en `ColaSincronizacion` (Fase 4). Requiere que el estado corresponda al tipo (`CONFIRMADO` ↔ `VENTA_MAYORISTA`, `RECIBIDO` ↔ `COMPRA_PROVEEDOR`).
- **Cancelación (`POST /api/orders/:id/cancel`):** permitida desde cualquier estado salvo `CANCELADO` (`409`); inexistente `404`; ID inválido `400`. `REVISION_MANUAL`/`PENDIENTE_RECEPCION` → `CANCELADO` sin stock. `CONFIRMADO` devuelve al stock las cantidades vendidas (+). `RECIBIDO` descuenta las cantidades recibidas (−) y responde `409` si no alcanza. Si EspoCRM falla, el ajuste de stock se encola (Fase 4). Conserva `Pedido`, `DetallePedido` y `LogMensaje`, y agrega `Cancelación: <motivo>` (o `Descarte: <motivo>` en `REVISION_MANUAL`) a `observaciones` sin pisar las previas.
- **Listado:** `GET /api/orders` sin `status` devuelve todos los pedidos (historial); con `?status=` filtra por estado.
- **UI:** `client/src/components/views/HistoryView.jsx` en `/historial` (Sidebar): tabla con filtros por estado/tipo/búsqueda, modal de detalle, edición de ítems/notas con total en vivo y aviso de impacto en stock, y cancelación con `ConfirmDialog`. Solo Tailwind. `api.js` expone `listOrders(status)` (sin default) para traer el historial completo.
- **Tests:** `server/test/orderStockMath.test.js` cubre deltas de ajuste y agrupación de cantidades.

## Caja POS (3)

- **Cálculo puro:** `server/src/services/cashMath.js` (`normalizeBonification`, `calculateLine`, `calculateSaleStockDeltas`, `normalizePayment`, `calculateShiftSummary`, `calculateTheoreticalCash`, `CashMathError`) y `server/src/services/ean13.js` (`normalizeEan13Code`, `isValidEan13`). No tocan base ni EspoCRM. El cliente replica la validación EAN-13 en `client/src/lib/ean13.js`.
- **Servicio:** `server/src/services/cashService.js` concentra turnos y ventas; `cashController.js` / `cashRoutes.js` exponen `/api/cash`. `GET /api/products/ean/:code` valida EAN-13 real (400 inválido, 404 inexistente).
- **Endpoints:** `GET /api/cash/shifts/current`, `GET /api/cash/shifts`, `GET /api/cash/shifts/:id`, `POST /api/cash/shifts`, `POST /api/cash/shifts/:id/close`, `POST /api/cash/sales`, `GET /api/cash/sales/:id`, `PUT /api/cash/sales/:id`, `POST /api/cash/sales/:id/reactivate`, `POST /api/cash/sales/:id/void`. DTOs en `apiMappers.js`: `toCashShiftDto`, `toCashShiftSummaryDto`, `toCashSaleSummaryDto`, `toCashSaleItemDto`, `toCashSaleDetailDto`, `toCashShiftDetailDto`.
- **Turnos:** solo puede existir un `TurnoCaja` en `ABIERTO` (nuevo intento → `409`). El cierre guarda `monto_final_teorico`, `monto_final_real` y `fecha_cierre`; el teórico = `monto_inicial` + efectivo de ventas `COMPLETADA` (incluye la parte en efectivo de `COMBINADO`). La diferencia se calcula en el mapper (`real - teórico`).
- **Ventas (`createSale`):** transacción con `FOR UPDATE` del turno y de los productos; los precios y el stock salen siempre de `ProductoCache` (se ignoran precios/totales enviados por el cliente). Inserta `VentaPOS` y `DetalleVenta`, descuenta stock en `ProductoCache` e intenta actualizar `CProduct` vía API REST; si EspoCRM falla, la venta se completa igual y encola `VENTA_POS / ACTUALIZAR_STOCK` por producto con el stock objetivo absoluto dentro de la misma transacción (Fase 4). Si falla un paso local posterior a Espo, revierte el stock en Espo y hace rollback. Requiere turno `ABIERTO` (`409` si no), valida producto activo, stock suficiente (`409`) y límites (`MAX_ITEMS=100`, `MAX_QUANTITY=1_000_000`, `MAX_MONEY=999_999_999.99`, cajero ≤ 120).
- **Bonificaciones:** por ítem, `{ type: "MONTO", value }` (monto fijo ≥ 0) o `{ type: "PORCENTAJE", value }` (entero 0–100 sin decimales); no puede superar el bruto del ítem (`400`).
- **Medios de pago:** `EFECTIVO`, `TARJETA_DEBITO`, `TARJETA_CREDITO`, `TRANSFERENCIA`, `QR` y `COMBINADO`. `EFECTIVO` acepta `paymentDetail.received` y calcula `change` (rechaza recibido insuficiente con `400`). `COMBINADO` exige `paymentDetail.parts[]` con partes que sumen exactamente el total (`400` si no). Se guarda en `VentaPOS.detalle_pago` (JSON).
- **Modificación (`updateSale`):** `PUT /api/cash/sales/:id` solo para ventas `COMPLETADA` de un turno `ABIERTO` (`409` en cualquier otro caso). Reemplaza ítems/cantidades/descuentos, recalcula precios con `ProductoCache` y actualiza medio de pago/detalle y `monto_total`. Ajusta stock en `CProduct` vía API REST y `ProductoCache` solo por la diferencia contra el detalle previo (`calculateSaleStockDeltas`); si EspoCRM falla, encola `VENTA_POS / ACTUALIZAR_STOCK` con el stock objetivo. Stock insuficiente responde `409`.
- **Anulación (`voidSale`):** solo ventas `COMPLETADA` de un turno `ABIERTO` (`409` en cualquier otro caso); marca `ANULADA`, restituye stock en `ProductoCache` e intenta actualizar `CProduct` vía API REST dentro de la transacción; si EspoCRM falla, encola `VENTA_POS / ACTUALIZAR_STOCK` con el stock restituido. Antes de aplicar descarta trabajos `PENDIENTE` previos de esa venta (el stock absoluto nuevo los reemplaza). Conserva la venta y su detalle.
- **Reactivación (`reactivateSale`):** `POST /api/cash/sales/:id/reactivate` solo para ventas `ANULADA` de un turno `ABIERTO` (`409` en cualquier otro caso). Vuelve a `COMPLETADA` y descuenta stock en `CProduct` vía API REST y `ProductoCache` dentro de la transacción; si no hay stock suficiente responde `409` sin cambios y, si EspoCRM falla, encola el stock objetivo igual que la venta.
- **EspoCRM:** la venta no crea una entidad `CVenta`; el impacto en el CRM es exclusivamente el stock de `CProduct` vía API REST. `VentaPOS.sincronizado_crm` refleja si quedan trabajos `PENDIENTE`/`ERROR` en la cola (el campo `id_crm` sigue sin uso porque no se crea entidad de venta).
- **UI:** `client/src/components/views/CashRegisterView.jsx` en `/caja` (entrada interna del Sidebar/MobileNav; se quitó el link externo a 5174). Estados de apertura/venta/cierre, búsqueda + escáner con autofoco, catálogo clickeable para operar sin lector, carrito editable, descuentos (la UI usa “descuento”; el contrato conserva `bonification`), cobro, ventas del turno con reimpresión, modificación mediante modal (`EditSaleModal`: productos, cantidades, descuentos y medio de pago), anulación y reactivación mediante `ConfirmDialog`, y comprobante imprimible no fiscal (número = `id_venta`) con `print:hidden`/`hidden print:block`. Solo Tailwind. `api.js` expone `getProductByEan`, `getCurrentCashShift`, `listCashShifts`, `getCashShift`, `openCashShift`, `closeCashShift`, `createCashSale`, `getCashSale`, `updateCashSale`, `reactivateCashSale`, `voidCashSale`.
- **Asunción:** el cajero es el nombre ingresado al abrir el turno (sin login; SSO en Fase 4).
- **Tests:** `server/test/cashMath.test.js` y `server/test/ean13.test.js`; `npm test` en `server/` corre la suite completa (pedidos, Caja, cola de sincronización y reportes). Integración real verificada contra MariaDB/EspoCRM (incluidas edición y reactivación, y venta/anulación con EspoCRM simulado caído: la operación se completa y el stock se encola) y flujo visual en navegador con limpieza de datos de prueba.

- **Tests (global):** `npm test` en `server/` corre la suite completa (pedidos, Caja, cola de sincronización y reportes).

## Cola de sincronización offline (Fase 4 — `ColaSincronizacion`)

- **Lógica pura:** `server/src/services/syncQueueLogic.js` (sin BD ni red): `getRetryDelayMs`/`isJobDue` (backoff exponencial con tope), `parseQueuePayload`, `truncateQueueError`, `validateStockUpdatePayload` y `executeJob` contra un cliente Espo inyectado. Soporta `ACTUALIZAR_STOCK` (CProduct, stock objetivo **absoluto** → idempotente ante reintentos), `CREAR` (`payload: { espoEntity, data }` → devuelve `crmId`) y `ANULAR` (`payload: { espoEntity, espoId }`).
- **Servicio:** `server/src/services/syncQueueService.js`: `enqueue(executor, { entity, referenceId, operation, payload })` inserta el trabajo dentro de la transacción en curso (outbox transaccional) y marca el origen (`Pedido`/`VentaPOS`) con `sincronizado_crm = FALSE`; `processPendingJobs` recorre `PENDIENTE` en FIFO respetando backoff (`TIMESTAMPDIFF` sobre `updated_at`), marca `PROCESADO`, guarda `id_crm` si corresponde y recalcula `sincronizado_crm` del origen; tras `SYNC_QUEUE_MAX_ATTEMPTS` (8) pasa a `ERROR` con `ultimo_error`; `retryJob(id)` resetea intentos y reencola; `listQueue`/`getQueueSummary` alimentan la API.
- **Worker:** arranca en `server/src/index.js` (`startSyncWorker`, primera pasada no bloqueante + `setInterval` con `SYNC_QUEUE_INTERVAL_MS`, sin solaparse) y se detiene en el shutdown (`stopSyncWorker`). Queda en segundo plano: una caída de EspoCRM no bloquea pedidos ni Caja.
- **Endpoints:** `GET /api/sync-queue` (`?status=`, `?entity=`, `?limit=`; devuelve `summary`, `total`, `items`), `POST /api/sync-queue/process` (pasada forzada ignorando backoff) y `POST /api/sync-queue/:id/retry` (400 id inválido, 404 inexistente, 409 si ya está `PROCESADO`).
- **Contrato API:** `toSyncQueueItemDto` en `apiMappers.js`: `id`, `entity`, `referenceId`, `operation`, `payload` (objeto), `status`, `attempts`, `lastError`, `createdAt`, `updatedAt`.
- **Integración con pedidos:** `applyStockDeltas` intenta EspoCRM por producto; ante el primer fallo deja de insistir en esa pasada y encola `PEDIDO / ACTUALIZAR_STOCK` por cada producto con `{ productId, currentStock, productName, orderId }`, actualizando igual `ProductoCache`. Aplica a aprobar venta mayorista, recibir compra, ajustar ítems y cancelar pedidos con impacto de stock. La Caja (`VENTA_POS`) usa el mismo mecanismo: venta y anulación encolan `ACTUALIZAR_STOCK` con `{ productId, currentStock, productName, saleId }` dentro de su transacción y actualizan `VentaPOS.sincronizado_crm`; el stock objetivo absoluto hace idempotentes los reintentos. Las operaciones `CREAR` y `ANULAR` siguen disponibles en la cola para futuras entidades del CRM. `upsertProductsCache` no pisa `ProductoCache.stock_actual` de productos con trabajos `ACTUALIZAR_STOCK` en `PENDIENTE`/`ERROR`, para que una sincronización de productos (por ejemplo al reiniciar) no vuelva al stock viejo de EspoCRM antes de que el worker procese la cola.
- **Tests:** `server/test/syncQueue.test.js` (12 casos: backoff, vencimiento, payloads, `executeJob`, DTO). Integración verificada contra MariaDB y EspoCRM reales (éxito, error 404 hasta `ERROR` a los 8 intentos, retry) y con EspoCRM simulado caído (pedido aprobado, stock local aplicado y cola procesada luego).

## Reportes y estadísticas (Fase 4 — CU-02..CU-08; CU-01 parcial)

- **Pendiente crítico para producción (CU-01 “Búsqueda de reportes”):** existen catálogo, pestañas y filtros/búsqueda dentro de cada reporte, pero falta un buscador en el catálogo de reportes y el mapeo explícito de CU-01. No marcar el módulo como completo hasta resolverlo; ver la auditoría de CU al inicio de `Roadmap.txt`. Los módulos Backups (CU-01/CU-02) también están pendientes.
- **Lógica pura:** `server/src/services/reportLogic.js` (sin BD ni red): catálogo `REPORT_DEFINITIONS`/`REPORT_KEYS`, `getReportColumns` (etiquetas en español), `ReportError` con `httpStatus`, `normalizeReportFilters` (valida fechas `YYYY-MM-DD`, `from <= to`, búsqueda `q` recortada a 120, estados/entidades/orígenes/tipos permitidos por reporte), `describeFilters`, `formatExportValue`, `rowsToCsv` (UTF-8 con BOM, comas, escape correcto), `renderXlsHtml` (tabla HTML compatible con Excel, encabezado violeta, filas cebra, logo base64, título, filtros y resumen) y `buildExportFilename` (`reporte-<clave>-<AAAAMMDD-HHMM>.<xls|csv>`).
- **Servicio (`reportService.js`):** seis reportes sobre la BD local (sin SQL directo a `espocrm`), con `MAX_ROWS = 2000` por listado, filtros de fecha sobre columnas `DATETIME` (`>= ?` y `< DATE_ADD(?, INTERVAL 1 DAY)`), búsqueda con `LIKE` escapado y resumen por reporte (`summary` = array `{ key, label, value }`). `loadLogoDataUri()` lee `env.reports.logoPath` (cacheado) y devuelve `null` si falta el archivo. En `orders`, los totales del resumen se calculan con un `GROUP BY` aparte para ser exactos aunque el listado se recorte a 2000 filas.
  - `messages`: `LogMensaje LEFT JOIN ContactoCache`; resumen total/procesados/revisión manual/ignorados/error.
  - `sync-status`: `ColaSincronizacion` + etiqueta legible de origen (`Pedido #id · contacto`, `Venta POS #id`, `Producto nombre`); resumen por estado y contadores de `Pedido`/`VentaPOS` con `sincronizado_crm = FALSE`.
  - `aliases`: `AliasProducto JOIN ProductoCache`; resumen total, productos distintos y umbral promedio.
  - `errors`: unifica `LogMensaje` (`ERROR`/`REVISION_MANUAL`/`IGNORADO` o `detalle_error` no nulo; categorías `ERROR_MENSAJE`/`REVISION_MANUAL`/`MENSAJE_IGNORADO`) y `ColaSincronizacion` (`ERROR`, `intentos > 0` o `ultimo_error` no nulo; categoría `ERROR_CRM_<OPERACION>`), ordenado por fecha descendente; filtro `source=MENSAJE|CRM`.
  - `suppliers`: contactos `PROVEEDOR` con `LEFT JOIN Pedido` (`COMPRA_PROVEEDOR`) para incluir proveedores sin pedidos; frecuencia (pedidos y monto), tasa de fallo = `CANCELADO / total` (%) y demora promedio = `AVG(TIMESTAMPDIFF(MINUTE, fecha_creacion, fecha_recepcion))` de los `RECIBIDO` (se muestra en horas; resumen ponderado por pedidos recibidos).
  - `orders`: `Pedido LEFT JOIN ContactoCache`, ítems resumidos con `GROUP_CONCAT`, fechas de creación/recepción, sincronización con CRM.
- **Columna `fecha_recepcion`:** `Pedido.fecha_recepcion DATETIME NULL` (en `schema.sql` y migrada en la BD local). `receiveOrder` la setea con `NOW()` al pasar a `RECIBIDO`; `toOrderSummaryDto` expone `receivedAt`.
- **Migración para bases existentes:** aplicar una vez `ALTER TABLE Pedido ADD COLUMN fecha_recepcion DATETIME NULL AFTER id_crm;` (o recrear con `schema.sql`).
- **Endpoints:** `GET /api/reports` (catálogo), `GET /api/reports/:report` (filtros `?from=&to=&q=&status=&entity=&source=&orderType=` según reporte; devuelve `{ ok, report: { key, title, description, useCase, generatedAt, filters, filterSummary, columns, summary, total, rows } }`), `GET /api/reports/:report/export?format=xls|csv` (adjunto con `Content-Disposition`). Reporte inexistente → `404`; filtro o formato inválido → `400`; todo error `{ ok: false, error }`.
- **Contrato API:** mappers en `apiMappers.js`: `toMessageAuditDto`, `toSyncStatusReportDto`, `toAliasReportDto`, `toErrorLogDto`, `toSupplierMetricsDto`, `toOrderReportDto` (camelCase; enums del dominio en español).
- **Logo:** `server/assets/logo.png` (genérico institucional, 420x110) embebido en los `.xls`; reemplazar el archivo por el logo real o configurar `REPORT_LOGO_PATH` (relativo a `server/`). `.csv` no lleva logo.
- **UI:** `client/src/components/views/ReportsView.jsx` en `/reportes` (Sidebar): pestañas por reporte, filtros por tipo de reporte (fechas, estado, entidad, origen, tipo de pedido, búsqueda), tarjetas de resumen, tabla y botones de exportación `.xls`/`.csv` con los filtros aplicados. `api.js` expone `listReports`, `getReport` y `getReportExportUrl`.
- **Tests:** `server/test/reports.test.js` (12 casos: catálogo, filtros, `describeFilters`, formateo, CSV/BOM/escape, XLS con logo/escape/vacío, nombre de archivo, métricas y resumen de proveedores, mappers). Verificado en vivo contra MariaDB (los seis reportes, filtros, errores 400/404, `.xls` con logo y `.csv` con BOM) con limpieza total de filas de prueba.

## Ayuda y documentación (Fase 4 — CU-01..CU-05)

- **Lógica pura:** `server/src/services/helpLogic.js` (sin BD ni red): catálogo `MESSAGE_STATUS_GUIDE` (explica qué significa `PROCESADO`, `REVISION_MANUAL`, `IGNORADO` y `ERROR` en `LogMensaje`), `WHITELIST_NOTE`, `HelpError`, `normalizeHelpMessageFilters` (valida `status`, `q` ≤ 120 y `limit` 1–100), `normalizeMessageCounts`, `deriveWhatsAppState` y `buildSystemAlerts` (arma las notificaciones de fallas de conexión/sincronización).
- **Servicio:** `server/src/services/helpService.js`: `getHelpOverview()` (estado de WhatsApp desde `whatsappService.getStatus()`, contadores de `LogMensaje`, resumen de `ColaSincronizacion`, pedidos/ventas con `sincronizado_crm = FALSE` y alertas activas), `listHelpMessages(filters)` (`LogMensaje LEFT JOIN ContactoCache`, búsqueda con `LIKE` escapado, tope 100) y `getHelpMessageById(id)` (incluye el pedido asociado).
- **Endpoints:** `GET /api/help/overview` (`{ ok, overview }`), `GET /api/help/messages?status=&q=&limit=` (`{ ok, filters, total, items }`) y `GET /api/help/messages/:id` (`{ ok, item }`; 400 id inválido, 404 inexistente). Mappers: `toMessageAuditDto` para el listado y `toHelpMessageDetailDto` (agrega `waMessageId` y `order { id, status, orderType, createdAt }`) en `apiMappers.js`.
- **UI:** `client/src/components/views/HelpView.jsx` en `/ayuda` (Sidebar): estado del escuchador con switch Activo/Inactivo (CU-04), guía paso a paso con QR en vivo (CU-03), panel de fallas y cola con alertas (CU-05), explicación de estados de mensajes con contadores clicables/filtros (CU-01) y detalle del mensaje de origen con acceso al chat de WhatsApp (`https://wa.me/<teléfono>`) y copia del texto (CU-02).
- **Redirección desde pedidos (CU-02):** los detalles de `ConciliationView`, `TransitOrdersView` e `HistoryView` agregan el enlace “Ver mensaje de origen” a `/ayuda/?mensaje=<id_log>`; la vista de Ayuda carga ese mensaje, muestra el pedido asociado y redirige al módulo que corresponde según su estado. Como WhatsApp no permite abrir un mensaje puntual por ID, se abre el chat del remitente con el texto visible para ubicarlo.
- **Notificaciones globales (CU-05):** `client/src/components/SystemAlerts.jsx` (montado en `App.jsx`) consulta `/api/help/overview` cada 15 s y muestra banners descartables ante fallas de WhatsApp, cola en error o pendiente, operaciones sin sincronizar o servidor inaccesible; se oculta en `/ayuda` para no duplicar el panel detallado.
- **Tests:** `server/test/help.test.js` (8 casos: guía de estados, filtros, contadores, estado WhatsApp, alertas y mapper del detalle).
