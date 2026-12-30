import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { getOrder, listOrders, listProducts, receiveOrder } from '../../lib/api.js'
import { formatPhone } from '../../lib/validation.js'
import ConfirmDialog from '../ConfirmDialog.jsx'

const ORDER_TYPE_LABELS = {
  COMPRA_PROVEEDOR: 'Compra a proveedor',
  VENTA_MAYORISTA: 'Venta mayorista',
}

const ORDER_TYPE_STYLES = {
  COMPRA_PROVEEDOR: 'border-sky-200 bg-sky-100 text-sky-700',
  VENTA_MAYORISTA: 'border-fuchsia-200 bg-fuchsia-100 text-fuchsia-700',
}

const currencyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 2,
})

function formatCurrency(value) {
  return currencyFormatter.format(Number(value) || 0)
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

function TransitOrdersView() {
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [lastRefresh, setLastRefresh] = useState(null)

  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [receiving, setReceiving] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const applyOrders = useCallback((items) => {
    setOrders(items)
    setLastRefresh(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }))
  }, [])

  const refreshOrders = useCallback(async () => {
    applyOrders(await listOrders('PENDIENTE_RECEPCION'))
  }, [applyOrders])

  useEffect(() => {
    let active = true

    Promise.all([listOrders('PENDIENTE_RECEPCION'), listProducts()])
      .then(([orderItems, productItems]) => {
        if (!active) return
        applyOrders(orderItems)
        setProducts(productItems)
      })
      .catch((err) => {
        if (active) setError(`No se pudieron cargar los pedidos en tránsito: ${err.message}`)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [applyOrders])

  const productById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  )

  const totalUnits = useMemo(
    () =>
      (detail?.items ?? []).reduce(
        (accumulator, item) => accumulator + (Number(item.quantity) || 0),
        0,
      ),
    [detail],
  )

  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    setError('')
    try {
      await refreshOrders()
    } catch (err) {
      setError(`No se pudo actualizar la lista: ${err.message}`)
    } finally {
      setRefreshing(false)
    }
  }

  async function openOrder(id) {
    setSelectedId(id)
    setDetail(null)
    setError('')
    setNotice('')
    setConfirmOpen(false)
    setDetailLoading(true)

    try {
      const item = await getOrder(id)
      setDetail(item)
    } catch (err) {
      setError(`No se pudo abrir el pedido #${id}: ${err.message}`)
      setSelectedId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  function closeModal() {
    if (receiving) return
    setSelectedId(null)
    setDetail(null)
    setConfirmOpen(false)
  }

  async function performReceive() {
    if (receiving) return
    setConfirmOpen(false)
    setReceiving(true)
    setError('')
    setNotice('')
    try {
      const { item } = await receiveOrder(selectedId)
      await refreshOrders()
      setSelectedId(null)
      setDetail(null)
      setNotice(
        `Pedido #${item.id} recibido: el pedido quedó RECIBIDO y el stock se actualizó (si EspoCRM no respondía, queda en cola de sincronización).`,
      )
    } catch (err) {
      setError(`No se pudo confirmar la recepción del pedido #${selectedId}: ${err.message}`)
    } finally {
      setReceiving(false)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <span>
            {loading
              ? 'Cargando…'
              : `${orders.length} ${
                  orders.length === 1 ? 'pedido pendiente' : 'pedidos pendientes'
                } de recepción`}
          </span>
          {lastRefresh && (
            <>
              <span className="text-slate-300">·</span>
              <span>Última actualización {lastRefresh}</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing || receiving}
          className="cursor-pointer self-start rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80 sm:self-auto"
        >
          {refreshing ? 'Actualizando…' : 'Actualizar'}
        </button>
      </div>

      {error && selectedId === null && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      {notice && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {notice}
        </p>
      )}

      {!loading && orders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
          No hay pedidos pendientes de recepción. Las compras a proveedor aprobadas en la Bandeja
          de Conciliación aparecen acá hasta confirmar su recepción.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-160 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Pedido</th>
                <th className="px-4 py-3 font-medium">Proveedor</th>
                <th className="px-4 py-3 font-medium">Tipo</th>
                <th className="px-4 py-3 font-medium">Ítems</th>
                <th className="px-4 py-3 font-medium">Total</th>
                <th className="px-4 py-3 font-medium">Creado</th>
                <th className="px-4 py-3 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-10 text-center text-sm text-slate-500"
                  >
                    Cargando pedidos pendientes de recepción…
                  </td>
                </tr>
              )}

              {!loading &&
                orders.map((order) => (
                  <tr
                    key={order.id}
                    className="border-t border-slate-100 hover:bg-slate-50"
                  >
                    <td className="px-4 py-3 font-medium text-slate-900">#{order.id}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">
                        {order.contact?.name ?? 'Sin contacto'}
                      </p>
                      <p className="font-mono text-xs text-slate-500">
                        {order.contact?.phoneWA ? formatPhone(order.contact.phoneWA) : '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          ORDER_TYPE_STYLES[order.orderType] ??
                          'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {ORDER_TYPE_LABELS[order.orderType] ?? order.orderType}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{order.itemsCount}</td>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {formatCurrency(order.total)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(order.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => openOrder(order.id)}
                        disabled={receiving}
                        className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium text-violet-600 transition enabled:hover:bg-violet-50 enabled:hover:text-violet-800 disabled:cursor-not-allowed disabled:text-violet-300"
                      >
                        Revisar
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {selectedId !== null && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div className="my-4 w-full max-w-3xl rounded-xl bg-white shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">
                  Pedidos en Tránsito
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  Pedido #{selectedId}
                  {detail ? ` · ${detail.contact?.name ?? 'Sin contacto'}` : ''}
                </h2>
                {detail && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span
                      className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                        ORDER_TYPE_STYLES[detail.orderType] ??
                        'border-slate-200 bg-slate-100 text-slate-600'
                      }`}
                    >
                      {ORDER_TYPE_LABELS[detail.orderType] ?? detail.orderType}
                    </span>
                    <span>·</span>
                    <span>{formatDateTime(detail.createdAt)}</span>
                    <span>·</span>
                    <span className="font-mono">
                      {detail.contact?.phoneWA ? formatPhone(detail.contact.phoneWA) : '—'}
                    </span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={receiving}
                className="cursor-pointer rounded p-1 text-slate-400 transition enabled:hover:bg-slate-100 enabled:hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4 px-6 py-5">
              {detailLoading && (
                <p className="py-10 text-center text-sm text-slate-500">Cargando pedido…</p>
              )}

              {!detailLoading && detail && (
                <>
                  {detail.message && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Mensaje original de WhatsApp
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                        {detail.message.rawText}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {detail.message.detail && (
                          <p className="text-xs text-amber-700">{detail.message.detail}</p>
                        )}
                        {detail.message.id && (
                          <Link
                            to={`/ayuda/?mensaje=${encodeURIComponent(detail.message.id)}`}
                            className="text-xs font-medium text-violet-700 underline-offset-2 hover:underline"
                          >
                            Ver mensaje de origen →
                          </Link>
                        )}
                      </div>
                    </div>
                  )}

                  {detail.notes && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                      <span className="font-semibold">Observaciones del pedido:</span>{' '}
                      {detail.notes}
                    </div>
                  )}

                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Mercadería a recepcionar
                    </h3>
                    <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full min-w-140 text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">Producto</th>
                            <th className="px-3 py-2 font-medium">Cantidad</th>
                            <th className="px-3 py-2 text-right font-medium">Stock actual</th>
                            <th className="px-3 py-2 text-right font-medium">Precio unit.</th>
                            <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(detail.items ?? []).map((item) => {
                            const product = productById.get(item.productId)
                            return (
                              <tr
                                key={item.id}
                                className="border-t border-slate-100 align-top"
                              >
                                <td className="px-3 py-2">
                                  <p className="font-medium text-slate-800">
                                    {item.productName ?? product?.name ?? 'Producto sin asignar'}
                                  </p>
                                  {item.detectedText && (
                                    <p className="mt-0.5 max-w-64 break-words text-xs text-slate-500">
                                      Detectado: {item.detectedText}
                                    </p>
                                  )}
                                </td>
                                <td className="px-3 py-2 font-medium text-slate-900">
                                  {item.quantity}
                                </td>
                                <td className="px-3 py-2 text-right text-slate-600">
                                  {product ? (product.currentStock ?? 0) : '—'}
                                </td>
                                <td className="px-3 py-2 text-right text-slate-600">
                                  {formatCurrency(item.unitPrice)}
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-slate-900">
                                  {formatCurrency(item.subtotal)}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-slate-500">
                      Total del pedido · {totalUnits} {totalUnits === 1 ? 'unidad' : 'unidades'}
                    </span>
                    <span className="text-lg font-semibold text-slate-900">
                      {formatCurrency(detail.total)}
                    </span>
                  </div>

                  <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                    Al confirmar la recepción se suma la mercadería al stock y el pedido queda
                    RECIBIDO. Se sincroniza con EspoCRM (vía API REST); si no responde, la
                    sincronización queda en cola y se reintenta automáticamente.
                  </p>

                  {error && (
                    <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
                      {error}
                    </p>
                  )}
                </>
              )}
            </div>

            {!detailLoading && detail && (
              <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-end">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={receiving}
                  className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:border-slate-400 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError('')
                    setConfirmOpen(true)
                  }}
                  disabled={receiving || (detail.items ?? []).length === 0}
                  className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
                >
                  {receiving ? 'Confirmando…' : 'Confirmar recepción'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {confirmOpen && detail && (
        <ConfirmDialog
          title="Confirmar recepción"
          message={`¿Confirmar la recepción del pedido #${detail.id}? Se sumarán ${totalUnits} ${
            totalUnits === 1 ? 'unidad' : 'unidades'
          } al stock y el pedido quedará RECIBIDO (se sincroniza con EspoCRM; si está caído, queda en cola).`}
          confirmLabel={receiving ? 'Confirmando…' : 'Sí, recibir'}
          cancelLabel="Cancelar"
          disabled={receiving}
          onCancel={() => {
            if (!receiving) setConfirmOpen(false)
          }}
          onConfirm={performReceive}
        />
      )}
    </section>
  )
}

export default TransitOrdersView
