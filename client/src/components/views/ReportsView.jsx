import { useEffect, useMemo, useState } from 'react'
import { getReport, getReportExportUrl, listReports } from '../../lib/api.js'

const CATEGORY_FALLBACK = [
  {
    key: 'ESCUCHADOR',
    title: 'Escuchador',
    description: 'Reportes de mensajes, pedidos, proveedores y sincronización del escuchador.',
  },
  {
    key: 'VENTAS',
    title: 'Ventas',
    description: 'Reportes de ventas de mostrador y caja.',
  },
]

const FILTER_DEFAULTS = {
  from: '',
  to: '',
  q: '',
  status: '',
  entity: '',
  source: '',
  orderType: '',
}

const SEARCH_PLACEHOLDERS = {
  messages: 'Buscar en texto, remitente o detalle…',
  aliases: 'Alias, producto o EAN-13…',
  errors: 'Buscar en detalle, referencia o contacto…',
  orders: 'Nº de pedido, contacto o teléfono…',
  suppliers: 'Nombre o teléfono del proveedor…',
}

const STATUS_OPTIONS = {
  messages: [
    { value: 'PROCESADO', label: 'Procesado' },
    { value: 'REVISION_MANUAL', label: 'Revisión manual' },
    { value: 'IGNORADO', label: 'Ignorado' },
    { value: 'ERROR', label: 'Error' },
  ],
  'sync-status': [
    { value: 'PENDIENTE', label: 'Pendiente' },
    { value: 'PROCESADO', label: 'Procesado' },
    { value: 'ERROR', label: 'Error' },
  ],
  orders: [
    { value: 'REVISION_MANUAL', label: 'Revisión manual' },
    { value: 'PENDIENTE_RECEPCION', label: 'Pendiente de recepción' },
    { value: 'RECIBIDO', label: 'Recibido' },
    { value: 'CONFIRMADO', label: 'Confirmado' },
    { value: 'CANCELADO', label: 'Cancelado' },
  ],
}

const ENTITY_OPTIONS = [
  { value: 'PRODUCTO', label: 'Producto' },
  { value: 'PEDIDO', label: 'Pedido' },
  { value: 'VENTA_POS', label: 'Venta POS' },
]

const SOURCE_OPTIONS = [
  { value: 'MENSAJE', label: 'Mensajes / extracción' },
  { value: 'CRM', label: 'Comunicación con CRM' },
]

const ORDER_TYPE_OPTIONS = [
  { value: 'COMPRA_PROVEEDOR', label: 'Compra a proveedor' },
  { value: 'VENTA_MAYORISTA', label: 'Venta mayorista' },
]

const STATUS_BADGES = {
  PROCESADO: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REVISION_MANUAL: 'border-amber-200 bg-amber-50 text-amber-700',
  IGNORADO: 'border-slate-200 bg-slate-100 text-slate-600',
  ERROR: 'border-rose-200 bg-rose-50 text-rose-700',
  PENDIENTE: 'border-sky-200 bg-sky-50 text-sky-700',
  PENDIENTE_RECEPCION: 'border-sky-200 bg-sky-50 text-sky-700',
  RECIBIDO: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  CONFIRMADO: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  CANCELADO: 'border-rose-200 bg-rose-50 text-rose-700',
  MENSAJE: 'border-violet-200 bg-violet-50 text-violet-700',
  CRM: 'border-sky-200 bg-sky-50 text-sky-700',
}

const LONG_TEXT_KEYS = new Set([
  'rawText',
  'itemsSummary',
  'detail',
  'lastError',
  'notes',
])

const currencyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 2,
})

const numberFormatter = new Intl.NumberFormat('es-AR', {
  maximumFractionDigits: 2,
})

function formatCurrency(value) {
  return currencyFormatter.format(Number(value) || 0)
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatSummaryValue(item) {
  const { key, value } = item
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (typeof value === 'number') {
    return key === 'totalAmount' ? formatCurrency(value) : numberFormatter.format(value)
  }
  return String(value)
}

function renderCell(value, column) {
  if (column.key === 'status' || column.key === 'source') {
    if (!value) return '—'
    const style = STATUS_BADGES[value] ?? 'border-slate-200 bg-slate-100 text-slate-600'
    return (
      <span
        className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}
      >
        {value}
      </span>
    )
  }

  if (value === null || value === undefined || value === '') return '—'

  if (LONG_TEXT_KEYS.has(column.key)) {
    return (
      <span
        title={String(value)}
        className="block max-w-md whitespace-pre-wrap break-words text-xs text-slate-600"
      >
        {String(value)}
      </span>
    )
  }

  if (typeof value === 'boolean') return value ? 'Sí' : 'No'

  if (column.key.endsWith('At')) {
    return <span className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(value)}</span>
  }

  if (typeof value === 'number') {
    if (column.key === 'totalAmount' || column.key === 'total') {
      return <span className="whitespace-nowrap">{formatCurrency(value)}</span>
    }
    return <span className="whitespace-nowrap">{numberFormatter.format(value)}</span>
  }

  return String(value)
}

