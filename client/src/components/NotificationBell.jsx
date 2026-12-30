import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useNotifications } from '../lib/notificationsContext.js'

const TYPE_STYLES = {
  success: {
    icon: 'border-emerald-200 bg-emerald-50 text-emerald-600',
    label: 'Operación completada',
  },
  error: {
    icon: 'border-rose-200 bg-rose-50 text-rose-600',
    label: 'No se pudo completar',
  },
  warning: {
    icon: 'border-amber-200 bg-amber-50 text-amber-700',
    label: 'Advertencia',
  },
  info: {
    icon: 'border-sky-200 bg-sky-50 text-sky-600',
    label: 'Información',
  },
}

function formatTime(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

function NotificationBell() {
  const {
    notifications,
    systemAlerts,
    unreadCount,
    markAllRead,
    removeNotification,
    clearNotifications,
  } = useNotifications()
  const [open, setOpen] = useState(false)
  const containerRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined

    const handlePointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  function handleToggle() {
    if (!open) markAllRead()
    setOpen((previous) => !previous)
  }

  const totalCount = systemAlerts.length + notifications.length
  const countParts = []
  if (systemAlerts.length > 0) {
    countParts.push(
      `${systemAlerts.length} ${systemAlerts.length === 1 ? 'advertencia' : 'advertencias'}`,
    )
  }
  if (notifications.length > 0) {
    countParts.push(
      `${notifications.length} ${notifications.length === 1 ? 'notificación' : 'notificaciones'}`,
    )
  }

  return (
    <div
      ref={containerRef}
      className="relative"
    >
      <button
        type="button"
        onClick={handleToggle}
        aria-label={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : 'Notificaciones'
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        className={`relative cursor-pointer rounded-lg border p-2 transition ${
          open
            ? 'border-violet-200 bg-violet-50 text-violet-700'
            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
      >
        <BellIcon className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notificaciones"
          className="fixed right-4 top-28 z-40 flex max-h-[70vh] w-[min(24rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl md:top-20"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Notificaciones</h2>
              <p className="text-xs text-slate-400">
                {totalCount === 0
                  ? 'Sin novedades'
                  : countParts.join(' · ')}
              </p>
            </div>
            {notifications.length > 0 && (
              <button
                type="button"
                onClick={clearNotifications}
                className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
              >
                Vaciar
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            {totalCount === 0 ? (
              <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                <BellIcon className="h-8 w-8 text-slate-300" />
                <p className="text-sm font-medium text-slate-600">No hay notificaciones.</p>
                <p className="text-xs text-slate-400">
                  Acá vas a ver los cambios y acciones que se apliquen correctamente.
                </p>
              </div>
            ) : (
              <div>
                {systemAlerts.length > 0 && (
                  <div>
                    <p className="bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Advertencias del sistema
                    </p>
                    <ul className="divide-y divide-slate-100">
                      {systemAlerts.map((alert) => {
                        const styles = TYPE_STYLES[alert.type] ?? TYPE_STYLES.warning
                        return (
                          <li
                            key={`alert-${alert.id}`}
                            className="flex items-start gap-3 px-4 py-3"
                          >
                            <span
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${styles.icon}`}
                            >
                              <AlertIcon className="h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-700">
                                {alert.title ?? styles.label}
                              </p>
                              {alert.message && (
                                <p className="mt-0.5 text-sm leading-snug text-slate-600">
                                  {alert.message}
                                </p>
                              )}
                              <Link
                                to="/ayuda/"
                                onClick={() => setOpen(false)}
                                className="mt-1.5 inline-block text-xs font-medium text-violet-600 transition hover:text-violet-800"
                              >
                                Ver ayuda
                              </Link>
                            </div>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}

                {notifications.length > 0 && (
                  <div>
                    {systemAlerts.length > 0 && (
                      <p className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Actividad reciente
                      </p>
                    )}
                    <ul className="divide-y divide-slate-100">
                      {notifications.map((item) => {
                        const styles = TYPE_STYLES[item.type] ?? TYPE_STYLES.success
                        return (
                          <li
                            key={item.id}
                            className="flex items-start gap-3 px-4 py-3"
                          >
                            <span
                              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${styles.icon}`}
                            >
                              {item.type === 'success' ? (
                                <CheckIcon className="h-4 w-4" />
                              ) : item.type === 'error' ? (
                                <AlertIcon className="h-4 w-4" />
                              ) : (
                                <InfoIcon className="h-4 w-4" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-slate-700">
                                {item.title ?? styles.label}
                              </p>
                              <p className="mt-0.5 text-sm leading-snug text-slate-600">
                                {item.message}
                              </p>
                              {item.details.length > 0 && (
                                <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-slate-500">
                                  {item.details.map((detail, index) => (
                                    <li key={`${item.id}-${index}`}>{detail}</li>
                                  ))}
                                </ul>
                              )}
                              <p className="mt-1 text-[11px] text-slate-400">
                                {formatTime(item.createdAt)}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeNotification(item.id)}
                              aria-label="Quitar notificación"
                              className="cursor-pointer rounded-md p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-600"
                            >
                              <CloseIcon className="h-3.5 w-3.5" />
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function BellIcon(props) {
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
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
      <path d="M13.7 21a2 2 0 0 1-3.4 0" />
    </svg>
  )
}

function CheckIcon(props) {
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
      <path d="m5 12 4.5 4.5L19 7" />
    </svg>
  )
}

function AlertIcon(props) {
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
      <path d="M12 8v5M12 16h.01" />
      <path d="M10.3 3.9 2.4 17.1A2 2 0 0 0 4.1 20h15.8a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    </svg>
  )
}

function InfoIcon(props) {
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
      <circle
        cx="12"
        cy="12"
        r="9"
      />
      <path d="M12 11v5M12 8h.01" />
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
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

export default NotificationBell
