import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  approveOrder,
  cancelOrder,
  getOrder,
  listOrders,
  listProducts,
  updateOrderItems,
} from '../../lib/api.js'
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

const CANCEL_REASON = 'Descartado desde la Bandeja de Conciliación.'
const MAX_ITEMS = 100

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

function newKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
}

function parseQuantity(value) {
  const text = String(value ?? '').trim()
  if (!/^\d+$/.test(text)) return null
  const quantity = Number(text)
  return Number.isInteger(quantity) && quantity > 0 ? quantity : null
}

function toDraftItem(item) {
  return {
    key: newKey(),
    productId: item.productId ?? '',
    quantity: item.quantity === null || item.quantity === undefined ? '' : String(item.quantity),
    detectedText: item.detectedText ?? '',
  }
}

function ConciliationView() {
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [lastRefresh, setLastRefresh] = useState(null)

  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [draft, setDraft] = useState([])
  const [notes, setNotes] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmAction, setConfirmAction] = useState(null)

  const applyOrders = useCallback((items) => {
    setOrders(items)
    setLastRefresh(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }))
  }, [])

  const refreshOrders = useCallback(async () => {
    applyOrders(await listOrders('REVISION_MANUAL'))
  }, [applyOrders])

  useEffect(() => {
    let active = true

    Promise.all([listOrders('REVISION_MANUAL'), listProducts()])
      .then(([orderItems, productItems]) => {
        if (!active) return
        applyOrders(orderItems)
        setProducts(productItems)
      })
      .catch((err) => {
        if (active) setError(`No se pudo cargar la bandeja: ${err.message}`)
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

  const draftValid = useMemo(
    () =>
      draft.length > 0 &&
      draft.every((item) => item.productId !== '' && parseQuantity(item.quantity) !== null),
    [draft],
  )

  const draftTotal = useMemo(
    () =>
      draft.reduce((accumulator, item) => {
        const product = productById.get(item.productId)
        const quantity = parseQuantity(item.quantity)
        if (!product || quantity === null) return accumulator
        return accumulator + (Number(product.salePrice) || 0) * quantity
      }, 0),
    [draft, productById],
  )

  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    setError('')
    try {
      await refreshOrders()
    } catch (err) {
      setError(`No se pudo actualizar la bandeja: ${err.message}`)
    } finally {
      setRefreshing(false)
    }
  }

  async function openOrder(id) {
    setSelectedId(id)
    setDetail(null)
    setDraft([])
    setNotes('')
    setError('')
    setNotice('')
    setConfirmAction(null)
    setDetailLoading(true)

    try {
      const item = await getOrder(id)
      setDetail(item)
      setDraft(item.items.map(toDraftItem))
      setNotes(item.notes ?? '')
    } catch (err) {
      setError(`No se pudo abrir el pedido #${id}: ${err.message}`)
      setSelectedId(null)
    } finally {
      setDetailLoading(false)
    }
  }

  function closeModal() {
    if (saving) return
    setSelectedId(null)
    setDetail(null)
    setDraft([])
    setNotes('')
    setConfirmAction(null)
  }

  function addDraftItem() {
    if (draft.length >= MAX_ITEMS) return
    setDraft((prev) => [
      ...prev,
      { key: newKey(), productId: '', quantity: '1', detectedText: '' },
    ])
    setError('')
  }

  function removeDraftItem(key) {
    setDraft((prev) => (prev.length <= 1 ? prev : prev.filter((item) => item.key !== key)))
    setError('')
  }

  function updateDraftItem(key, field, value) {
    setDraft((prev) =>
      prev.map((item) => (item.key === key ? { ...item, [field]: value } : item)),
    )
    setError('')
  }

  function buildItemsPayload() {
    return draft.map((item) => ({
      productId: item.productId,
      quantity: parseQuantity(item.quantity),
      detectedText: item.detectedText || undefined,
    }))
  }

  function validateDraft() {
    if (draftValid) return true
    setError('Completá producto y cantidad (entero positivo) en todos los ítems antes de continuar.')
    return false
  }

  async function saveChanges() {
    if (saving || !validateDraft()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { item } = await updateOrderItems(selectedId, buildItemsPayload(), notes)
      setDetail(item)
      setDraft(item.items.map(toDraftItem))
      setNotes(item.notes ?? '')
      await refreshOrders()
      setNotice(`Cambios del pedido #${item.id} guardados.`)
    } catch (err) {
      setError(`No se pudo guardar el pedido #${selectedId}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function performApprove() {
    if (saving) return
    setConfirmAction(null)
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { item } = await approveOrder(selectedId, buildItemsPayload())
      await refreshOrders()
      setSelectedId(null)
      setDetail(null)
      setDraft([])
      setNotes('')
      setNotice(
        item.orderType === 'VENTA_MAYORISTA'
          ? `Pedido #${item.id} aprobado: venta mayorista CONFIRMADA y stock actualizado (si EspoCRM no respondía, queda en cola de sincronización).`
          : `Pedido #${item.id} aprobado: pasó a Pedidos en Tránsito (PENDIENTE_RECEPCION).`,
      )
    } catch (err) {
      setError(`No se pudo aprobar el pedido #${selectedId}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function performCancel() {
    if (saving) return
    setConfirmAction(null)
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { item } = await cancelOrder(selectedId, CANCEL_REASON)
      await refreshOrders()
      setSelectedId(null)
      setDetail(null)
      setDraft([])
      setNotes('')
      setNotice(`Pedido #${item.id} descartado (CANCELADO). El historial se conserva.`)
    } catch (err) {
      setError(`No se pudo descartar el pedido #${selectedId}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <span>
            {loading
              ? 'Cargando…'
              : `${orders.length} ${orders.length === 1 ? 'pedido' : 'pedidos'} en revisión manual`}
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
          disabled={refreshing || saving}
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

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-160 text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Pedido</th>
              <th className="px-4 py-3 font-medium">Contacto</th>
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
                  Cargando pedidos en revisión manual…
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
                      disabled={saving}
                      className="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium text-violet-600 transition enabled:hover:bg-violet-50 enabled:hover:text-violet-800 disabled:cursor-not-allowed disabled:text-violet-300"
                    >
                      Revisar
                    </button>
                  </td>
                </tr>
              ))}

            {!loading && orders.length === 0 && (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-10 text-center text-sm text-slate-500"
                >
                  No hay pedidos en revisión manual. Cuando un mensaje de WhatsApp sea ambiguo o
                  una venta mayorista de un cliente, va a aparecer acá para conciliar.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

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
                  Bandeja de Conciliación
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
                disabled={saving}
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
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-slate-900">Ítems a conciliar</h3>
                      <button
                        type="button"
                        onClick={addDraftItem}
                        disabled={saving || draft.length >= MAX_ITEMS}
                        className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition enabled:hover:border-slate-400 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                      >
                        + Agregar ítem
                      </button>
                    </div>

                    <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full min-w-140 text-left text-sm">
                        <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">Producto</th>
                            <th className="w-24 px-3 py-2 font-medium">Cantidad</th>
                            <th className="px-3 py-2 font-medium">Detectado</th>
                            <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                            <th className="px-3 py-2" />
                          </tr>
                        </thead>
                        <tbody>
                          {draft.map((item) => {
                            const product = productById.get(item.productId)
                            const quantity = parseQuantity(item.quantity)
                            const subtotal =
                              product && quantity !== null
                                ? (Number(product.salePrice) || 0) * quantity
                                : 0

                            return (
                              <tr
                                key={item.key}
                                className="border-t border-slate-100 align-top"
                              >
                                <td className="px-3 py-2">
                                  <select
                                    value={item.productId}
                                    onChange={(event) =>
                                      updateDraftItem(item.key, 'productId', event.target.value)
                                    }
                                    disabled={saving}
                                    aria-label="Producto del ítem"
                                    className={`w-full min-w-52 rounded-lg border bg-white px-2 py-1.5 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 ${
                                      item.productId
                                        ? 'border-slate-300 text-slate-800'
                                        : 'border-rose-300 text-slate-500'
                                    }`}
                                  >
                                    <option value="">Seleccioná un producto…</option>
                                    {item.productId && !productById.has(item.productId) && (
                                      <option value={item.productId}>
                                        Producto no disponible
                                      </option>
                                    )}
                                    {products.map((option) => (
                                      <option
                                        key={option.id}
                                        value={option.id}
                                      >
                                        {option.name} · stock {option.currentStock ?? 0}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={item.quantity}
                                    onChange={(event) =>
                                      updateDraftItem(item.key, 'quantity', event.target.value)
                                    }
                                    disabled={saving}
                                    aria-label="Cantidad"
                                    className={`w-20 rounded-lg border px-2 py-1.5 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50 ${
                                      quantity !== null
                                        ? 'border-slate-300 text-slate-800'
                                        : 'border-rose-300 text-slate-500'
                                    }`}
                                  />
                                </td>
                                <td className="px-3 py-2 text-xs text-slate-500">
                                  <p className="max-w-48 break-words">
                                    {item.detectedText || '—'}
                                  </p>
                                  {product && (
                                    <p className="mt-0.5 text-slate-400">
                                      {formatCurrency(product.salePrice)} c/u
                                    </p>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-slate-900">
                                  {formatCurrency(subtotal)}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => removeDraftItem(item.key)}
                                    disabled={saving || draft.length <= 1}
                                    className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 enabled:hover:text-rose-800 disabled:cursor-not-allowed disabled:text-rose-300"
                                  >
                                    Quitar
                                  </button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>

                    {draft.length === 0 && (
                      <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                        El pedido no tiene ítems. Agregá al menos uno para poder aprobarlo.
                      </p>
                    )}
                  </div>

                  <label className="block text-sm">
                    <span className="mb-1 block font-medium text-slate-700">Observaciones</span>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={notes}
                      onChange={(event) => {
                        setNotes(event.target.value)
                        setError('')
                      }}
                      disabled={saving}
                      placeholder="Notas para el pedido (opcional)…"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                    />
                  </label>

                  <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-slate-500">
                      Total recalculado con precios actuales
                    </span>
                    <span className="text-lg font-semibold text-slate-900">
                      {formatCurrency(draftTotal)}
                    </span>
                  </div>

                  {detail.orderType === 'VENTA_MAYORISTA' && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Al aprobar esta venta mayorista se descuenta el stock y el pedido queda
                      CONFIRMADO. Se sincroniza con EspoCRM (vía API REST); si no responde, la
                      sincronización queda en cola y se reintenta automáticamente. Si no hay stock
                      suficiente, no se aprueba.
                    </p>
                  )}
                  {detail.orderType === 'COMPRA_PROVEEDOR' && (
                    <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                      Al aprobar esta compra a proveedor el pedido pasa a Pedidos en Tránsito
                      (PENDIENTE_RECEPCION). El stock se impacta al confirmar la recepción.
                    </p>
                  )}

                  {notice && (
                    <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                      {notice}
                    </p>
                  )}

                  {error && (
                    <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
                      {error}
                    </p>
                  )}
                </>
              )}
            </div>

            {!detailLoading && detail && (
              <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  onClick={() => setConfirmAction('cancel')}
                  disabled={saving}
                  className="cursor-pointer rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-600 transition enabled:hover:border-rose-300 enabled:hover:bg-rose-50 enabled:hover:text-rose-800 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                >
                  Descartar pedido
                </button>
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={saveChanges}
                    disabled={saving || !draftValid}
                    className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:border-slate-400 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                  >
                    {saving ? 'Guardando…' : 'Guardar cambios'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!validateDraft()) return
                      setConfirmAction('approve')
                    }}
                    disabled={saving || !draftValid}
                    className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
                  >
                    Aprobar pedido
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {confirmAction === 'approve' && detail && (
        <ConfirmDialog
          title="Aprobar pedido"
          message={
            detail.orderType === 'VENTA_MAYORISTA'
              ? `¿Aprobar el pedido #${detail.id}? Se confirmará la venta mayorista y se descontará stock por ${formatCurrency(draftTotal)} (se sincroniza con EspoCRM; si está caído, queda en cola).`
              : `¿Aprobar el pedido #${detail.id}? Pasará a Pedidos en Tránsito (PENDIENTE_RECEPCION).`
          }
          confirmLabel={saving ? 'Aprobando…' : 'Sí, aprobar'}
          cancelLabel="Cancelar"
          disabled={saving}
          onCancel={() => {
            if (!saving) setConfirmAction(null)
          }}
          onConfirm={performApprove}
        />
      )}

      {confirmAction === 'cancel' && detail && (
        <ConfirmDialog
          danger
          title="Descartar pedido"
          message={`¿Descartar el pedido #${detail.id}? Se marcará como CANCELADO y se conservará el mensaje original en el historial.`}
          confirmLabel={saving ? 'Descartando…' : 'Sí, descartar'}
          cancelLabel="Cancelar"
          disabled={saving}
          onCancel={() => {
            if (!saving) setConfirmAction(null)
          }}
          onConfirm={performCancel}
        />
      )}
    </section>
  )
}

export default ConciliationView
