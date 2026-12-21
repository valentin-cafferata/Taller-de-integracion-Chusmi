import { pool } from './src/database/db.js'
import { processAcceptedMessage } from './src/services/orderProcessingService.js'

const valen = { id_contacto: 'c46a929bed8e4fbdf', tipo: 'PROVEEDOR', nombre: 'Valen' }
const lucas = { id_contacto: 'b59564d181bdba9b8', tipo: 'CLIENTE', nombre: 'Lucas' }
const tag = Date.now()

// 1) Proveedor nítido -> PENDIENTE_RECEPCION (aparece en /pedidos)
await processAcceptedMessage({
  action: 'accepted',
  messageId: `demo-${tag}-1`,
  phone: '5493434298668',
  text: '3 Trapiche Oak Cask Malbec 750 ml',
  contact: valen,
})

// 2) Proveedor ambiguo ("cajas") -> REVISION_MANUAL (aparece en /conciliacion)
await processAcceptedMessage({
  action: 'accepted',
  messageId: `demo-${tag}-2`,
  phone: '5493434298668',
  text: '2 cajas de Trapiche',
  contact: valen,
})

// 3) Cliente -> VENTA_MAYORISTA en REVISION_MANUAL
await processAcceptedMessage({
  action: 'accepted',
  messageId: `demo-${tag}-3`,
  phone: '5493435438852',
  text: '2 Trapiche Oak Cask Malbec 750 ml',
  contact: lucas,
})

await pool.end()
