import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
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

const STATUS_LABELS = {
  REVISION_MANUAL: 'Revisión manual',
  PENDIENTE_RECEPCION: 'Pendiente de recepción',
  CONFIRMADO: 'Confirmado',
  RECIBIDO: 'Recibido',
  CANCELADO: 'Cancelado',
}

const STATUS_STYLES = {
  REVISION_MANUAL: 'border-amber-200 bg-amber-100 text-amber-700',
  PENDIENTE_RECEPCION: 'border-sky-200 bg-sky-100 text-sky-700',
  CONFIRMADO: 'border-violet-200 bg-violet-100 text-violet-700',
  RECIBIDO: 'border-emerald-200 bg-emerald-100 text-emerald-700',
  CANCELADO: 'border-rose-200 bg-rose-100 text-rose-700',
}

const FILTERABLE_STATUSES = [
  'REVISION_MANUAL',
  'PENDIENTE_RECEPCION',
  'CONFIRMADO',
  'RECIBIDO',
  'CANCELADO',
]

const ADJUSTABLE_STATUSES = new Set([
  'REVISION_MANUAL',
  'PENDIENTE_RECEPCION',
  'CONFIRMADO',
  'RECIBIDO',
])

const STOCK_AFFECTED_STATUSES = new Set(['CONFIRMADO', 'RECIBIDO'])

const ADJUST_WARNINGS = {
  REVISION_MANUAL:
    'Ajustar acá recalcula el total con los precios actuales sin mover stock. La aprobación sigue en la Bandeja de Conciliación.',
  PENDIENTE_RECEPCION:
    'Ajustar acá recalcula el total sin mover stock; las cantidades nuevas se aplicarán al confirmar la recepción.',
  CONFIRMADO:
    'Ajustar esta venta confirmada impacta el stock (se sincroniza con EspoCRM; si no responde, queda en cola): más cantidad descuenta stock y menos cantidad lo devuelve. Si no hay stock suficiente, no se guarda.',
  RECIBIDO:
    'Ajustar esta compra recibida impacta el stock (se sincroniza con EspoCRM; si no responde, queda en cola): más cantidad suma stock y menos cantidad lo descuenta. Si no hay stock suficiente para descontar, no se guarda.',
}

const CANCEL_REASON = 'Cancelado desde el Historial.'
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

function buildCancelMessage(order) {
  if (order.status === 'CONFIRMADO') {
    return `¿Cancelar el pedido #${order.id}? Se devolverá al stock la mercadería de esta venta mayorista (se sincroniza con EspoCRM; si no responde, queda en cola) y el pedido quedará CANCELADO.`
  }
  if (order.status === 'RECIBIDO') {
    return `¿Cancelar el pedido #${order.id}? Se descontará del stock la mercadería recibida (se sincroniza con EspoCRM; si no responde, queda en cola) y el pedido quedará CANCELADO. Si no hay stock suficiente, no se cancela.`
  }
  if (order.status === 'PENDIENTE_RECEPCION') {
    return `¿Cancelar el pedido #${order.id}? Pasará a CANCELADO sin mover stock y se conservará el historial.`
  }
  return `¿Descartar el pedido #${order.id}? Se marcará como CANCELADO y se conservará el historial.`
}

