import { useCallback, useEffect, useMemo, useState } from 'react'
import { listProducts, syncProducts } from '../../lib/api.js'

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
  const [feedback, setFeedback] = useState(null)
  const [query, setQuery] = useState('')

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
    setFeedback(null)
    await loadProducts()
    setRefreshing(false)
  }

  async function handleSync() {
    if (syncing || refreshing) return
    setSyncing(true)
    setFeedback(null)
    try {
      const result = await syncProducts()
      await loadProducts()
      const synced = Number(result?.synced ?? 0)
      const skipped = Array.isArray(result?.skipped) ? result.skipped.length : 0
      setFeedback({
        type: 'success',
        message:
          skipped > 0
            ? `Stock actualizado desde EspoCRM: ${synced} productos (${skipped} omitidos).`
            : `Stock actualizado desde EspoCRM: ${synced} productos.`,
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.message ||
          'No se pudo sincronizar con EspoCRM. Se muestra la última copia local.',
      })
    } finally {
      setSyncing(false)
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
              Consulta el stock vigente de la vinoteca desde cualquier lugar con tu
              cuenta. Los datos se leen de la copia local y se sincronizan con
              EspoCRM sin que necesites una cuenta en el CRM.
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Última sincronización: {formatDateTime(latestSync)}
            </p>
          </div>
          <div className="flex items-center gap-2">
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
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {syncing ? 'Sincronizando...' : 'Sincronizar con EspoCRM'}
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

        {feedback && (
          <div
            className={`mt-4 rounded-lg border px-3 py-2 text-sm ${
              feedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            {feedback.message}
          </div>
        )}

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
                    <th className="px-3 py-2">Producto</th>
                    <th className="px-3 py-2 text-right">Precio</th>
                    <th className="px-3 py-2 text-right">Stock actual</th>
                    <th className="px-3 py-2 text-right">Stock mínimo</th>
                    <th className="px-3 py-2">Estado</th>
                    <th className="px-3 py-2">Sincronizado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.map((product) => {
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
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  )
}

export default StockView
