import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { getHelpOverview } from '../lib/api.js'

const POLL_INTERVAL_MS = 15000

const LEVEL_STYLES = {
  error: 'border-rose-200 bg-rose-50 text-rose-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-900',
}

const LEVEL_ICON_STYLES = {
  error: 'bg-rose-100 text-rose-600',
  warning: 'bg-amber-100 text-amber-700',
}

function normalizePath(pathname) {
  if (!pathname) return '/'
  return pathname.endsWith('/') ? pathname : `${pathname}/`
}

function SystemAlerts() {
  const location = useLocation()
  const [alerts, setAlerts] = useState([])
  const [dismissed, setDismissed] = useState([])

  useEffect(() => {
    let active = true

    const load = async () => {
      try {
        const overview = await getHelpOverview()
        if (!active) return
        const next = Array.isArray(overview?.alerts) ? overview.alerts : []
        setAlerts(next)
        setDismissed((previous) => previous.filter((id) => next.some((alert) => alert.id === id)))
      } catch {
        if (!active) return
        setAlerts([
          {
            id: 'api-unreachable',
            level: 'error',
            title: 'Sin conexión con el servidor',
            message:
              'No se pudo consultar el estado del sistema. Verificá que el middleware esté activo.',
          },
        ])
      }
    }

    load()
    const timer = setInterval(load, POLL_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  // En la vista de Ayuda las fallas se muestran con detalle; evitamos duplicarlas.
  if (normalizePath(location.pathname) === '/ayuda/') return null

  const visibleAlerts = alerts.filter((alert) => !dismissed.includes(alert.id))
  if (visibleAlerts.length === 0) return null

  return (
    <div
      className="mb-4 space-y-2 print:hidden"
      role="status"
      aria-live="polite"
    >
      {visibleAlerts.map((alert) => {
        const level = alert.level === 'error' ? 'error' : 'warning'
        return (
          <div
            key={alert.id}
            className={`flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3 text-sm shadow-sm ${
              LEVEL_STYLES[level]
            }`}
          >
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                LEVEL_ICON_STYLES[level]
              }`}
            >
              <AlertIcon className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{alert.title}</p>
              <p className="mt-0.5 text-xs leading-relaxed opacity-90">{alert.message}</p>
            </div>
            <Link
              to="/ayuda/"
              className="shrink-0 rounded-lg border border-current/20 bg-white/70 px-3 py-1.5 text-xs font-medium transition hover:bg-white"
            >
              Ver ayuda
            </Link>
            <button
              type="button"
              onClick={() => setDismissed((previous) => [...previous, alert.id])}
              aria-label={`Descartar notificación: ${alert.title}`}
              className="cursor-pointer rounded-lg p-1.5 opacity-70 transition hover:bg-white/70 hover:opacity-100"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        )
      })}
    </div>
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

export default SystemAlerts
