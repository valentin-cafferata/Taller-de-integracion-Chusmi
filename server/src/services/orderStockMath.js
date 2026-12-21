/**
 * Cálculo puro del impacto en stock al ajustar los ítems de un pedido.
 *
 * `CONFIRMADO` (venta mayorista) ya descontó stock al aprobarse, así que su
 * contribución es `-cantidad`; `RECIBIDO` (compra a proveedor) ya lo sumó al
 * recibirse, así que su contribución es `+cantidad`. El delta de un ajuste es
 * la diferencia entre la contribución nueva y la vieja por producto.
 *
 * No toca base de datos ni EspoCRM: solo Map<productId, cantidad>.
 */

const STOCK_AFFECTED_STATUSES = new Set(["CONFIRMADO", "RECIBIDO"]);

function stockEffect(estado, quantity) {
  if (estado === "CONFIRMADO") return -quantity;
  if (estado === "RECIBIDO") return quantity;
  return 0;
}

/**
 * Devuelve un Map<productId, deltaStock> con solo los productos cuyo stock
 * cambia. Para estados sin stock involucrado devuelve un Map vacío.
 */
export function computeStockAdjustmentDeltas(estado, oldQuantities, newQuantities) {
  const deltas = new Map();
  if (!STOCK_AFFECTED_STATUSES.has(estado)) return deltas;

  const productIds = new Set([
    ...oldQuantities.keys(),
    ...newQuantities.keys(),
  ]);

  for (const productId of productIds) {
    const oldQuantity = Number(oldQuantities.get(productId)) || 0;
    const newQuantity = Number(newQuantities.get(productId)) || 0;
    const delta =
      stockEffect(estado, newQuantity) - stockEffect(estado, oldQuantity);
    if (delta !== 0) deltas.set(productId, delta);
  }

  return deltas;
}

/**
 * Agrupa cantidades por producto (`items` con `productId` y `quantity`).
 */
export function aggregateQuantities(items = []) {
  const quantities = new Map();
  for (const item of items) {
    const quantity = Number(item.quantity) || 0;
    if (quantity <= 0) continue;
    quantities.set(
      item.productId,
      (quantities.get(item.productId) ?? 0) + quantity
    );
  }
  return quantities;
}
