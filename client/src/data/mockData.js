// Datos mock con el mismo contrato que la API (`GET /api/contacts`):
// `id`, `name`, `phoneWA`, `type`, `inWhitelist`. `phoneWA` va solo con dígitos,
// igual que lo devuelve el backend.
export const mockContacts = [
  {
    id: 1,
    name: 'Distribuidora Norte',
    phoneWA: '5491155550101',
    type: 'PROVEEDOR',
    inWhitelist: true,
  },
  {
    id: 2,
    name: 'Bodega Los Andes',
    phoneWA: '5492615550142',
    type: 'PROVEEDOR',
    inWhitelist: false,
  },
  {
    id: 3,
    name: 'María González',
    phoneWA: '5491155550102',
    type: 'CLIENTE',
    inWhitelist: true,
  },
  {
    id: 4,
    name: 'Almacén El Sol',
    phoneWA: '5491155550103',
    type: 'CLIENTE',
    inWhitelist: true,
  },
  {
    id: 5,
    name: 'Julián Pérez',
    phoneWA: '5491155550104',
    type: 'CLIENTE',
    inWhitelist: false,
  },
]
