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
| **`ventaPOS` / `DetalleVenta`** | `id_venta`, `id_turno`, `fecha_hora`, `medio_pago`, `monto_total`, detalle de ítems | Permite velocidad instantánea en mostrador, anulación/consulta del turno y funciona como **cola offline** (con un flag tipo `sincronizado_crm`) para reintentar el envío a EspoCRM si el servicio está caído. |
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
