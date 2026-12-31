import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createProduct,
  deleteProduct,
  listProducts,
  syncProducts,
  updateProduct,
} from '../../lib/api.js'
import { isValidEan13, normalizeEan13Code } from '../../lib/ean13.js'
import { useNotifications } from '../../lib/notificationsContext.js'
import ConfirmDialog from '../ConfirmDialog.jsx'

const DEFAULT_SORT = { key: 'name', direction: 'asc' }
const SORTABLE_COLUMNS = {
  name: 'Producto',
  price: 'Precio',
  stock: 'Stock actual',
  status: 'Estado',
}
const productNameCollator = new Intl.Collator('es', { sensitivity: 'base' })

function compareProductNames(a, b) {
  return (
    productNameCollator.compare(String(a.name ?? ''), String(b.name ?? '')) ||
    String(a.id ?? '').localeCompare(String(b.id ?? ''))
  )
}

function stockStatusRank(product) {
  const stock = Number(product.currentStock) || 0
  const min = Number(product.minStock) || 0
  if (stock <= 0) return 2
  if (stock <= min) return 1
  return 0
}

function sortProducts(items, sort = DEFAULT_SORT) {
  const factor = sort.direction === 'desc' ? -1 : 1
  return [...items].sort((a, b) => {
    let result = 0
    if (sort.key === 'name') {
      result = productNameCollator.compare(
        String(a.name ?? ''),
        String(b.name ?? ''),
      )
    } else if (sort.key === 'price') {
      result = (Number(a.salePrice) || 0) - (Number(b.salePrice) || 0)
    } else if (sort.key === 'stock') {
      result = (Number(a.currentStock) || 0) - (Number(b.currentStock) || 0)
    } else if (sort.key === 'status') {
      result = stockStatusRank(a) - stockStatusRank(b)
    }
    if (result !== 0) return result * factor
    return compareProductNames(a, b)
  })
}

function sortDirectionLabel(key, direction) {
  if (key === 'name') return direction === 'asc' ? 'A a Z' : 'Z a A'
  if (key === 'status') {
    return direction === 'asc' ? 'disponible primero' : 'sin stock primero'
  }
  return direction === 'asc' ? 'menor a mayor' : 'mayor a menor'
}