function emptyMessage(reportKey) {
  const messages = {
    messages: 'No hay mensajes registrados por el escuchador para los filtros seleccionados.',
    'sync-status': 'No hay trabajos de sincronización para los filtros seleccionados.',
    aliases: 'No hay alias cargados para los filtros seleccionados.',
    errors: 'No hay errores registrados para los filtros seleccionados.',
    suppliers: 'No hay proveedores que coincidan con los filtros seleccionados.',
    orders: 'No hay pedidos en el historial para los filtros seleccionados.',
  }
  return messages[reportKey] ?? 'Sin datos para los filtros seleccionados.'
}

function ReportsView() {
  const [catalog, setCatalog] = useState([])
  const [catalogLoaded, setCatalogLoaded] = useState(false)
  const [categories, setCategories] = useState(CATEGORY_FALLBACK)
  const [activeCategory, setActiveCategory] = useState('ESCUCHADOR')
  const [activeKey, setActiveKey] = useState('messages')
  const [filters, setFilters] = useState(FILTER_DEFAULTS)
  const [appliedFilters, setAppliedFilters] = useState(FILTER_DEFAULTS)
  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    listReports()
      .then(({ items, categories: remoteCategories }) => {
        if (!cancelled) {
          setCatalog(items)
          if (remoteCategories?.length > 0) setCategories(remoteCategories)
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'No se pudo cargar el catálogo de reportes.')
      })
      .finally(() => {
        if (!cancelled) setCatalogLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const categoryReports = useMemo(
    () => catalog.filter((item) => (item.category ?? 'ESCUCHADOR') === activeCategory),
    [catalog, activeCategory],
  )
  const activeCategoryDefinition =
    categories.find((category) => category.key === activeCategory) ?? null

  useEffect(() => {
    if (activeCategory === 'VENTAS' && categoryReports.length === 0) return
    let cancelled = false
    getReport(activeKey, appliedFilters)
      .then((data) => {
        if (!cancelled) setReport(data)
      })
      .catch((err) => {
        if (!cancelled) {
          setReport(null)
          setError(err.message || 'No se pudo generar el reporte.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeKey, appliedFilters, activeCategory, categoryReports.length])

  const activeDefinition = catalog.find((item) => item.key === activeKey) ?? null
  const statusOptions = STATUS_OPTIONS[activeKey]
  const hasSearch = activeKey !== 'sync-status'

  function selectCategory(categoryKey) {
    if (categoryKey === activeCategory) return
    setActiveCategory(categoryKey)
    setError('')
    const firstInCategory = catalog.find(
      (item) => (item.category ?? 'ESCUCHADOR') === categoryKey,
    )
    if (firstInCategory) {
      setActiveKey(firstInCategory.key)
      const next = { ...FILTER_DEFAULTS, from: filters.from, to: filters.to }
      setFilters(next)
      setAppliedFilters(next)
      setReport(null)
      setLoading(true)
    } else {
      setReport(null)
      setLoading(false)
    }
  }

  function selectReport(key) {
    if (key === activeKey) return
    setActiveKey(key)
    const next = { ...FILTER_DEFAULTS, from: filters.from, to: filters.to }
    setFilters(next)
    setAppliedFilters(next)
    setReport(null)
    setError('')
    setLoading(true)
  }

  function updateFilter(field, value) {
    setFilters((previous) => ({ ...previous, [field]: value }))
  }

  function applyFilters(event) {
    event.preventDefault()
    setAppliedFilters({ ...filters })
    setError('')
    setLoading(true)
  }

  function clearFilters() {
    const next = { ...FILTER_DEFAULTS }
    setFilters(next)
    setAppliedFilters(next)
    setError('')
    setLoading(true)
  }

  function refresh() {
    setAppliedFilters({ ...filters })
    setError('')
    setLoading(true)
  }

  const exportFilters = appliedFilters

  return (
    <section className="space-y-4">
      <div>
        <div
          role="tablist"
          aria-label="Tipos de reportes"
          className="inline-flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
        >
          {categories.map((category) => {
            const active = category.key === activeCategory
            return (
              <button
                key={category.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectCategory(category.key)}
                className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition ${
                  active
                    ? 'bg-violet-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-violet-50 hover:text-violet-700'
                }`}
              >
                {category.title}
              </button>
            )
          })}
        </div>
        {activeCategoryDefinition?.description && (
          <p className="mt-2 text-xs text-slate-500">{activeCategoryDefinition.description}</p>
        )}
      </div>

      {categoryReports.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {categoryReports.map((item) => {
            const active = item.key === activeKey
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => selectReport(item.key)}
                className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'border-violet-600 bg-violet-600 text-white shadow-sm'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-violet-200 hover:bg-violet-50 hover:text-violet-700'
                }`}
              >
                {item.title}
                <span
                  className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {item.useCase}
                </span>
              </button>
            )
          })}
        </div>
      )}

      {error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      {catalogLoaded && categoryReports.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center shadow-sm">
          <p className="text-base font-semibold text-slate-700">
            Todavía no hay reportes de {activeCategoryDefinition?.title ?? 'esta categoría'}.
          </p>
          <p className="mt-1 text-sm text-slate-500">
            Los reportes de ventas se agregarán próximamente en esta sección.
          </p>
        </div>
      ) : (
        <>
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            {activeDefinition?.title ?? 'Reporte'}
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-500">
            {activeDefinition?.description ??
              'Consultá y exportá la información del sistema.'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <a
            href={getReportExportUrl(activeKey, 'xlsx', exportFilters)}
            className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition hover:bg-emerald-700"
          >
            Exportar .xlsx
          </a>
          <a
            href={getReportExportUrl(activeKey, 'csv', exportFilters)}
            className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Exportar .csv
          </a>
        </div>
      </div>

      <form
        onSubmit={applyFilters}
        className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:flex-wrap sm:items-end"
      >
        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-36">
          Desde
          <input
            type="date"
            value={filters.from}
            onChange={(event) => updateFilter('from', event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
        </label>

        <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-36">
          Hasta
          <input
            type="date"
            value={filters.to}
            onChange={(event) => updateFilter('to', event.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
        </label>

        {statusOptions && (
          <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-44">
            Estado
            <select
              value={filters.status}
              onChange={(event) => updateFilter('status', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              <option value="">Todos</option>
              {statusOptions.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {activeKey === 'sync-status' && (
          <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-40">
            Entidad
            <select
              value={filters.entity}
              onChange={(event) => updateFilter('entity', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              <option value="">Todas</option>
              {ENTITY_OPTIONS.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {activeKey === 'errors' && (
          <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-44">
            Origen
            <select
              value={filters.source}
              onChange={(event) => updateFilter('source', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              <option value="">Todos</option>
              {SOURCE_OPTIONS.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {activeKey === 'orders' && (
          <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-44">
            Tipo
            <select
              value={filters.orderType}
              onChange={(event) => updateFilter('orderType', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              <option value="">Todos</option>
              {ORDER_TYPE_OPTIONS.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </label>
        )}

        {hasSearch && (
          <label className="flex flex-[2] flex-col gap-1 text-xs font-medium text-slate-600 sm:min-w-56">
            Buscar
            <input
              type="search"
              value={filters.q}
              onChange={(event) => updateFilter('q', event.target.value)}
              placeholder={SEARCH_PLACEHOLDERS[activeKey] ?? 'Buscar…'}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={loading}
            className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
          >
            Aplicar
          </button>
          <button
            type="button"
            onClick={clearFilters}
            disabled={loading}
            className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
          >
            Limpiar
          </button>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="cursor-pointer rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-medium text-violet-700 transition enabled:hover:bg-violet-100 disabled:cursor-not-allowed disabled:text-violet-300"
          >
            {loading ? 'Actualizando…' : 'Actualizar'}
          </button>
        </div>
      </form>

      {report && (
        <>
          {report.summary?.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {report.summary.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm"
                >
                  <p className="text-xs font-medium text-slate-500">{item.label}</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">
                    {formatSummaryValue(item)}
                  </p>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Generado: {formatDateTime(report.generatedAt)} · Filtros: {report.filterSummary}
            </span>
            <span>
              {report.total} {report.total === 1 ? 'fila' : 'filas'}
            </span>
          </div>
        </>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
          Generando reporte…
        </div>
      ) : report && report.rows.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
          {emptyMessage(activeKey)}
        </div>
      ) : report ? (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-200 text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                {report.columns.map((column) => (
                  <th
                    key={column.key}
                    className="whitespace-nowrap px-4 py-3 font-medium"
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row, index) => (
                <tr
                  key={row.id ?? `${activeKey}-${index}`}
                  className="border-t border-slate-100 align-top hover:bg-slate-50"
                >
                  {report.columns.map((column) => (
                    <td
                      key={column.key}
                      className="px-4 py-3 text-slate-700"
                    >
                      {renderCell(row[column.key], column)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
        </>
      )}
    </section>
  )
}

export default ReportsView
