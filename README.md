# Taller Escuchador Chusmi — Vinoteca Sakura

Middleware que conecta **WhatsApp** (Baileys) con **EspoCRM** y una **caja local (POS)** para la Vinoteca Sakura.

El objetivo es que los pedidos que llegan por WhatsApp se interpreten, se validen y se conviertan en pedidos/ventas sin cargar todo a mano, manteniendo la caja rápida y funcionando aunque el CRM o WhatsApp se caigan.

---

## Stack

| Capa | Tecnología |
|---|---|
| CRM | EspoCRM + MariaDB (Docker) |
| Backend | Node.js + Express + `@whiskeysockets/baileys` (ESM, Node >= 20) |
| Frontend | React 19 + Vite 8 + Tailwind CSS v4 |
| BD local | MariaDB, base `sakura_middleware` |

---

## Estructura del repositorio

```
.
├── docker-compose.yml        # MariaDB + EspoCRM + espocrm-daemon
├── espocrm/config-override.php # Config versionada de la UI de EspoCRM
├── espocrm/custom/           # Entidades, layouts, hooks e i18n de EspoCRM
├── server/                   # Backend / middleware (Express + Baileys)
│   └── src/
│       ├── config/env.js     # Carga y centraliza variables de entorno
│       ├── database/         # Pool MySQL, schema.sql
│       ├── mappers/          # Traducción BD (español) -> contrato API (inglés)
│       ├── services/         # Cliente EspoCRM y sincronización
│       ├── controllers/      # Lógica de endpoints
│       ├── routes/           # Rutas Express
│       └── index.js          # Arranque del server
├── client/                   # Frontend React + Vite + Tailwind
├── docs/                     # Especificación funcional (PDF)
├── AGENTS.md                 # Decisiones de arquitectura
└── Roadmap.txt               # Estado y pendientes por fase
```

Para el detalle de **dónde vive cada entidad** y las reglas de integración, ver `AGENTS.md`. Para el estado y los próximos pasos, ver `Roadmap.txt`.

---

## Requisitos

- Docker Desktop
- Node.js >= 20
- Git

---

## Puesta en marcha

### 1. Infraestructura (MariaDB + EspoCRM)

```bash
docker compose up -d
```

- EspoCRM: http://localhost:8080 (admin / `adminpassword` por defecto de desarrollo)
- MariaDB: `localhost:3306` (root / `rootpassword`)

Si es la primera vez o hubo cambios en el metadata de EspoCRM:

```bash
docker exec espocrm bin/command rebuild
```

La interfaz de EspoCRM queda simplificada a las entidades propias del taller (`CContact` y `CProduct`): el menú, la búsqueda global, la creación rápida y el inicio se configuran en `espocrm/config-override.php`, montado por `docker-compose.yml` dentro del contenedor. Las entidades estándar de CRM (Leads, Opportunities, Cuentas, etc.) se ocultan con `"tab": false` en `espocrm/custom/Espo/Custom/Resources/metadata/scopes/`. Como ambos viven en el repo, la misma UI se reproduce al clonar y levantar el proyecto (recordar correr `rebuild`).

### 2. Base de datos local

El esquema es idempotente (`CREATE TABLE IF NOT EXISTS`). Para crearlo/actualizarlo:

```bash
docker exec -i espocrm-mariadb mariadb -uroot -prootpassword < server/src/database/schema.sql
```

Crea la base `sakura_middleware` con: `ProductoCache`, `ContactoCache`, `AliasProducto`, `Pedido`, `DetallePedido`, `LogMensaje`, `TurnoCaja`, `VentaPOS`, `DetalleVenta` y `ColaSincronizacion`.

Los alias del parser (`AliasProducto`) se cargan después de tener productos en la caché local:

```bash
cd server
npm run seed:products   # crea/actualiza los 10 vinos de prueba en EspoCRM y sincroniza la caché
npm run seed:aliases    # carga/actualiza los alias de esos vinos (idempotente)
```

### 3. Backend y frontend juntos (recomendado)

Con Docker levantado y las dependencias instaladas una sola vez (`npm run setup` desde la raíz, o `npm ci` dentro de `server/` y `client/`), desde la raíz del repo:

