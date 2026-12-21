# Client — Taller Escuchador Chusmi

Interfaz web de la Vinoteca Sakura. Construida con **React 19 + Vite 8 + Tailwind CSS v4**.

## Requisitos

- Node.js >= 20

## Scripts

```bash
npm ci          # instalar dependencias exactas del lockfile
npm run dev     # servidor de desarrollo (http://localhost:5173)
npm run build   # build de producción en dist/
npm run preview # previsualizar el build
npm run lint    # ESLint
```

## Estructura

```
src/
├── App.jsx                  # Layout y navegación entre vistas
├── main.jsx                 # Punto de entrada
├── index.css                # Tailwind v4 (@import 'tailwindcss')
├── components/
│   ├── Sidebar.jsx          # Navegación lateral + MobileNav
│   ├── Toggle.jsx
│   ├── StatusBadge.jsx
│   ├── ConfirmDialog.jsx
│   └── views/
│       ├── WhatsAppView.jsx
│       ├── WhitelistView.jsx
│       └── PlaceholderView.jsx
└── lib/
    ├── api.js               # Cliente HTTP de la API del backend (contrato camelCase)
    └── validation.js        # Validación de teléfono/tipo (libphonenumber-js)
```

## Variables de entorno

Crear `client/.env` (ignorado por Git) si hace falta cambiarlas:

| Variable | Default | Descripción |
|---|---|---|
| `VITE_ESPOCRM_URL` | `http://localhost:8080` | Link al CRM |
| `VITE_CAJA_POS_URL` | `http://localhost:5174` | Link a la caja POS |

## Estado

La vista de **Whitelist ya está conectada** a la API real: carga con `GET /api/contacts`, guarda el toggle con `PATCH /api/contacts/:id/whitelist` (optimista + rollback), el ABM usa `POST /api/contacts`, `PUT /api/contacts/:id` y `DELETE /api/contacts/:id`, y el botón "Actualizar" corre `POST /api/contacts/sync` y recarga. La vista de **WhatsApp** consume `/api/whatsapp/*` (estado, QR y switch).

```
http://localhost:3001/api/contacts
http://localhost:3001/api/products
http://localhost:3001/api/health
```

En desarrollo, Vite proxea `/api` a `http://localhost:3001` (ver `vite.config.js`), así que el cliente usa rutas relativas.

Pendiente en el cliente:

- **Conciliación** y **Pedidos en tránsito**: siguen como placeholders hasta implementar el parser y los endpoints de pedidos.

### Contrato de la API

La API responde **camelCase en inglés** (los mismos nombres que usa EspoCRM), no los nombres de la base:

```json
{ "id": "6b12cb161feb0ef71", "name": "Bodega Los Andes",
  "phoneWA": "5491155550142", "type": "PROVEEDOR",
  "inWhitelist": true, "active": true,
  "lastSyncedAt": "2026-12-15T21:30:57.000Z" }
```

Los valores de `type` (`PROVEEDOR` / `CLIENTE`) se mantienen en español porque son términos del dominio. El detalle completo del contrato está en el `README.md` de la raíz.

## Notas

- Tailwind v4 se configura con el plugin `@tailwindcss/vite`; no hace falta `tailwind.config.js`.
- La validación de teléfonos usa `libphonenumber-js/mobile`: acepta números móviles en formato internacional (ej. `+5491155550101`) con código de país.
