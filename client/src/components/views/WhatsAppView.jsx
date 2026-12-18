import { useCallback, useEffect, useState } from 'react'
import {
  getWhatsAppQr,
  getWhatsAppStatus,
  startWhatsApp,
  stopWhatsApp,
} from '../../lib/api.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import StatusBadge from '../StatusBadge.jsx'
import Toggle from '../Toggle.jsx'

const POLL_INTERVAL_MS = 3000

const INITIAL_STATUS = {
  enabled: false,
  active: false,
  connected: false,
  user: null,
  qrAvailable: false,
  lastDisconnectAt: null,
  lastError: null,
}

function deriveEstado(status) {
  if (status.connected) return 'CONECTADO'
  if (status.qrAvailable) return 'ESPERANDO_QR'
  if (status.active) return 'CONECTANDO'
  return 'DESCONECTADO'
}

function formatJid(jid) {
  if (!jid) return '—'
  // Baileys devuelve `5491155550101:12@s.whatsapp.net`; nos quedamos con el número.
  const digits = String(jid).split('@')[0].split(':')[0]
  return digits ? `+${digits}` : jid
}

function formatTimestamp(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

function WhatsAppView() {
  const [status, setStatus] = useState(INITIAL_STATUS)
  const [qrDataUrl, setQrDataUrl] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(null)
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const nextStatus = await getWhatsAppStatus()
      setStatus({
        enabled: Boolean(nextStatus.enabled),
        active: Boolean(nextStatus.active),
        connected: Boolean(nextStatus.connected),
        user: nextStatus.user ?? null,
        qrAvailable: Boolean(nextStatus.qrAvailable),
        lastDisconnectAt: nextStatus.lastDisconnectAt ?? null,
        lastError: nextStatus.lastError ?? null,
      })

      if (!nextStatus.connected && nextStatus.qrAvailable) {
        const { qr } = await getWhatsAppQr()
        setQrDataUrl(qr ?? null)
      } else {
        setQrDataUrl(null)
      }

      setError(null)
    } catch (err) {
      setError(err?.message || 'No se pudo consultar el estado de WhatsApp.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true

    const poll = async () => {
      if (!active) return
      await refresh()
    }

    poll()
    const timer = setInterval(poll, POLL_INTERVAL_MS)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refresh])

  async function applyToggle(next) {
    setPending(true)
    setError(null)
    try {
      const nextStatus = next ? await startWhatsApp() : await stopWhatsApp()
      setStatus({
        enabled: Boolean(nextStatus.enabled),
        active: Boolean(nextStatus.active),
        connected: Boolean(nextStatus.connected),
        user: nextStatus.user ?? null,
        qrAvailable: Boolean(nextStatus.qrAvailable),
        lastDisconnectAt: nextStatus.lastDisconnectAt ?? null,
        lastError: nextStatus.lastError ?? null,
      })
      if (!next) {
        setQrDataUrl(null)
      }
    } catch (err) {
      setError(err?.message || 'No se pudo cambiar el estado del escuchador.')
    } finally {
      setPending(false)
    }
  }

  function handleToggle(next) {
    if (!next && status.connected) {
      setConfirmDisconnect(true)
      return
    }
    applyToggle(next)
  }

  function handleConfirmDisconnect() {
    setConfirmDisconnect(false)
    applyToggle(false)
  }

  const estado = deriveEstado(status)
  const toggleDisabled = loading || pending || !status.enabled

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full ${
                status.active ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-500'
              }`}
            >
              <ChatIcon className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Conexión WhatsApp</h2>
              <p className="text-sm text-slate-500">Escuchador de pedidos · Baileys</p>
            </div>
          </div>
          <StatusBadge estado={estado} />
        </div>

        <div className="mt-6 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
          <div>
            <p className="text-sm font-medium text-slate-900">Escuchador</p>
            <p className="text-xs text-slate-500">
              {loading
                ? 'Consultando estado...'
                : !status.enabled
                  ? 'Deshabilitado en el servidor (WHATSAPP_ENABLED=false)'
                  : status.active
                    ? 'Activo'
                    : 'Inactivo'}
            </p>
          </div>
          <Toggle
            checked={status.active}
            disabled={toggleDisabled}
            onChange={handleToggle}
            label="Activar escuchador"
            activeClassName="bg-emerald-500"
          />
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </div>
        )}

        {status.lastError && !error && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {status.lastError}
          </div>
        )}

        <div className="mt-6 grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
          <div className="flex items-start justify-center md:justify-start">
            {estado === 'DESCONECTADO' && (
              <div className="flex h-56 w-56 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 text-center">
                <QrIcon className="h-10 w-10 text-slate-300" />
                <p className="text-sm font-medium text-slate-500">QR no disponible</p>
                <p className="text-xs text-slate-400">
                  {status.enabled
                    ? 'Activá el escuchador para generar el código.'
                    : 'Habilitá WHATSAPP_ENABLED=true en server/.env para vincular.'}
                </p>
              </div>
            )}

            {estado === 'CONECTANDO' && (
              <div className="flex h-56 w-56 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-sky-200 bg-sky-50 px-6 text-center">
                <QrIcon className="h-10 w-10 animate-pulse text-sky-400" />
                <p className="text-sm font-medium text-sky-700">Iniciando conexión...</p>
                <p className="text-xs text-sky-600">
                  Esperando respuesta o generación del código QR.
                </p>
              </div>
            )}

            {estado === 'ESPERANDO_QR' &&
              (qrDataUrl ? (
                <div className="flex h-56 w-56 items-center justify-center rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <img
                    src={qrDataUrl}
                    alt="Código QR para vincular WhatsApp"
                    className="h-full w-full object-contain"
                  />
                </div>
              ) : (
                <div className="flex h-56 w-56 flex-col items-center justify-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-6 text-center">
                  <QrIcon className="h-10 w-10 animate-pulse text-amber-500" />
                  <p className="text-sm font-medium text-amber-700">Cargando QR...</p>
                </div>
              ))}

            {estado === 'CONECTADO' && (
              <div className="flex h-56 w-56 flex-col items-center justify-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-6 text-center">
                <CheckIcon className="h-10 w-10 text-emerald-500" />
                <p className="text-sm font-semibold text-emerald-700">Dispositivo vinculado</p>
                <p className="text-xs text-emerald-600">Sesión activa en el middleware.</p>
              </div>
            )}
          </div>

          <div>
            <h3 className="text-sm font-semibold text-slate-900">Guía de vinculación</h3>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-slate-600">
              <li>Abrí WhatsApp en tu teléfono.</li>
              <li>
                Entrá a <span className="font-medium text-slate-900">Dispositivos vinculados</span>.
              </li>
              <li>
                Tocá <span className="font-medium text-slate-900">Vincular un dispositivo</span>.
              </li>
              <li>Escaneá el código QR que aparece en esta pantalla.</li>
            </ol>

            <button
              type="button"
              onClick={refresh}
              disabled={loading || pending}
              className="mt-5 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Actualizar estado
            </button>
          </div>
        </div>
      </div>

      <aside className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h3 className="text-sm font-semibold text-slate-900">Resumen de sesión</h3>
        <dl className="mt-4 space-y-3 text-sm">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Estado</dt>
            <dd className="font-medium text-slate-900">
              {estado === 'CONECTADO'
                ? 'Vinculado'
                : estado === 'ESPERANDO_QR'
                  ? 'Esperando QR'
                  : estado === 'CONECTANDO'
                    ? 'Conectando'
                    : 'Sin sesión'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Habilitado</dt>
            <dd className="font-medium text-slate-900">{status.enabled ? 'Sí' : 'No'}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Número</dt>
            <dd className="font-mono text-xs text-slate-600">
              {formatJid(status.user?.id)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Cuenta</dt>
            <dd className="truncate font-medium text-slate-900">
              {status.user?.name || '—'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Última desconexión</dt>
            <dd className="text-xs text-slate-600">
              {formatTimestamp(status.lastDisconnectAt)}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Origen de datos</dt>
            <dd className="font-medium text-emerald-600">API</dd>
          </div>
        </dl>
      </aside>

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

export default WhatsAppView