function SortableTh({ sortKey, label, align = 'left', sort, onToggle }) {
  const active = sort.key === sortKey
  const direction = active ? sort.direction : null
  const nextDirection = active && sort.direction === 'asc' ? 'desc' : 'asc'
  const nextLabel = sortDirectionLabel(sortKey, nextDirection)
  const ariaSort = active
    ? sort.direction === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none'

  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`px-3 py-2 ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      <button
        type="button"
        onClick={() => onToggle(sortKey)}
        title={`Ordenar por ${label.toLowerCase()}: ${nextLabel}`}
        aria-label={`Ordenar por ${label.toLowerCase()}: ${nextLabel}`}
        className={`inline-flex cursor-pointer items-center gap-1 rounded-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
          active ? 'text-violet-700' : 'hover:text-slate-700'
        }`}
      >
        <span>{label}</span>
        <SortIcon direction={direction} />
      </button>
    </th>
  )
}

function SortIcon({ direction }) {
  if (direction === 'asc') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0"
      >
        <path d="m5 12.5 5-5 5 5" />
      </svg>
    )
  }
  if (direction === 'desc') {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0"
      >
        <path d="m5 7.5 5 5 5-5" />
      </svg>
    )
  }
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="h-3.5 w-3.5 shrink-0"
    >
      <path d="m6 7.5 4-4 4 4" />
      <path d="m6 12.5 4 4 4-4" />
    </svg>
  )
}

function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function formatCurrency(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return number.toLocaleString('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 2,
  })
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

function stockBadge(product) {
  const stock = Number(product.currentStock) || 0
  const min = Number(product.minStock) || 0
  if (stock <= 0) {
    return {
      label: 'Sin stock',
      className: 'bg-rose-50 text-rose-700 ring-rose-200',
    }
  }
  if (stock <= min) {
    return {
      label: 'Stock bajo',
      className: 'bg-amber-50 text-amber-800 ring-amber-200',
    }
  }
  return {
    label: 'Disponible',
    className: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  }
}

function StockView() {
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState(DEFAULT_SORT)
  const { notify } = useNotifications()
  const [editTarget, setEditTarget] = useState(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleting, setDeleting] = useState(false)

  const loadProducts = useCallback(async () => {
    try {
      const items = await listProducts()
      setProducts(items)
      setError('')
      return items
    } catch (err) {
      setError(err?.message || 'No se pudieron cargar los productos.')
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    listProducts()
      .then((items) => {
        if (!active) return
        setProducts(items)
        setError('')
      })
      .catch((err) => {
        if (active) setError(err?.message || 'No se pudieron cargar los productos.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function handleRefresh() {
    if (refreshing || syncing) return
    setRefreshing(true)
    await loadProducts()
    setRefreshing(false)
  }

  async function handleSync() {
    if (syncing || refreshing) return
    setSyncing(true)
    try {
      const result = await syncProducts()
      await loadProducts()
      const synced = Number(result?.synced ?? 0)
      const skipped = Array.isArray(result?.skipped) ? result.skipped.length : 0
      notify({
        type: 'success',
        title: 'Stock sincronizado',
        message:
          skipped > 0
            ? `Stock actualizado desde EspoCRM: ${synced} productos (${skipped} omitidos).`
            : `Stock actualizado desde EspoCRM: ${synced} productos.`,
      })
    } catch (err) {
      notify({
        type: 'error',
        title: 'No se pudo sincronizar',
        message:
          err?.message ||
          'No se pudo sincronizar con EspoCRM. Se muestra la última copia local.',
      })
    } finally {
      setSyncing(false)
    }
  }

  async function saveProduct(form) {
    const payload = {
      name: form.name.trim(),
      ean13Code: normalizeEan13Code(form.ean13Code),
      salePrice: Number(form.salePrice),
      currentStock: Number(form.currentStock),
      minStock: Number(form.minStock),
    }

    if (form.id) {
      const { item, queued } = await updateProduct(form.id, payload)
      setProducts((prev) =>
        sortProducts(
          prev.map((product) => (product.id === item.id ? item : product)),
        ),
      )
      notify({
        type: 'success',
        title: 'Producto actualizado',
        message: queued
          ? 'Cambios guardados localmente. EspoCRM no respondió; se sincronizarán automáticamente.'
          : 'Producto actualizado y sincronizado con EspoCRM.',
      })
      return
    }

    const item = await createProduct(payload)
    setProducts((prev) => sortProducts([...prev, item]))
    setQuery('')
    notify({
      type: 'success',
      title: 'Producto agregado',
      message: 'Producto agregado y sincronizado con EspoCRM.',
    })
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return
    setDeleting(true)
    try {
      await deleteProduct(deleteTarget.id)
      setProducts((prev) => prev.filter((product) => product.id !== deleteTarget.id))
      notify({
        type: 'success',
        title: 'Producto eliminado',
        message: `Producto “${deleteTarget.name}” eliminado.`,
      })
      setDeleteTarget(null)
    } catch (err) {
      notify({
        type: 'error',
        title: 'No se pudo eliminar el producto',
        message: err?.message || 'No se pudo eliminar el producto.',
      })
      setDeleteTarget(null)
    } finally {
      setDeleting(false)
    }
  }

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim())
    if (!q) return products
    const digits = query.replace(/\D/g, '')
    return products.filter((product) => {
      const nameMatches = normalizeText(product.name).includes(q)
      const eanMatches =
        digits.length > 0 && String(product.ean13Code ?? '').includes(digits)
      return nameMatches || eanMatches
    })
  }, [products, query])

  const sortedProducts = useMemo(
    () => sortProducts(filtered, sort),
    [filtered, sort],
  )

  function toggleSort(key) {
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' },
    )
  }

  const summary = useMemo(() => {
    let lowStock = 0
    let outOfStock = 0
    let units = 0
    for (const product of products) {
      const stock = Number(product.currentStock) || 0
      const min = Number(product.minStock) || 0
      units += stock
      if (stock <= 0) outOfStock += 1
      else if (stock <= min) lowStock += 1
    }
    return { total: products.length, lowStock, outOfStock, units }
  }, [products])

  const latestSync = useMemo(() => {
    let latest = null
    for (const product of products) {
      if (!product.lastSyncedAt) continue
      const time = new Date(product.lastSyncedAt).getTime()
      if (!Number.isNaN(time) && (latest === null || time > latest)) {
        latest = time
      }
    }
    return latest === null ? null : new Date(latest).toISOString()
  }, [products])

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Stock por producto
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Consulta y modificá el stock vigente de la vinoteca desde cualquier lugar
              con tu cuenta: nombre del producto, EAN-13, precio, stock actual y stock
              mínimo. Los cambios se sincronizan con EspoCRM sin que necesites una
              cuenta en el CRM.
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Última sincronización: {formatDateTime(latestSync)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing || syncing}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {refreshing ? 'Actualizando...' : 'Actualizar'}
            </button>
            <button
              type="button"
              onClick={handleSync}
              disabled={syncing || refreshing}
              className="rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-semibold text-violet-700 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {syncing ? 'Sincronizando...' : 'Sincronizar con EspoCRM'}
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700"
            >
              + Agregar producto
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Productos
            </p>
            <p className="mt-1 text-lg font-semibold text-slate-900">
              {summary.total}
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Unidades en stock
            </p>
            <p className="mt-1 text-lg font-semibold text-slate-900">
              {summary.units.toLocaleString('es-AR')}
            </p>
          </div>
          <div className="rounded-lg border border-amber-100 bg-amber-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-amber-600">
              Stock bajo
            </p>
            <p className="mt-1 text-lg font-semibold text-amber-800">
              {summary.lowStock}
            </p>
          </div>
          <div className="rounded-lg border border-rose-100 bg-rose-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-rose-600">
              Sin stock
            </p>
            <p className="mt-1 text-lg font-semibold text-rose-800">
              {summary.outOfStock}
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            <span>{error}</span>
            <button
              type="button"
              onClick={handleRefresh}
              className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              Reintentar
            </button>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            Catálogo e inventario
          </h2>
          <div className="relative w-full sm:w-72">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por nombre o EAN-13"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </div>
        </div>

        <div className="mt-4">
          {loading ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Cargando stock...
            </p>
          ) : filtered.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                {products.length === 0
                  ? 'Todavía no hay productos sincronizados.'
                  : 'No se encontraron productos para la búsqueda.'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {products.length === 0
                  ? 'Usá “Sincronizar con EspoCRM” para traer el catálogo y el stock.'
                  : 'Probá con otro nombre o código EAN-13.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <SortableTh
                      sortKey="name"
                      label={SORTABLE_COLUMNS.name}
                      sort={sort}
                      onToggle={toggleSort}
                    />
                    <SortableTh
                      sortKey="price"
                      label={SORTABLE_COLUMNS.price}
                      align="right"
                      sort={sort}
                      onToggle={toggleSort}
                    />
                    <SortableTh
                      sortKey="stock"
                      label={SORTABLE_COLUMNS.stock}
                      align="right"
                      sort={sort}
                      onToggle={toggleSort}
                    />
                    <th className="px-3 py-2 text-right">Stock mínimo</th>
                    <SortableTh
                      sortKey="status"
                      label={SORTABLE_COLUMNS.status}
                      sort={sort}
                      onToggle={toggleSort}
                    />
                    <th className="px-3 py-2">Sincronizado</th>
                    <th className="px-3 py-2 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedProducts.map((product) => {
                    const badge = stockBadge(product)
                    return (
                      <tr
                        key={product.id}
                        className="hover:bg-slate-50"
                      >
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-800">
                            {product.name}
                          </p>
                          <p className="font-mono text-xs text-slate-400">
                            {product.ean13Code}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-600">
                          {formatCurrency(product.salePrice)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-slate-900">
                          {Number(product.currentStock) || 0}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-slate-500">
                          {Number(product.minStock) || 0}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-500">
                          {formatDateTime(product.lastSyncedAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => setEditTarget(product)}
                              className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-violet-600 transition hover:bg-violet-50 hover:text-violet-800"
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(product)}
                              className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition hover:bg-rose-50 hover:text-rose-800"
                            >
                              Eliminar
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {(editTarget || createOpen) && (
        <ProductModal
          product={editTarget}
          onClose={() => {
            setEditTarget(null)
            setCreateOpen(false)
          }}
          onSave={saveProduct}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          title="Eliminar producto"
          message={`¿Seguro que querés eliminar “${deleteTarget.name}”? Dejará de aparecer en Stock y en Caja. Las ventas y pedidos históricos se conservan.`}
          confirmLabel={deleting ? 'Eliminando...' : 'Eliminar'}
          danger
          disabled={deleting}
          onConfirm={confirmDelete}
          onCancel={() => {
            if (!deleting) setDeleteTarget(null)
          }}
        />
      )}
    </div>
  )
}

function ProductModal({ product, onClose, onSave }) {
  const isEdit = Boolean(product?.id)
  const [form, setForm] = useState({
    id: product?.id ?? null,
    name: product?.name ?? '',
    ean13Code: product?.ean13Code ?? '',
    salePrice: product?.salePrice ?? '',
    currentStock: product?.currentStock ?? '',
    minStock: product?.minStock ?? '',
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  function update(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }))
    setError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (saving) return

    if (!form.name.trim()) {
      setError('Ingresá el nombre del producto.')
      return
    }

    if (!isValidEan13(form.ean13Code)) {
      setError(
        'Código EAN-13 inválido: debe tener 13 dígitos con dígito verificador correcto.',
      )
      return
    }

    const priceText = String(form.salePrice).trim()
    const price = Number(priceText)
    if (priceText === '' || !Number.isFinite(price) || price < 0) {
      setError('El precio de venta debe ser un número mayor o igual a 0.')
      return
    }

    const parseStockField = (value, label) => {
      const text = String(value).trim()
      if (!/^\d+$/.test(text)) {
        throw new Error(`${label} debe ser un número entero mayor o igual a 0.`)
      }
      return Number(text)
    }

    let currentStock
    let minStock
    try {
      currentStock = parseStockField(form.currentStock, 'El stock actual')
      minStock = parseStockField(form.minStock, 'El stock mínimo')
    } catch (validationError) {
      setError(validationError.message)
      return
    }

    setSaving(true)
    setError('')
    try {
      await onSave({
        ...form,
        name: form.name.trim(),
        ean13Code: normalizeEan13Code(form.ean13Code),
        salePrice: price,
        currentStock,
        minStock,
      })
      onClose()
    } catch (err) {
      setError(err.message || 'No se pudo guardar el producto.')
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-product-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2
              id="edit-product-title"
              className="text-lg font-semibold text-slate-900"
            >
              {isEdit ? 'Editar producto' : 'Agregar producto'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {isEdit
                ? 'Los cambios se guardan en el middleware y se envían a EspoCRM.'
                : 'El producto se crea en EspoCRM y queda disponible en Stock y en Caja.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded p-1 text-slate-400 transition enabled:hover:bg-slate-100 enabled:hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Cerrar"
          >
            ×
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="mt-4 space-y-4"
        >
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Producto</span>
            <input
              required
              maxLength={255}
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Código EAN-13</span>
            <input
              required
              inputMode="numeric"
              maxLength={13}
              value={form.ean13Code}
              onChange={(event) => update('ean13Code', event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
            <span className="mt-1 block text-xs text-slate-400">
              Se usa para buscar el producto con el escáner en la Caja.
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">
              Precio de venta
            </span>
            <input
              required
              type="number"
              min="0"
              step="0.01"
              value={form.salePrice}
              onChange={(event) => update('salePrice', event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">
                Stock actual (cantidad)
              </span>
              <input
                required
                type="number"
                min="0"
                step="1"
                value={form.currentStock}
                onChange={(event) => update('currentStock', event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
              />
            </label>

            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Stock mínimo</span>
              <input
                required
                type="number"
                min="0"
                step="1"
                value={form.minStock}
                onChange={(event) => update('minStock', event.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
              />
            </label>
          </div>

          {error && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
            >
              {saving
                ? isEdit
                  ? 'Guardando...'
                  : 'Agregando...'
                : isEdit
                  ? 'Guardar cambios'
                  : 'Agregar producto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default StockView
