import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  getHelpMessage,
  getHelpOverview,
  getWhatsAppQr,
  listHelpMessages,
  startWhatsApp,
  stopWhatsApp,
} from '../../lib/api.js'
import { formatPhone } from '../../lib/validation.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import StatusBadge from '../StatusBadge.jsx'
import Toggle from '../Toggle.jsx'

const POLL_INTERVAL_MS = 5000

const INITIAL_WHATSAPP = {
  enabled: false,
  active: false,
  connected: false,
  user: null,
  qrAvailable: false,
  lastDisconnectAt: null,
  lastError: null,
}

const STATUS_BADGES = {
  PROCESADO: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  REVISION_MANUAL: 'border-amber-200 bg-amber-50 text-amber-700',
  IGNORADO: 'border-slate-200 bg-slate-100 text-slate-600',
  ERROR: 'border-rose-200 bg-rose-50 text-rose-700',
}

const ORDER_STATUS_LABELS = {
  REVISION_MANUAL: 'Revisión manual',
  PENDIENTE_RECEPCION: 'Pendiente de recepción',
  CONFIRMADO: 'Confirmado',
  RECIBIDO: 'Recibido',
  CANCELADO: 'Cancelado',
}

const ORDER_ROUTES = {
  REVISION_MANUAL: { path: '/pedidos/?tab=conciliacion', label: 'Ir a Conciliación' },
  PENDIENTE_RECEPCION: { path: '/pedidos/?tab=transito', label: 'Ir a Pedidos en Tránsito' },
  CONFIRMADO: { path: '/historial/', label: 'Ir al Historial' },
  RECIBIDO: { path: '/historial/', label: 'Ir al Historial' },
  CANCELADO: { path: '/historial/', label: 'Ir al Historial' },
}

const ALERT_STYLES = {
  error: 'border-rose-200 bg-rose-50 text-rose-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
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

function formatPhoneDisplay(phone) {
  if (!phone) return '—'
  return formatPhone(phone)
}

function buildWhatsAppUrl(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '')
  return digits ? `https://wa.me/${digits}` : null
}

function deriveEstado(status) {
  if (status.connected) return 'CONECTADO'
  if (status.qrAvailable) return 'ESPERANDO_QR'
  if (status.active) return 'CONECTANDO'
  return 'DESCONECTADO'
}