function HistoryView() {
  const [orders, setOrders] = useState([])
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [lastRefresh, setLastRefresh] = useState(null)

  const [statusFilter, setStatusFilter] = useState('TODOS')
  const [typeFilter, setTypeFilter] = useState('TODOS')
  const [search, setSearch] = useState('')

  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [editMode, setEditMode] = useState(false)
  const [draft, setDraft] = useState([])
  const [notes, setNotes] = useState('')
  const [detailLoading, setDetailLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false)

  const applyOrders = useCallback((items) => {
    setOrders(items)
    setLastRefresh(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }))
  }, [])

  const refreshOrders = useCallback(async () => {
    applyOrders(await listOrders())
  }, [applyOrders])

  useEffect(() => {
    let active = true

    Promise.all([listOrders(), listProducts()])
      .then(([orderItems, productItems]) => {
        if (!active) return
        applyOrders(orderItems)
        setProducts(productItems)
      })
      .catch((err) => {
        if (active) setError(`No se pudo cargar el historial: ${err.message}`)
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

  const filteredOrders = useMemo(() => {
    const term = search.trim().toLowerCase().replace(/^#/, '')
    return orders.filter((order) => {
      if (statusFilter !== 'TODOS' && order.status !== statusFilter) return false
      if (typeFilter !== 'TODOS' && order.orderType !== typeFilter) return false
      if (!term) return true
      const haystack = [
        String(order.id),
        order.contact?.name ?? '',
        order.contact?.phoneWA ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(term)
    })
  }, [orders, statusFilter, typeFilter, search])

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
    if (refreshing || saving) return
    setRefreshing(true)
    setError('')
    try {
      await refreshOrders()
    } catch (err) {
      setError(`No se pudo actualizar el historial: ${err.message}`)
    } finally {
      setRefreshing(false)
    }
  }

  async function openOrder(id) {
    setSelectedId(id)
    setDetail(null)
    setEditMode(false)
    setDraft([])
    setNotes('')
    setError('')
    setNotice('')
    setConfirmCancelOpen(false)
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
    setEditMode(false)
    setDraft([])
    setNotes('')
    setConfirmCancelOpen(false)
    setError('')
  }

  function startEdit() {
    if (!detail || saving) return
    setEditMode(true)
    setDraft(detail.items.map(toDraftItem))
    setNotes(detail.notes ?? '')
    setError('')
    setNotice('')
  }

  function cancelEdit() {
    if (saving) return
    setEditMode(false)
    setDraft(detail ? detail.items.map(toDraftItem) : [])
    setNotes(detail?.notes ?? '')
    setError('')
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
    setError('Completá producto y cantidad (entero positivo) en todos los ítems antes de guardar.')
    return false
  }

  async function saveAdjustment() {
    if (saving || !detail || !validateDraft()) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const { item } = await updateOrderItems(detail.id, buildItemsPayload(), notes)
      setDetail(item)
      setDraft(item.items.map(toDraftItem))
      setNotes(item.notes ?? '')
      setEditMode(false)
      await refreshOrders()
      setNotice(
        STOCK_AFFECTED_STATUSES.has(item.status)
          ? `Ajuste del pedido #${item.id} guardado y stock actualizado (si EspoCRM no respondía, queda en cola de sincronización).`
          : `Ajuste del pedido #${item.id} guardado.`,
      )
    } catch (err) {
      setError(`No se pudo ajustar el pedido #${detail.id}: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  async function performCancel() {
    if (saving || !detail) return
    const orderId = detail.id
    const statusBefore = detail.status
    setConfirmCancelOpen(false)
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await cancelOrder(orderId, CANCEL_REASON)
      await refreshOrders()
      setSelectedId(null)
      setDetail(null)
      setEditMode(false)
      setDraft([])
      setNotes('')
      setNotice(
        statusBefore === 'CONFIRMADO'
          ? `Pedido #${orderId} cancelado: se devolvió el stock y quedó CANCELADO (si EspoCRM no respondía, queda en cola).`
          : statusBefore === 'RECIBIDO'
            ? `Pedido #${orderId} cancelado: se descontó el stock recibido y quedó CANCELADO (si EspoCRM no respondía, queda en cola).`
            : `Pedido #${orderId} cancelado (CANCELADO). El historial se conserva.`,
      )
    } catch (err) {
      setError(`No se pudo cancelar el pedido #${orderId}: ${err.message}`)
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
              : `${filteredOrders.length} de ${orders.length} ${
                  orders.length === 1 ? 'pedido' : 'pedidos'
                }`}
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

      {notice && selectedId === null && (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-end">
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-44">
          Estado
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          >
            <option value="TODOS">Todos los estados</option>
            {FILTERABLE_STATUSES.map((status) => (
              <option
                key={status}
                value={status}
              >
                {STATUS_LABELS[status] ?? status}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-44">
          Tipo
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          >
            <option value="TODOS">Todos los tipos</option>
            <option value="COMPRA_PROVEEDOR">Compra a proveedor</option>
            <option value="VENTA_MAYORISTA">Venta mayorista</option>
          </select>
        </label>

        <label className="flex flex-[2] flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-56">
          Buscar
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Nº de pedido, contacto o teléfono…"
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
        </label>
      </div>

      {!loading && filteredOrders.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
          {orders.length === 0
            ? 'Todavía no hay pedidos en el historial. Los pedidos aparecen acá desde su creación.'
            : 'No hay pedidos que coincidan con los filtros seleccionados.'}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-3 font-medium">Pedido</th>
                <th className="px-4 py-3 font-medium">Contacto</th>
                <th className="px-4 py-3 font-medium">Tipo</th>
                <th className="px-4 py-3 font-medium">Estado</th>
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
                    colSpan={8}
                    className="px-4 py-10 text-center text-sm text-slate-500"
                  >
                    Cargando historial de pedidos…
                  </td>
                </tr>
              )}

              {!loading &&
                filteredOrders.map((order) => (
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
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_STYLES[order.status] ??
                          'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {STATUS_LABELS[order.status] ?? order.status}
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
                        Ver detalle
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
                  Historial de Pedidos
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  Pedido #{selectedId}
                  {detail ? ` · ${detail.contact?.name ?? 'Sin contacto'}` : ''}
                </h2>
                {detail && (
                  <>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          ORDER_TYPE_STYLES[detail.orderType] ??
                          'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {ORDER_TYPE_LABELS[detail.orderType] ?? detail.orderType}
                      </span>
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_STYLES[detail.status] ??
                          'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {STATUS_LABELS[detail.status] ?? detail.status}
                      </span>
                      <span>·</span>
                      <span className="font-mono">
                        {detail.contact?.phoneWA ? formatPhone(detail.contact.phoneWA) : '—'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      Creado {formatDateTime(detail.createdAt)} · Actualizado{' '}
                      {formatDateTime(detail.updatedAt)}
                    </p>
                  </>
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

                  {!editMode && detail.notes && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                      <span className="font-semibold">Observaciones del pedido:</span>{' '}
                      {detail.notes}
                    </div>
                  )}

                  {!editMode && (
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">Ítems del pedido</h3>
                      <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200">
                        <table className="w-full min-w-120 text-left text-sm">
                          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="px-3 py-2 font-medium">Producto</th>
                              <th className="px-3 py-2 font-medium">Cantidad</th>
                              <th className="px-3 py-2 text-right font-medium">Precio unit.</th>
                              <th className="px-3 py-2 text-right font-medium">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(detail.items ?? []).map((item) => (
                              <tr
                                key={item.id}
                                className="border-t border-slate-100 align-top"
                              >
                                <td className="px-3 py-2">
                                  <p className="font-medium text-slate-800">
                                    {item.productName ??
                                      productById.get(item.productId)?.name ??
                                      'Producto sin asignar'}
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
                                  {formatCurrency(item.unitPrice)}
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-slate-900">
                                  {formatCurrency(item.subtotal)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {editMode && (
                    <>
                      <div>
                        <div className="flex items-center justify-between gap-3">
                          <h3 className="text-sm font-semibold text-slate-900">
                            Ajustar ítems
                          </h3>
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
                            El pedido no tiene ítems. Agregá al menos uno para guardar.
                          </p>
                        )}
                      </div>

                      <label className="block text-sm">
                        <span className="mb-1 block font-medium text-slate-700">
                          Observaciones
                        </span>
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

                      <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        {ADJUST_WARNINGS[detail.status] ??
                          'El ajuste recalcula el total del pedido.'}
                      </p>
                    </>
                  )}

                  {!editMode && (
                    <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <span className="text-slate-500">
                        Total del pedido · {(detail.items ?? []).length}{' '}
                        {(detail.items ?? []).length === 1 ? 'ítem' : 'ítems'}
                      </span>
                      <span className="text-lg font-semibold text-slate-900">
                        {formatCurrency(detail.total)}
                      </span>
                    </div>
                  )}

                  {!editMode && detail.status === 'CANCELADO' && (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                      Este pedido está cancelado. Se conservan sus ítems, el mensaje original y las
                      observaciones como historial.
                    </p>
                  )}
                </>
              )}
            </div>

            {!detailLoading && detail && (
              <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                {editMode ? (
                  <>
                    <span className="text-xs text-slate-400">
                      {detail.status === 'CONFIRMADO' || detail.status === 'RECIBIDO'
                        ? 'Al guardar se actualiza el stock (sincronizado con EspoCRM; si está caído, queda en cola).'
                        : 'Sin movimiento de stock.'}
                    </span>
                    <div className="flex flex-col-reverse gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={cancelEdit}
                        disabled={saving}
                        className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:border-slate-400 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                      >
                        Volver sin guardar
                      </button>
                      <button
                        type="button"
                        onClick={saveAdjustment}
                        disabled={saving || !draftValid}
                        className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
                      >
                        {saving ? 'Guardando…' : 'Guardar ajuste'}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    {detail.status !== 'CANCELADO' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setError('')
                          setConfirmCancelOpen(true)
                        }}
                        disabled={saving}
                        className="cursor-pointer rounded-lg border border-rose-200 bg-white px-4 py-2 text-sm font-medium text-rose-600 transition enabled:hover:border-rose-300 enabled:hover:bg-rose-50 enabled:hover:text-rose-800 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                      >
                        Cancelar pedido
                      </button>
                    ) : (
                      <span />
                    )}
                    <div className="flex flex-col-reverse gap-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={closeModal}
                        disabled={saving}
                        className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:border-slate-400 enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                      >
                        Cerrar
                      </button>
                      {ADJUSTABLE_STATUSES.has(detail.status) && (
                        <button
                          type="button"
                          onClick={startEdit}
                          disabled={saving}
                          className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
                        >
                          Ajustar ítems
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {confirmCancelOpen && detail && (
        <ConfirmDialog
          danger
          title="Cancelar pedido"
          message={buildCancelMessage(detail)}
          confirmLabel={saving ? 'Cancelando…' : 'Sí, cancelar'}
          cancelLabel="Volver"
          disabled={saving}
          onCancel={() => {
            if (!saving) setConfirmCancelOpen(false)
          }}
          onConfirm={performCancel}
        />
      )}
    </section>
  )
}

export default HistoryView
