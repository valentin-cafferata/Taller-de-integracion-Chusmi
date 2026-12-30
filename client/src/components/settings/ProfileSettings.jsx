import { useState } from 'react'
import { useAuth } from '../../lib/authContext.js'
import UserAvatar from '../UserAvatar.jsx'

const VIEW_OPTIONS = [
  { id: 'whatsapp', label: 'WhatsApp / Escuchador' },
  { id: 'whitelist', label: 'Whitelist' },
  { id: 'conciliacion', label: 'Conciliación' },
  { id: 'pedidos', label: 'Pedidos en Tránsito' },
  { id: 'historial', label: 'Historial' },
  { id: 'caja', label: 'Caja POS' },
  { id: 'stock', label: 'Stock' },
  { id: 'reportes', label: 'Reportes' },
  { id: 'ayuda', label: 'Ayuda' },
  { id: 'configuracion', label: 'Configuración' },
]

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export default function ProfileSettings() {
  const { user, updateProfile } = useAuth()
  const [name, setName] = useState(user?.name ?? '')
  const [cashierName, setCashierName] = useState(
    user?.preferences?.cashierName ?? '',
  )
  const [defaultView, setDefaultView] = useState(
    user?.preferences?.defaultView ?? 'whatsapp',
  )
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)

  async function handleSubmit(event) {
    event.preventDefault()
    setSaving(true)
    setFeedback(null)
    try {
      await updateProfile({
        name,
        preferences: {
          cashierName: cashierName.trim(),
          defaultView,
        },
      })
      setFeedback({
        type: 'success',
        message: 'Perfil y preferencias guardados.',
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.message || 'No se pudo guardar el perfil.',
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-4">
          <UserAvatar
            user={user}
            className="h-14 w-14 text-base"
          />
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">
              {user?.name}
            </h2>
            <p className="truncate text-sm text-slate-500">{user?.email}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-violet-700">
                {user?.role ?? 'ADMIN'}
              </span>
              {user?.hasPassword && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  Contraseña
                </span>
              )}
              {user?.hasGoogle && (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                  Google
                </span>
              )}
            </div>
          </div>
        </div>
        <p className="mt-4 text-xs text-slate-500">
          Último acceso: {formatDateTime(user?.lastLoginAt)}
        </p>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Datos y preferencias
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          El nombre de cajero se propone al abrir un turno de Caja y la vista
          inicial se usa cuando entrás al panel desde la raíz.
        </p>

        <form
          onSubmit={handleSubmit}
          className="mt-5 grid gap-4 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <label
              htmlFor="profile-name"
              className="text-sm font-medium text-slate-700"
            >
              Nombre
            </label>
            <input
              id="profile-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              required
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </div>

          <div>
            <label
              htmlFor="profile-cashier"
              className="text-sm font-medium text-slate-700"
            >
              Nombre de cajero
            </label>
            <input
              id="profile-cashier"
              type="text"
              value={cashierName}
              onChange={(event) => setCashierName(event.target.value)}
              maxLength={120}
              placeholder={user?.name ?? 'Ej. Lucas Pérez'}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
            <p className="mt-1 text-xs text-slate-400">
              Si lo dejás vacío se usa tu nombre.
            </p>
          </div>

          <div>
            <label
              htmlFor="profile-default-view"
              className="text-sm font-medium text-slate-700"
            >
              Vista inicial
            </label>
            <select
              id="profile-default-view"
              value={defaultView}
              onChange={(event) => setDefaultView(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              {VIEW_OPTIONS.map((option) => (
                <option
                  key={option.id}
                  value={option.id}
                >
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {feedback && (
            <div
              className={`sm:col-span-2 rounded-lg border px-3 py-2 text-sm ${
                feedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {feedback.message}
            </div>
          )}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