function HelpView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedMessageId = searchParams.get('mensaje')

  const [overview, setOverview] = useState(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState(null)
  const [togglePending, setTogglePending] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  const [statusFilter, setStatusFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [messages, setMessages] = useState([])
  const [messagesTotal, setMessagesTotal] = useState(0)
  const [messagesLoading, setMessagesLoading] = useState(true)
  const [messagesError, setMessagesError] = useState('')
  const [messagesReload, setMessagesReload] = useState(0)

  const [selectedMessage, setSelectedMessage] = useState(null)
  const [selectedLoading, setSelectedLoading] = useState(false)
  const [selectedError, setSelectedError] = useState('')
  const [copied, setCopied] = useState(false)

  const refreshOverview = useCallback(async () => {
    try {
      const next = await getHelpOverview()
      setOverview(next)
      setOverviewError('')

      if (!next.whatsapp?.connected && next.whatsapp?.qrAvailable) {
        try {
          const { qr } = await getWhatsAppQr()
          setQrDataUrl(qr ?? null)
        } catch {
          setQrDataUrl(null)
        }
      } else {
        setQrDataUrl(null)
      }
    } catch (err) {
      setOverviewError(err?.message || 'No se pudo consultar el estado del sistema.')
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true

    const poll = async () => {
      if (!active) return
      await refreshOverview()
    }

    poll()
    const timer = setInterval(poll, POLL_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refreshOverview])

  useEffect(() => {
    let cancelled = false
    setMessagesLoading(true)

    listHelpMessages({ status: statusFilter, q: appliedSearch })
      .then((data) => {
        if (cancelled) return
        setMessages(data.items ?? [])
        setMessagesTotal(data.total ?? 0)
        setMessagesError('')
      })
      .catch((err) => {
        if (cancelled) return
        setMessages([])
        setMessagesTotal(0)
        setMessagesError(err?.message || 'No se pudieron cargar los mensajes.')
      })
      .finally(() => {
        if (!cancelled) setMessagesLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [statusFilter, appliedSearch, messagesReload])

  useEffect(() => {
    if (!selectedMessageId) {
      setSelectedMessage(null)
      setSelectedError('')
      setSelectedLoading(false)
      return undefined
    }

    let cancelled = false
    setSelectedMessage(null)
    setSelectedError('')
    setSelectedLoading(true)
    setCopied(false)

    getHelpMessage(selectedMessageId)
      .then((item) => {
        if (!cancelled) setSelectedMessage(item)
      })
      .catch((err) => {
        if (!cancelled) {
          setSelectedError(err?.message || 'No se pudo cargar el mensaje de origen.')
        }
      })
      .finally(() => {
        if (!cancelled) setSelectedLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedMessageId])

  async function applyToggle(next) {
    setTogglePending(true)
    setOverviewError('')
    try {
      if (next) {
        await startWhatsApp()
      } else {
        await stopWhatsApp()
        setQrDataUrl(null)
      }
      await refreshOverview()
    } catch (err) {
      setOverviewError(err?.message || 'No se pudo cambiar el estado del escuchador.')
    } finally {
      setTogglePending(false)
    }
  }

  function handleToggle(next) {
    if (!next && whatsapp.connected) {
      setConfirmDisconnect(true)
      return
    }
    applyToggle(next)
  }

  function handleConfirmDisconnect() {
    setConfirmDisconnect(false)
    applyToggle(false)
  }

  function selectMessage(id) {
    setSearchParams({ mensaje: String(id) })
  }

  function closeSelectedMessage() {
    setSearchParams({})
  }

  function submitSearch(event) {
    event.preventDefault()
    setAppliedSearch(searchInput.trim())
  }

  function clearFilters() {
    setStatusFilter('')
    setSearchInput('')
    setAppliedSearch('')
  }

  function refreshAll() {
    setMessagesReload((value) => value + 1)
    refreshOverview()
  }

  async function copySelectedText() {
    const text = selectedMessage?.rawText
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const whatsapp = overview?.whatsapp ?? INITIAL_WHATSAPP
  const estado = overview?.whatsappState ?? deriveEstado(whatsapp)
  const guide = overview?.messageGuide ?? []
  const alerts = overview?.alerts ?? []
  const queue = overview?.queue ?? { pending: 0, processed: 0, error: 0, total: 0 }
  const toggleDisabled = overviewLoading || togglePending || !whatsapp.enabled
  const hasMessageFilters = Boolean(statusFilter || appliedSearch)
  const selectedWhatsAppUrl = selectedMessage
    ? buildWhatsAppUrl(selectedMessage.senderPhone)
    : null
  const selectedOrderRoute = selectedMessage?.order
    ? (ORDER_ROUTES[selectedMessage.order.status] ?? ORDER_ROUTES.CANCELADO)
    : null

  return (
    <section className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(340px,0.95fr)]">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${
                  whatsapp.active ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-500'
                }`}
              >
                <ChatIcon className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Escuchador de WhatsApp
                </h2>
                <p className="mt-0.5 text-sm text-slate-500">
                  Estado de conexión y control Activo/Inactivo (CU-04).
                </p>
              </div>
            </div>
            <StatusBadge estado={estado} />
          </div>

          <div className="mt-5 flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">
                Escuchador {whatsapp.active ? 'activo' : 'inactivo'}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {overviewLoading
                  ? 'Consultando estado...'
                  : !whatsapp.enabled
                    ? 'Deshabilitado en el servidor (WHATSAPP_ENABLED=false)'
                    : whatsapp.connected
                      ? 'Vinculado y recibiendo mensajes en tiempo real.'
                      : whatsapp.active
                        ? 'Iniciado, esperando vinculación o reconexión.'
                        : 'Pausado manualmente; no se recibirán pedidos nuevos.'}
              </p>
            </div>
            <Toggle
              checked={whatsapp.active}
              disabled={toggleDisabled}
              onChange={handleToggle}
              label="Activar o pausar escuchador"
              activeClassName="bg-emerald-500"
            />
          </div>

          {overviewError && (
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              {overviewError}
            </div>
          )}

          {whatsapp.lastError && !overviewError && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {whatsapp.lastError}
            </div>
          )}

          <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-slate-500">Habilitado</dt>
              <dd className="mt-0.5 font-medium text-slate-900">
                {whatsapp.enabled ? 'Sí' : 'No'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Número vinculado</dt>
              <dd className="mt-0.5 font-mono text-xs text-slate-700">
                {whatsapp.user?.id
                  ? `+${String(whatsapp.user.id).split('@')[0].split(':')[0]}`
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Cuenta</dt>
              <dd className="mt-0.5 truncate font-medium text-slate-900">
                {whatsapp.user?.name || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Última desconexión</dt>
              <dd className="mt-0.5 text-xs text-slate-600">
                {formatDateTime(whatsapp.lastDisconnectAt)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Mensajes registrados</dt>
              <dd className="mt-0.5 font-medium tabular-nums text-slate-900">
                {overview ? (overview.messages?.total ?? 0) : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Cola offline</dt>
              <dd className="mt-0.5 text-xs text-slate-600">
                {queue.pending} pendientes · {queue.error} en error
              </dd>
            </div>
          </dl>

          <div className="mt-5 flex flex-wrap gap-2">
            <Link
              to="/whatsapp/"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Abrir WhatsApp / Escuchador
            </Link>
            <button
              type="button"
              onClick={refreshAll}
              disabled={overviewLoading}
              className="cursor-pointer rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm font-medium text-violet-700 transition enabled:hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {overviewLoading ? 'Actualizando…' : 'Actualizar estado'}
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Guía de conexión por QR</h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Vinculá la cuenta de WhatsApp paso a paso (CU-03).
          </p>

          <div className="mt-5 grid gap-5 sm:grid-cols-[190px_minmax(0,1fr)]">
            <div className="flex items-start justify-center sm:justify-start">
              {estado === 'CONECTADO' && (
                <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-center">
                  <CheckIcon className="h-9 w-9 text-emerald-500" />
                  <p className="text-sm font-semibold text-emerald-700">Dispositivo vinculado</p>
                  <p className="text-xs text-emerald-600">Sesión activa en el middleware.</p>
                </div>
              )}

              {estado === 'ESPERANDO_QR' &&
                (qrDataUrl ? (
                  <div className="flex h-48 w-48 items-center justify-center rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
                    <img
                      src={qrDataUrl}
                      alt="Código QR para vincular WhatsApp"
                      className="h-full w-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 text-center">
                    <QrIcon className="h-9 w-9 animate-pulse text-amber-500" />
                    <p className="text-sm font-medium text-amber-700">Cargando QR...</p>
                  </div>
                ))}

              {estado === 'CONECTANDO' && (
                <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-4 text-center">
                  <QrIcon className="h-9 w-9 animate-pulse text-sky-400" />
                  <p className="text-sm font-medium text-sky-700">Iniciando conexión...</p>
                  <p className="text-xs text-sky-600">Esperando el código QR o la sesión.</p>
                </div>
              )}

              {estado === 'DESCONECTADO' && (
                <div className="flex h-48 w-48 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 text-center">
                  <QrIcon className="h-9 w-9 text-slate-300" />
                  <p className="text-sm font-medium text-slate-500">QR no disponible</p>
                  <p className="text-xs text-slate-400">
                    {whatsapp.enabled
                      ? 'Activá el escuchador para generar el código.'
                      : 'Habilitá WHATSAPP_ENABLED=true en server/.env.'}
                  </p>
                </div>
              )}
            </div>

            <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-600">
              <li>Abrí WhatsApp en el teléfono de la vinoteca.</li>
              <li>
                Entrá a <span className="font-medium text-slate-900">Dispositivos vinculados</span>.
              </li>
              <li>
                Tocá <span className="font-medium text-slate-900">Vincular un dispositivo</span>.
              </li>
              <li>Escaneá el código QR que aparece en esta pantalla.</li>
              <li>
                Confirmá que el estado cambie a{' '}
                <span className="font-medium text-emerald-700">Conectado</span>.
              </li>
            </ol>
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Fallas de conexión y sincronización
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              Notificaciones activas para avisar si algo impide operar con normalidad (CU-05).
            </p>
          </div>
          <Link
            to="/reportes/"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Ver reportes de errores
          </Link>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-xs text-slate-500">Cola pendiente</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">
              {queue.pending ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-xs text-slate-500">Cola en error</p>
            <p
              className={`mt-0.5 text-lg font-semibold tabular-nums ${
                queue.error > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {queue.error ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-xs text-slate-500">Pedidos sin sincronizar</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">
              {overview?.unsyncedOrders ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
            <p className="text-xs text-slate-500">Ventas POS sin sincronizar</p>
            <p className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">
              {overview?.unsyncedSales ?? 0}
            </p>
          </div>
        </div>

        <div className="mt-4">
          {alerts.length === 0 ? (
            <div className="flex items-start gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <p>Sin fallas detectadas: WhatsApp y la cola de sincronización están operativos.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {alerts.map((alert) => {
                const level = alert.level === 'error' ? 'error' : 'warning'
                return (
                  <li
                    key={alert.id}
                    className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm ${
                      ALERT_STYLES[level]
                    }`}
                  >
                    <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <p className="font-semibold">{alert.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed opacity-90">{alert.message}</p>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Mensajes interceptados e ignorados
            </h2>
            <p className="mt-0.5 max-w-3xl text-sm text-slate-500">
              Explicación de qué hizo el escuchador con cada mensaje recibido y acceso al mensaje
              original de WhatsApp (CU-01 y CU-02).
            </p>
          </div>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600">
            {overview ? overview.messages?.total ?? 0 : '—'} mensajes registrados
          </span>
        </div>

        {overview?.whitelistNote && (
          <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
            {overview.whitelistNote}
          </p>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {guide.map((item) => {
            const active = statusFilter === item.status
            const count = overview ? overview.messages?.[item.status] ?? 0 : '—'
            return (
              <button
                key={item.status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(active ? '' : item.status)}
                className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-violet-500 bg-violet-50 ring-1 ring-violet-200'
                    : 'border-slate-200 bg-white hover:border-violet-200 hover:bg-violet-50/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      STATUS_BADGES[item.status] ?? 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {item.label}
                  </span>
                  <span className="text-lg font-semibold tabular-nums text-slate-900">
                    {count}
                  </span>
                </div>
                <p className="mt-2 text-xs font-semibold text-slate-800">{item.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">{item.description}</p>
              </button>
            )
          })}
        </div>

        {guide.length === 0 && !overviewLoading && (
          <p className="mt-4 text-sm text-slate-500">
            No se pudo cargar la guía de estados de mensajes.
          </p>
        )}

        <form
          onSubmit={submitSearch}
          className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-slate-600">
            Buscar mensajes
            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Texto, remitente, teléfono o detalle…"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-800 outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>
          <div className="flex flex-wrap gap-2 sm:mt-5">
            <button
              type="submit"
              className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-700"
            >
              Buscar
            </button>
            {hasMessageFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
              >
                Limpiar filtros
              </button>
            )}
            <button
              type="button"
              onClick={refreshAll}
              disabled={messagesLoading}
              className="cursor-pointer rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 text-sm font-medium text-violet-700 transition enabled:hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {messagesLoading ? 'Actualizando…' : 'Actualizar'}
            </button>
          </div>
        </form>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>
            Mostrando {messagesLoading ? '…' : messages.length} de {messagesTotal} mensaje
            {messagesTotal === 1 ? '' : 's'}
          </span>
          {statusFilter && (
            <span className="rounded-full bg-violet-50 px-2 py-0.5 font-medium text-violet-700">
              Estado: {statusFilter}
            </span>
          )}
          {appliedSearch && (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">
              Búsqueda: “{appliedSearch}”
            </span>
          )}
        </div>

        <div className="mt-3 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]">
          <div>
            {messagesLoading ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                Cargando mensajes…
              </div>
            ) : messagesError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-4 text-sm text-rose-700">
                {messagesError}
              </div>
            ) : messages.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                {hasMessageFilters
                  ? 'No hay mensajes que coincidan con los filtros seleccionados.'
                  : 'Todavía no hay mensajes registrados por el escuchador.'}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
                {messages.map((message) => {
                  const selected = String(selectedMessageId) === String(message.id)
                  return (
                    <li key={message.id}>
                      <button
                        type="button"
                        onClick={() => selectMessage(message.id)}
                        aria-pressed={selected}
                        className={`block w-full cursor-pointer px-4 py-3 text-left transition ${
                          selected ? 'bg-violet-50' : 'bg-white hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                              STATUS_BADGES[message.status] ??
                              'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {message.status}
                          </span>
                          <span className="text-xs font-medium text-slate-700">
                            {message.senderName || 'Sin contacto'}
                          </span>
                          <span className="font-mono text-xs text-slate-500">
                            {formatPhoneDisplay(message.senderPhone)}
                          </span>
                          <span className="ml-auto text-xs text-slate-400">
                            {formatDateTime(message.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 whitespace-pre-wrap break-words text-sm text-slate-700">
                          {message.rawText}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          {message.orderId ? (
                            <span>Pedido #{message.orderId}</span>
                          ) : (
                            <span>Sin pedido asociado</span>
                          )}
                          {message.errorDetail && (
                            <span className="text-amber-700">· {message.errorDetail}</span>
                          )}
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <aside className="lg:sticky lg:top-6 lg:self-start">
            {selectedLoading ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
                Cargando mensaje de origen…
              </div>
            ) : selectedError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-4 text-sm text-rose-700">
                {selectedError}
              </div>
            ) : selectedMessage ? (
              <div className="rounded-xl border border-violet-200 bg-violet-50/40 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
                      Mensaje de origen
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      #{selectedMessage.id} · {formatDateTime(selectedMessage.createdAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeSelectedMessage}
                    aria-label="Cerrar detalle del mensaje"
                    className="cursor-pointer rounded p-1 text-slate-400 transition hover:bg-white hover:text-slate-600"
                  >
                    <CloseIcon className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      STATUS_BADGES[selectedMessage.status] ??
                      'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {selectedMessage.status}
                  </span>
                  <span className="text-xs font-medium text-slate-700">
                    {selectedMessage.senderName || 'Sin contacto'}
                  </span>
                  <span className="font-mono text-xs text-slate-500">
                    {formatPhoneDisplay(selectedMessage.senderPhone)}
                  </span>
                </div>

                <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
                  <p className="whitespace-pre-wrap break-words text-sm text-slate-800">
                    {selectedMessage.rawText}
                  </p>
                </div>

                {selectedMessage.errorDetail && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    {selectedMessage.errorDetail}
                  </p>
                )}

                {selectedMessage.order && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs">
                    <p className="font-semibold text-slate-800">
                      Pedido #{selectedMessage.order.id} ·{' '}
                      {ORDER_STATUS_LABELS[selectedMessage.order.status] ??
                        selectedMessage.order.status}
                    </p>
                    <p className="mt-0.5 text-slate-500">
                      Creado {formatDateTime(selectedMessage.order.createdAt)}
                    </p>
                    {selectedOrderRoute && (
                      <Link
                        to={selectedOrderRoute.path}
                        className="mt-1.5 inline-flex text-xs font-medium text-violet-700 underline-offset-2 hover:underline"
                      >
                        {selectedOrderRoute.label}
                      </Link>
                    )}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  {selectedWhatsAppUrl ? (
                    <a
                      href={selectedWhatsAppUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
                    >
                      Abrir chat en WhatsApp
                    </a>
                  ) : null}
                  <button
                    type="button"
                    onClick={copySelectedText}
                    className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                  >
                    {copied ? 'Texto copiado' : 'Copiar texto'}
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                  WhatsApp no permite abrir un mensaje puntual por ID: se abre el chat del
                  remitente con el texto visible arriba para ubicarlo.
                </p>
                {selectedMessage.waMessageId && (
                  <p className="mt-1.5 break-all font-mono text-[11px] text-slate-400">
                    ID WhatsApp: {selectedMessage.waMessageId}
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
                <p className="text-sm font-medium text-slate-600">Seleccioná un mensaje</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Elegí un mensaje de la lista o abrí “Ver mensaje de origen” desde el detalle
                  de un pedido para ver su texto, el pedido asociado y el acceso directo al chat
                  de WhatsApp.
                </p>
              </div>
            )}
          </aside>
        </div>
      </section>

      {confirmDisconnect && (
        <ConfirmDialog
          danger
          title="Desconectar WhatsApp"
          message="El escuchador está vinculado. Si continuás, se cerrará la conexión activa y dejará de escuchar mensajes hasta volver a encenderlo (la sesión guardada se conserva)."
          confirmLabel="Sí, desconectar"
          cancelLabel="Cancelar"
          onCancel={() => setConfirmDisconnect(false)}
          onConfirm={handleConfirmDisconnect}
        />
      )}
    </section>
  )
}

function ChatIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.5 9 9 0 0 1-4-.9L3 21l1.9-4.5A8.4 8.4 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z" />
      <path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01" />
    </svg>
  )
}

function QrIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect
        x="3"
        y="3"
        width="7"
        height="7"
        rx="1"
      />
      <rect
        x="14"
        y="3"
        width="7"
        height="7"
        rx="1"
      />
      <rect
        x="3"
        y="14"
        width="7"
        height="7"
        rx="1"
      />
      <path d="M14 14h3v3h-3zM20 14h1M14 20h1M18 18h3v3" />
    </svg>
  )
}

function CheckIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
      />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  )
}

function AlertIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M12 8v5M12 16h.01" />
      <path d="M10.3 3.9 2.4 17.1A2 2 0 0 0 4.1 20h15.8a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    </svg>
  )
}

function CloseIcon(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  )
}

export default HelpView
