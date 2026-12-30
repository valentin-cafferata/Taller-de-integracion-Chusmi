import { useCallback, useEffect, useState } from 'react'
import {
  createUser,
  listUsers,
  updateUser,
} from '../../lib/api.js'
import { useAuth } from '../../lib/authContext.js'
import { useNotifications } from '../../lib/notificationsContext.js'
import UserAvatar from '../UserAvatar.jsx'

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

const EMPTY_FORM = { name: '', email: '', password: '' }

function UsersSettings() {
  const { user: currentUser } = useAuth()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(EMPTY_FORM)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const { notify } = useNotifications()

  const refresh = useCallback(async () => {
    const items = await listUsers()
    setUsers(items)
  }, [])

  useEffect(() => {
    let active = true
    listUsers()
      .then((items) => {
        if (!active) return
        setUsers(items)
        setLoadError('')
      })
      .catch((err) => {
        if (!active) return
        setLoadError(err?.message || 'No se pudieron cargar los usuarios.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function handleCreate(event) {
    event.preventDefault()
    setCreating(true)
    try {
      const created = await createUser(form)
      await refresh()
      setForm(EMPTY_FORM)
      notify({
        type: 'success',
        title: 'Usuario creado',
        message: `Usuario creado: ${created.name} (${created.email}).`,
      })
    } catch (err) {
      notify({
        type: 'error',
        title: 'No se pudo crear el usuario',
        message: err?.message || 'No se pudo crear el usuario.',
      })
    } finally {
      setCreating(false)
    }
  }

  async function handleSaveEdit(event) {
    event.preventDefault()
    if (!editing) return
    const payload = { name: editing.name }
    if (editing.password) payload.password = editing.password
    try {
      await updateUser(editing.id, payload)
      await refresh()
      setEditing(null)
      notify({
        type: 'success',
        title: 'Usuario actualizado',
        message: 'Usuario actualizado.',
      })
    } catch (err) {
      notify({
        type: 'error',
        title: 'No se pudo actualizar el usuario',
        message: err?.message || 'No se pudo actualizar el usuario.',
      })
    }
  }

  async function handleToggleActive(target) {
    try {
      await updateUser(target.id, { active: !target.active })
      await refresh()
      notify({
        type: 'success',
        title: target.active ? 'Usuario desactivado' : 'Usuario activado',
        message: `${target.name} ahora está ${target.active ? 'inactivo' : 'activo'}.`,
      })
    } catch (err) {
      notify({
        type: 'error',
        title: 'No se pudo cambiar el estado del usuario',
        message: err?.message || 'No se pudo cambiar el estado del usuario.',
      })
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">
          Nuevo usuario
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          Creá una cuenta local con email y contraseña. Todos los usuarios tienen
          rol administrador y acceden a los mismos datos de la vinoteca.
        </p>

        <form
          onSubmit={handleCreate}
          className="mt-4 grid gap-3 sm:grid-cols-4"
        >
          <input
            type="text"
            value={form.name}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, name: event.target.value }))
            }
            placeholder="Nombre y apellido"
            maxLength={120}
            required
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
          <input
            type="email"
            value={form.email}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, email: event.target.value }))
            }
            placeholder="email@vinotecasakura.com"
            maxLength={190}
            required
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
          <input
            type="password"
            value={form.password}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, password: event.target.value }))
            }
            placeholder="Contraseña (mín. 8)"
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            required
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
          />
          <button
            type="submit"
            disabled={creating}
            className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {creating ? 'Creando...' : 'Crear usuario'}
          </button>
        </form>

      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">Usuarios</h2>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500">
            {users.length} {users.length === 1 ? 'usuario' : 'usuarios'}
          </span>
        </div>

        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">
            Cargando usuarios...
          </p>
        ) : loadError ? (
          <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {loadError}
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-3 py-2">Usuario</th>
                  <th className="px-3 py-2">Acceso</th>
                  <th className="px-3 py-2">Último acceso</th>
                  <th className="px-3 py-2">Estado</th>
                  <th className="px-3 py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50"
                  >
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <UserAvatar
                          user={item}
                          className="h-8 w-8 text-xs"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-800">
                            {item.name}
                            {item.id === currentUser?.id && (
                              <span className="ml-1.5 rounded-full bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">
                                Vos
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {item.email}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-600">
                      {[item.hasPassword && 'Contraseña', item.hasGoogle && 'Google']
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs text-slate-500">
                      {formatDateTime(item.lastLoginAt)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          item.active
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {item.active ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setEditing({
                              id: item.id,
                              name: item.name,
                              password: '',
                            })
                          }
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(item)}
                          disabled={item.id === currentUser?.id && item.active}
                          className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {item.active ? 'Desactivar' : 'Activar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
          >
            <h3 className="text-base font-semibold text-slate-900">
              Editar usuario
            </h3>
            <div className="mt-4 space-y-3">
              <div>
                <label
                  htmlFor="edit-user-name"
                  className="text-sm font-medium text-slate-700"
                >
                  Nombre
                </label>
                <input
                  id="edit-user-name"
                  type="text"
                  value={editing.name}
                  onChange={(event) =>
                    setEditing((prev) => ({ ...prev, name: event.target.value }))
                  }
                  maxLength={120}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                />
              </div>
              <div>
                <label
                  htmlFor="edit-user-password"
                  className="text-sm font-medium text-slate-700"
                >
                  Nueva contraseña
                </label>
                <input
                  id="edit-user-password"
                  type="password"
                  value={editing.password}
                  onChange={(event) =>
                    setEditing((prev) => ({
                      ...prev,
                      password: event.target.value,
                    }))
                  }
                  placeholder="Dejala vacía para no cambiarla"
                  minLength={8}
                  maxLength={128}
                  autoComplete="new-password"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700"
              >
                Guardar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default UsersSettings