```bash
npm run dev
```

Levanta el backend (nodemon, http://localhost:3001) y el frontend (Vite, http://localhost:5173) en la misma terminal, con salida prefijada `[server]` y `[client]`. **Ctrl+C detiene ambos procesos.** No requiere instalar dependencias en la raíz.

También hay atajos desde la raíz: `npm test` (tests del backend) y `npm run build` (build del frontend).

### 4. Backend (manual)

```bash
cd server
npm ci
cp .env.example .env   # completar ESPOCRM_API_KEY
npm test               # tests unitarios: parser, pedidos, caja y EAN-13 (node --test)
npm start              # o: npm run dev
```

El server queda en http://localhost:3001. Al arrancar verifica la conexión a MariaDB y sincroniza contactos/productos en segundo plano.

### 5. Frontend (manual)

```bash
cd client
npm ci
npm run dev
```

Vite levanta la UI en http://localhost:5173. La **Caja POS** es parte de esta misma SPA en http://localhost:5173/caja (ya no hay una app separada en el puerto 5174).

---

## Variables de entorno

### Backend (`server/.env`, ignorado por Git)

| Variable | Default | Descripción |
|---|---|---|
| `ESPOCRM_URL` | — | URL base de la API, ej. `http://localhost:8080/api/v1` |
| `ESPOCRM_API_KEY` | — | API key del usuario `sakura-middleware` |
| `ESPOCRM_TIMEOUT_MS` | `15000` | Timeout de las llamadas a EspoCRM |
| `DB_HOST` | `127.0.0.1` | Host de MariaDB |
| `DB_PORT` | `3306` | Puerto de MariaDB |
| `DB_USER` | `espocrm` | Usuario de BD |
| `DB_PASSWORD` | `espocrmpassword` | Password de BD |
| `DB_NAME` | `sakura_middleware` | Base de datos del middleware |
| `PORT` | `3001` | Puerto del backend |
| `WHATSAPP_ENABLED` | `false` | Habilita el escuchador de Baileys (`true`/`1`/`yes`) |
| `WHATSAPP_AUTH_DIR` | `auth` | Carpeta de sesión de Baileys (relativa a `server/`, ignorada por Git) |
| `SYNC_QUEUE_INTERVAL_MS` | `15000` | Cada cuánto el worker revisa trabajos pendientes en `ColaSincronizacion` |
| `SYNC_QUEUE_MAX_ATTEMPTS` | `8` | Intentos antes de pasar un trabajo a `ERROR` (reintento manual) |
| `SYNC_QUEUE_BASE_DELAY_MS` | `10000` | Espera base del backoff exponencial entre reintentos |
| `SYNC_QUEUE_MAX_DELAY_MS` | `300000` | Tope del backoff exponencial (5 minutos) |
| `REPORT_LOGO_PATH` | `assets/logo.png` | Logo embebido en las exportaciones `.xlsx` (relativo a `server/`); por defecto el logo oficial de Sakura |
| `BACKUPS_DIR` | `backups` | Carpeta de los ZIP generados por Configuración → Backups (relativa a `server/`, ignorada por Git) |
| `BACKUP_ESPOCRM_DATABASE` | `espocrm` | Base de EspoCRM que se incluye en el dump del backup |
| `AUTH_SESSION_COOKIE` | `sakura_session` | Nombre de la cookie httpOnly de sesión |
| `AUTH_SESSION_TTL_DAYS` | `7` | Duración de la sesión en días |
| `AUTH_COOKIE_SECURE` | `false` | `true` en producción con HTTPS |
| `CLIENT_URL` | `http://localhost:5173` | URL pública del frontend (CORS y redirección post-Google) |
| `GOOGLE_CLIENT_ID` | — | Client ID de Google OAuth 2.0 / OIDC |
| `GOOGLE_CLIENT_SECRET` | — | Client Secret de Google OAuth 2.0 / OIDC |
| `GOOGLE_REDIRECT_URI` | `http://localhost:3001/api/auth/google/callback` | Callback público autorizado en Google Cloud |

### Frontend (`client/.env`)

| Variable | Default | Descripción |
|---|---|---|
| `VITE_API_URL` | `/api` | Base de la API del backend (en desarrollo Vite la proxea a `http://localhost:3001`) |

---

## API del backend

Todos los endpoints responden JSON con un sobre `{ ok: true, ... }`. Los errores usan `{ ok: false, error: "mensaje" }` con el código HTTP correspondiente.

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/api/health` | Estado de MariaDB y EspoCRM (público) |
| `GET` | `/api/auth/status` | Estado público del login: si hay usuarios, si el registro está abierto y si Google está configurado |
| `POST` | `/api/auth/register` | Registro público abierto: crea una cuenta con nombre, email y contraseña y abre sesión |
| `POST` | `/api/auth/login` | Inicia sesión con email y contraseña; guarda una cookie `httpOnly` de sesión |
| `POST` | `/api/auth/logout` | Revoca la sesión actual y limpia la cookie |
| `GET` | `/api/auth/me` | Usuario autenticado actual, con sus preferencias |
| `PUT` | `/api/auth/profile` | Edita nombre y preferencias del usuario (`name`, `preferences.cashierName`, `preferences.defaultView`) |
| `GET` | `/api/auth/google` | Inicia OAuth 2.0 / OpenID Connect con Google (redirige a Google) |
| `GET` | `/api/auth/google/callback` | Callback de Google: valida `state`, canjea el código, obtiene el perfil y abre sesión |
| `GET` | `/api/users` | Lista usuarios (solo administradores) |
| `POST` | `/api/users` | Crea un usuario local con email y contraseña (solo administradores) |
| `PUT` | `/api/users/:id` | Edita nombre, contraseña o estado activo de un usuario (solo administradores) |
| `GET` | `/api/contacts` | Lista contactos desde `ContactoCache` (`?q=`, `?type=PROVEEDOR\|CLIENTE`, `?inWhitelist=true\|false`, `?includeInactive=true`) |
| `POST` | `/api/contacts` | Crea un contacto en EspoCRM vía API REST y refresca `ContactoCache` |
| `PUT` | `/api/contacts/:id` | Edita un contacto en EspoCRM y refresca `ContactoCache` |
| `DELETE` | `/api/contacts/:id` | Baja lógica en EspoCRM y desactivación local (conserva trazabilidad) |
| `POST` | `/api/contacts/sync` | Fuerza la sincronización `CContact` -> `ContactoCache` |
| `PATCH` | `/api/contacts/:id/whitelist` | Activa/desactiva `inWhitelist` en EspoCRM y en la caché (body: `{ "inWhitelist": true }`) |
| `GET` | `/api/products` | Lista productos desde `ProductoCache` (`?q=`, `?includeInactive=true`) |
| `GET` | `/api/products/ean/:code` | Búsqueda rápida por EAN-13 (para la Caja) |
| `POST` | `/api/products` | Crea un producto en EspoCRM vía API REST y lo guarda en `ProductoCache` (body: `name`, `ean13Code`, `salePrice`, `currentStock`, `minStock`) |
| `PUT` | `/api/products/:id` | Edita producto (nombre, EAN-13, precio, stock actual y stock mínimo) en EspoCRM vía API REST y `ProductoCache`; si EspoCRM no responde, guarda local y encola `PRODUCTO / ACTUALIZAR_PRODUCTO` (`queued: true`) |
| `DELETE` | `/api/products/:id` | Elimina lógicamente el producto en EspoCRM y lo desactiva en `ProductoCache` (conserva ventas y pedidos históricos) |
| `POST` | `/api/products/sync` | Fuerza la sincronización `CProduct` -> `ProductoCache` |
| `GET` | `/api/orders` | Lista pedidos; sin `?status` trae todos (historial) o filtra por `?status=REVISION_MANUAL\|PENDIENTE_RECEPCION\|CONFIRMADO\|RECIBIDO\|CANCELADO` |
| `GET` | `/api/orders/:id` | Detalle del pedido: ítems, total, notas y mensaje original de WhatsApp |
| `PUT` | `/api/orders/:id/items` | Ajusta ítems/notas de un pedido no cancelado (`REVISION_MANUAL`, `PENDIENTE_RECEPCION`, `CONFIRMADO`, `RECIBIDO`) y recalcula el total; en `CONFIRMADO`/`RECIBIDO` aplica la diferencia de stock en EspoCRM |
| `POST` | `/api/orders/:id/approve` | Aprueba un pedido en `REVISION_MANUAL` (compra -> `PENDIENTE_RECEPCION`; venta mayorista -> `CONFIRMADO` + stock en EspoCRM) |
| `POST` | `/api/orders/:id/cancel` | Cancela un pedido en cualquier estado salvo `CANCELADO`; devuelve stock si estaba `CONFIRMADO`, lo descuenta si estaba `RECIBIDO` (409 si no alcanza) y conserva el historial |
| `POST` | `/api/orders/:id/receive` | Confirma la recepción total de una compra en `PENDIENTE_RECEPCION`: suma stock en EspoCRM vía API REST y la marca `RECIBIDO` |
| `GET` | `/api/cash/shifts/current` | Turno abierto actual con resumen de ventas (`null` si no hay) |
| `GET` | `/api/cash/shifts` | Historial de turnos de caja |
| `GET` | `/api/cash/shifts/:id` | Detalle de turno con ventas y resumen |
| `POST` | `/api/cash/shifts` | Abre un turno (`{ cashierName, initialAmount }`); si ya hay uno `ABIERTO` responde 409 |
| `POST` | `/api/cash/shifts/:id/close` | Cierra el turno y devuelve el arqueo (`{ finalRealAmount }`): teórico, real y diferencia |
| `POST` | `/api/cash/sales` | Registra una venta (`{ shiftId, items, paymentMethod, paymentDetail }`), valida stock y lo descuenta en `CProduct` vía API REST y en `ProductoCache` |
| `GET` | `/api/cash/sales/:id` | Detalle de venta con ítems y totales para comprobante/reimpresión |
| `POST` | `/api/cash/sales/:id/void` | Anula una venta `COMPLETADA` del turno `ABIERTO` y restituye stock (409 si no aplica) |
| `GET` | `/api/whatsapp/status` | Estado del escuchador de WhatsApp (Baileys) |
| `GET` | `/api/whatsapp/qr` | QR actual como data URL (`null` si no hay QR disponible) |
| `POST` | `/api/whatsapp/start` | Inicia el escuchador (requiere `WHATSAPP_ENABLED=true`) |
| `POST` | `/api/whatsapp/stop` | Detiene el escuchador sin borrar la sesión guardada |
| `GET` | `/api/sync-queue` | Lista trabajos de la cola offline (`?status=PENDIENTE\|PROCESADO\|ERROR`, `?entity=PRODUCTO\|PEDIDO\|VENTA_POS`, `?limit=`) con resumen por estado |
| `POST` | `/api/sync-queue/process` | Fuerza una pasada inmediata del worker sobre trabajos `PENDIENTE` (ignora el backoff) |
| `POST` | `/api/sync-queue/:id/retry` | Reencola un trabajo en `ERROR`/`PENDIENTE` (resetea intentos) e intenta procesarlo al instante |
| `GET` | `/api/reports` | Catálogo de reportes disponibles (`messages`, `sync-status`, `aliases`, `errors`, `suppliers`, `orders`) con título, descripción y caso de uso |
| `GET` | `/api/reports/:report` | Genera un reporte filtrado (`?from=&to=`, búsqueda `?q=`, y según el reporte `?status=`, `?entity=`, `?source=`, `?orderType=`) con columnas, resumen y filas camelCase |
| `GET` | `/api/reports/:report/export?format=xlsx\|csv` | Exporta el reporte filtrado: `.xlsx` real con logo institucional embebido, título, filtros y estilos (acepta `xls` como alias); `.csv` UTF-8 con BOM |
| `GET` | `/api/help/overview` | Estado de WhatsApp, contadores de mensajes, resumen de la cola y alertas activas |
| `GET` | `/api/help/messages?status=&q=&limit=` | Lista mensajes interceptados para documentación y auditoría |
| `GET` | `/api/help/messages/:id` | Detalle de un mensaje y su pedido asociado (mensaje de origen) |
| `GET` | `/api/backups` | Lista los backups disponibles (`id`, `filename`, `sizeBytes`, `createdAt`) |
| `POST` | `/api/backups` | Genera un backup nuevo (ZIP con dump de `sakura_middleware` y `espocrm`, configuración, sesión de WhatsApp y manifiesto) |
| `GET` | `/api/backups/:id/download` | Descarga el ZIP del backup indicado como adjunto (400 ID inválido, 404 inexistente) |
| `POST` | `/api/backups/inspect` | Recibe un ZIP de backup (`application/zip`) y devuelve el resumen validado sin modificar nada |
| `POST` | `/api/backups/restore` | Restaura un backup subido: valida el ZIP, genera un backup de seguridad automático y reemplaza bases, configuración y sesión de WhatsApp |

> **Autenticación obligatoria:** salvo `/api/health` y `/api/auth/*` públicos, todos los endpoints requieren una sesión válida (cookie `httpOnly` `sakura_session` persistida en `SesionUsuario`). Cualquier persona con el enlace puede crear una cuenta desde el login (**Creá una** / `POST /api/auth/register`) y también se pueden crear, editar o desactivar usuarios desde **Configuración → Usuarios** (todos tienen rol `ADMIN`). Cada usuario guarda su perfil y preferencias (`cashierName`, `defaultView`) en `Usuario.preferencias`. `/api/backups` y `/api/users` exigen rol administrador. Los backups contienen credenciales sensibles (`server/.env` y sesión de WhatsApp): guardarlos en un lugar seguro.
>
> **Google OAuth 2.0 / OIDC:** el botón "Continuar con Google" se habilita cuando `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y `GOOGLE_REDIRECT_URI` están definidos en `server/.env` (flujo probado en vivo con credenciales reales de Google Cloud). En Google Cloud Console creá un cliente OAuth de tipo "Aplicación web" con la URI de redirección autorizada `http://localhost:3001/api/auth/google/callback` (o la que configures) y el origen `http://localhost:5173`. Si el email de Google coincide con un usuario local, la cuenta se vincula automáticamente; si no existe, se crea un administrador. En producción usar `AUTH_COOKIE_SECURE=true` con HTTPS. Las credenciales no se versionan: existen solo en `server/.env`.
>
> **Acceso remoto en la nube (sin cuentas en EspoCRM):** los usuarios remotos inician sesión con Google en el middleware y ven el stock desde la vista **Stock** (`/stock`), que lee `ProductoCache` y sincroniza contra EspoCRM del lado del servidor con la API key. No necesitan usuario ni registro en EspoCRM; el CRM puede quedar en la red interna (solo el middleware expone la API pública). Recomendado: publicar frontend y `/api` bajo el mismo dominio HTTPS con un reverse proxy (Nginx/Caddy/Traefik) y `VITE_API_URL=/api`; configurar `CLIENT_URL=https://tu-dominio`, `GOOGLE_REDIRECT_URI=https://tu-dominio/api/auth/google/callback` (y esa misma URI en Google Cloud), `AUTH_COOKIE_SECURE=true` y `ESPOCRM_URL` apuntando a la URL interna de EspoCRM. Express ya usa `trust proxy` para reconocer el HTTPS del proxy.

### Contrato de datos

La API usa **camelCase en inglés**, con los mismos nombres que las entidades de EspoCRM. La base local sigue en español: la traducción vive en `server/src/mappers/apiMappers.js` y el cliente nunca ve nombres de columnas.

```json
// GET /api/contacts
{ "ok": true, "total": 1, "items": [
  { "id": "6b12cb161feb0ef71", "name": "Bodega Los Andes",
    "phoneWA": "5491155550142", "type": "PROVEEDOR",
    "inWhitelist": true, "active": true,
    "lastSyncedAt": "2026-12-15T21:30:57.000Z" }
]}

// GET /api/products
{ "ok": true, "total": 1, "items": [
  { "id": "6b120c56c9161b6fb", "ean13Code": "7791234567890",
    "name": "Malbec Reserva", "salePrice": 12500.5,
    "currentStock": 12, "minStock": 3, "active": true,
    "lastSyncedAt": "2026-12-15T21:30:57.000Z" }
]}
```

La **Caja POS** sigue el mismo contrato: turnos con `id`, `cashierName`, `status` (`ABIERTO`/`CERRADO`), `initialAmount`, `theoreticalFinalAmount`, `realFinalAmount`, `difference` y `summary` (`salesCount`, `voidedCount`, `totalAmount`, `cashTotal`, `byPaymentMethod`); ventas con `id`, `shiftId`, `paymentMethod`, `paymentDetail`, `total`, `status` (`COMPLETADA`/`ANULADA`), `items[]` (`productId`, `productName`, `ean13Code`, `quantity`, `unitPrice`, `bonification`, `subtotal`), `subtotal` y `totalBonification`. Medios de pago: `EFECTIVO`, `TARJETA_DEBITO`, `TARJETA_CREDITO`, `TRANSFERENCIA`, `QR` y `COMBINADO`.

Los valores de enum (`type`: `PROVEEDOR` / `CLIENTE`; estados y medios de pago de la caja) se mantienen en español porque son términos del dominio.

---

## Entidades del CRM

- **CProduct** (`name`, `ean13Code`, `salePrice`, `currentStock`, `minStock`)
- **CContact** (`name`, `phoneWA`, `inWhitelist`, `type` = `PROVEEDOR` | `CLIENTE`)

`CContact.phoneWA` se normaliza y se valida como único mediante el hook `UniquePhoneWA`.

---

## Ramas

| Rama | Uso |
|---|---|
| `main` | Estructura inicial / versiones estables |
| `desarrollo` | Integración de todas las features |
| `feat/<nombre>` | Rama nueva por feature (ej. `feat/ayuda-documentacion`) |
| `fix/<nombre>` | Correcciones puntuales |
| `valen` / `lucas` | Ramas personales históricas; no crear nuevas ramas por usuario |

Flujo recomendado desde 30/12/2026: crear una rama `feat/<feature>` o `fix/<tema>` desde `desarrollo`, hacer commits atómicos, pushear la rama y mergearla en `desarrollo`. No pushear a ramas personales ajenas sin acordarlo.

---

## Estado actual

- **Fase 0 (infraestructura y CRM):** completa.
- **Backend:** Express + MariaDB + sincronización con EspoCRM + servicio y rutas de WhatsApp (`start`/`stop`/`status`/`qr`).
- **Parser informal (Fase 2.2):** `orderParserService.js` (puro) interpreta productos por alias/nombre/EAN-13 y cantidades (dígitos, palabras, docena/media docena) contra `umbral_certeza`; `orderProcessingService.js` persiste `Pedido`/`DetallePedido`/`LogMensaje` en una transacción. Proveedor nítido → `PENDIENTE_RECEPCION`; ambiguo o `CLIENTE` → `REVISION_MANUAL`; sin producto ni cantidad → `IGNORADO`. Alias de prueba con `npm run seed:aliases`.
- **Conciliación (Fase 2.3):** `ConciliationView.jsx` es la sub-pestaña **Conciliación** de la vista **Pedidos** (`/pedidos?tab=conciliacion`; `/conciliacion` redirige ahí). Lista los pedidos `REVISION_MANUAL`, muestra el mensaje original, permite corregir producto/cantidad/notas y aprobar o descartar. Aprobar una compra la pasa a `PENDIENTE_RECEPCION`; aprobar una venta mayorista la confirma y descuenta stock en EspoCRM vía API REST (con reversión si falla); descartar la marca `CANCELADO` conservando el historial.
- **Pedidos en Tránsito (Fase 2.4):** `TransitOrdersView.jsx` es la sub-pestaña **En tránsito** de la misma vista **Pedidos** (`/pedidos?tab=transito`). Lista los pedidos `PENDIENTE_RECEPCION`, muestra el mensaje original y la mercadería con stock actual, y confirma la recepción total. Al confirmar suma las cantidades al stock en EspoCRM vía API REST y en `ProductoCache`, y marca el pedido `RECIBIDO`; si EspoCRM falla, revierte y no cambia el estado. `OrdersView.jsx` concentra las dos sub-pestañas y Sidebar/MobileNav muestran una sola entrada **Pedidos**.
- **Historial de Pedidos (Fase 2.5):** `HistoryView.jsx` en `/historial` lista todos los pedidos con filtros por estado, tipo y búsqueda, muestra el detalle con mensaje original e ítems, permite ajustar ítems/notas con recálculo de total y cancelar cualquier pedido no cancelado. El ajuste de un `CONFIRMADO`/`RECIBIDO` y la cancelación de `CONFIRMADO`/`RECIBIDO` impactan el stock en EspoCRM vía API REST (con validación de stock y reversión si falla).
- **Caja POS (Fase 3):** `CashRegisterView.jsx` en `/caja` (misma SPA, navegación interna): apertura y cierre de turno con arqueo (teórico vs. real), venta rápida por EAN-13 o búsqueda/catálogo (sin escáner), carrito con cantidades y bonificaciones (`MONTO` o `PORCENTAJE` entero 0–100), pagos (`EFECTIVO` con recibido/vuelto, débito, crédito, transferencia, QR y `COMBINADO`), comprobante imprimible, reimpresión y anulación con restitución de stock. La venta impacta `CProduct` por API REST y `ProductoCache`; si EspoCRM falla, la venta o anulación se completa igual y el stock objetivo se encola en `ColaSincronizacion` (`VENTA_POS / ACTUALIZAR_STOCK`) para reintentar en segundo plano.
- **Cola offline (Fase 4):** `ColaSincronizacion` + worker en segundo plano (`syncQueueService.js`) reintentan contra EspoCRM las operaciones que fallaron por caída del CRM. Los pedidos (`applyStockDeltas`) y la Caja (`createSale`/`voidSale`) intentan actualizar stock en EspoCRM y, si falla, encolan `ACTUALIZAR_STOCK` con el stock objetivo absoluto en la misma transacción local: la venta/recepción/ajuste/cancelación/anulación se completa igual y se sincroniza al recuperar conexión. Reintentos con backoff exponencial, `ERROR` tras 8 intentos para reintento manual (`/api/sync-queue/:id/retry`). Contrato de cola camelCase en `apiMappers.toSyncQueueItemDto`.
- **Notificaciones (campana):** las confirmaciones de acciones y cambios (pedidos, caja, stock, perfil, usuarios, backups) ya no aparecen como carteles verdes arriba de cada vista: se registran en una campana en el navbar superior (contador de no leídas y panel desplegable con detalle y hora). Las advertencias técnicas de sistema (WhatsApp esperando vinculación, cola de sincronización, operaciones sin sincronizar con EspoCRM) también se muestran dentro de la campana. Los errores de validación y carga siguen mostrándose junto al formulario o sección correspondiente.
- **Reportes y estadísticas (Fase 4):** `ReportsView.jsx` en `/reportes` con el catálogo dividido en dos tipos: **Escuchador** (los seis reportes actuales) y **Ventas** (sin reportes por ahora, con aviso de próximamente). Incluye seis reportes exportables (auditoría de mensajes, estado de sincronización, alias, log de errores, métricas de proveedores e historial de pedidos), filtros por fecha/estado/tipo/búsqueda, resumen con tarjetas y exportación `.xlsx` real (logo oficial de Sakura embebido como imagen nativa de Excel, encabezado y estilos) o `.csv` (UTF-8 con BOM). El logo se configura con `REPORT_LOGO_PATH` (por defecto `server/assets/logo.png`, PNG horizontal 840×220). La recepción de compras registra `Pedido.fecha_recepcion` para calcular la demora promedio de entrega. **CU-02 a CU-08 completos; CU-01 “Búsqueda de reportes” parcial (pendiente antes de producción).**
- **Ayuda y documentación (Fase 4):** `HelpView.jsx` en `/ayuda` explica qué mensajes interceptó o ignoró el escuchador (con contadores y filtros), permite ver el mensaje de origen de cada pedido y abrir el chat de WhatsApp, incluye la guía paso a paso de vinculación por QR, el switch Activo/Inactivo del escuchador y el detalle de fallas de conexión/sincronización. `SystemAlerts.jsx` muestra notificaciones globales ante fallas de WhatsApp, cola offline con errores/pendientes o servidor caído. Los detalles de pedidos incluyen el enlace “Ver mensaje de origen”.
- **Configuración → Backups (Fase 4):** botón “Configuración” (engranaje) en el pie del Sidebar y `SettingsView.jsx` en `/configuracion`. Permite generar (`POST /api/backups`) y descargar (`GET /api/backups/:id/download`) un ZIP con dump de `sakura_middleware` y `espocrm`, `docker-compose.yml`, `espocrm/config-override.php`, `server/.env`, la sesión de WhatsApp si existe y un `manifest.json` con fecha, tablas, filas y SHA-256. Los ZIP quedan en `server/backups/` (ignorada por Git) e incluyen credenciales sensibles: no compartirlos. **CU-01 y CU-02 completos.**
- **Restaurar backup (mejora adicional):** en la misma vista se elige un ZIP, se valida el manifiesto y se muestra un resumen (fecha, bases, configuración y advertencias) antes de confirmar. Antes de restaurar se genera un backup de seguridad automático; luego se reemplazan `sakura_middleware` y `espocrm`, la configuración y la sesión de WhatsApp incluidas. Al finalizar indica reiniciar el backend y/o los contenedores de EspoCRM según corresponda. **Los backups generados antes del 30/12/2026 (fix de columnas JSON) pueden no restaurar `VentaPOS.detalle_pago`: generar uno nuevo.**
- **Frontend:** las vistas de Fase 2 (WhatsApp, Whitelist, Pedidos —con sub-pestañas Conciliación y En tránsito— e Historial), la Caja POS de Fase 3, Reportes, Ayuda y Configuración de Fase 4 están conectadas a la API real.
- **Autenticación, usuarios y SSO Google (Fase 4):** `LoginView.jsx` (email/contraseña con registro público abierto y cambio entre iniciar sesión / crear cuenta + “Continuar con Google”), `AuthProvider` con guardas en `App.jsx`, avatar y cierre de sesión en el Sidebar, y `SettingsView.jsx` con secciones **Mi perfil** (nombre, nombre de cajero, vista inicial), **Usuarios** (alta, edición, contraseña y activación) y **Backups**. Backend: `authLogic.js` (scrypt, tokens opacos, preferencias, state OAuth, perfil Google), `authService.js`, `authMiddleware.js` (protege `/api` salvo health/auth), rutas `/api/auth/*` y `/api/users`, tablas `Usuario` y `SesionUsuario` (se crean solas al iniciar y están en `schema.sql`). El SSO con Google está operativo y probado con credenciales reales; el botón queda deshabilitado con explicación solo si faltan las variables en `server/.env` (no versionado).
- **Stock remoto (Fase 4 / nube):** `StockView.jsx` en `/stock` (Sidebar/MobileNav) muestra el inventario desde `ProductoCache` con búsqueda por nombre o EAN-13, ordenamiento por columnas con flechas (Producto, Precio, Stock actual y Estado, en ambos sentidos; por defecto Producto A–Z), totales de productos/unidades, alertas de stock bajo y sin stock, última sincronización, edición por producto (botón **Editar**: nombre, EAN-13, precio, stock actual/cantidad y stock mínimo vía `PUT /api/products/:id`), alta de productos (botón **+ Agregar producto** vía `POST /api/products`), eliminación con confirmación (botón **Eliminar** vía `DELETE /api/products/:id`, baja lógica) y botón “Sincronizar con EspoCRM” (`POST /api/products/sync`). Se accede con la sesión del middleware (Google o email/contraseña) desde cualquier lugar; se quitó el enlace directo a EspoCRM del Sidebar para que el usuario no necesite una cuenta en el CRM.
- **CU pendientes para producción (requisito de cátedra, ver auditoría en `Roadmap.txt`):** Reportes CU-01 “Búsqueda de reportes” (parcial). No pasar a producción sin completarlo.
- **Próximo:** avanzar con el despliegue y las pruebas reales de WhatsApp; Reportes CU-01 “Búsqueda de reportes” queda como único punto parcial de la auditoría (no se agregará buscador en el catálogo).

Detalle completo en `Roadmap.txt`.
