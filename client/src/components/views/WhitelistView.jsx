import { useCallback, useEffect, useState } from 'react'
import {
  createContact,
  deleteContact,
  listContacts,
  syncContacts,
  updateContact,
  updateWhitelist,
} from '../../lib/api.js'
import { ALLOWED_TYPES, formatPhone, isValidType, toCanonicalPhone } from '../../lib/validation.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import Toggle from '../Toggle.jsx'

const TYPE_STYLES = {
  PROVEEDOR: 'border-sky-200 bg-sky-100 text-sky-700',
  CLIENTE: 'border-fuchsia-200 bg-fuchsia-100 text-fuchsia-700',
}

function normalizeText(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
}

function WhitelistView() {
  const [contacts, setContacts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pendingId, setPendingId] = useState(null)
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastRefresh, setLastRefresh] = useState(null)

  const applyContacts = useCallback((items) => {
    setContacts(items)
    setLastRefresh(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }))
  }, [])

  // Recarga manual (botón "Actualizar"): acá sí mostramos el spinner.
  const loadContacts = useCallback(async () => {
    try {
      applyContacts(await listContacts())
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [applyContacts])

  // Carga inicial: el `setState` va dentro de callbacks, nunca síncrono en el
  // cuerpo del efecto, porque `react-hooks/set-state-in-effect` lo rechaza.
  // El flag `active` evita escribir estado si el componente se desmontó.
  useEffect(() => {
    let active = true
    listContacts()
      .then((items) => {
        if (active) applyContacts(items)
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [applyContacts])

  const filtered = contacts.filter((contact) => {
    const q = normalizeText(query.trim())
    if (!q) return true

    const nameMatches = normalizeText(contact.name).includes(q)
    const digitsQuery = query.replace(/\D/g, '')
    const phoneMatches =
      digitsQuery.length > 0 && contact.phoneWA.replace(/\D/g, '').includes(digitsQuery)

    return nameMatches || phoneMatches
  })

  const whitelistedCount = contacts.filter((contact) => contact.inWhitelist).length

  async function toggleContact(id, next) {
    if (pendingId !== null) return

    const previous = contacts.find((contact) => contact.id === id)?.inWhitelist
    setPendingId(id)
    setError('')

    // 1. Pintar el cambio ya (optimista)
    setContacts((prev) =>
      prev.map((contact) => (contact.id === id ? { ...contact, inWhitelist: next } : contact)),
    )

    try {
      // 2. Pedírselo al servidor
      const { item } = await updateWhitelist(id, next)
      // 3. Reconciliar con la fila real que devolvió el backend
      setContacts((prev) => prev.map((contact) => (contact.id === id ? item : contact)))
    } catch (err) {
      // 4. Si falló, volver atrás
      setContacts((prev) =>
        prev.map((contact) =>
          contact.id === id ? { ...contact, inWhitelist: previous } : contact,
        ),
      )
      setError(`No se pudo guardar el cambio: ${err.message}`)
    } finally {
      setPendingId(null)
    }
  }

  async function removeContact(id) {
    if (deletingId !== null) return

    setDeletingId(id)
    setError('')
    try {
      await deleteContact(id)
      setContacts((prev) => prev.filter((contact) => contact.id !== id))
    } catch (err) {
      setError(`No se pudo eliminar el contacto: ${err.message}`)
    } finally {
      setDeletingId(null)
      setDeleteTarget(null)
    }
  }

  // Lanza si el backend rechaza el guardado: el modal muestra el error y queda abierto.
  async function saveContact(form) {
    if (!isValidType(form.type)) {
      throw new Error('Tipo inválido: solo se aceptan CLIENTE o PROVEEDOR.')
    }

    const payload = {
      name: form.name,
      phoneWA: form.phoneWA,
      type: form.type,
    }

    if (form.id) {
      const { item } = await updateContact(form.id, payload)
      setContacts((prev) => prev.map((contact) => (contact.id === form.id ? item : contact)))
    } else {
      // Un contacto nuevo desde esta pantalla arranca autorizado en la whitelist;
      // el toggle de la tabla lo puede desactivar después.
      const { item } = await createContact({ ...payload, inWhitelist: true })
      setContacts((prev) =>
        [...prev, item].sort((a, b) => a.name.localeCompare(b.name, 'es')),
      )
    }
  }

  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    setError('')
    try {
      await syncContacts()
      await loadContacts()
    } catch (err) {
      setError(`No se pudo sincronizar con EspoCRM: ${err.message}`)
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <span>{loading ? 'Cargando…' : `${contacts.length} contactos`}</span>
          <span className="text-slate-300">·</span>
          <span>{loading ? '…' : `${whitelistedCount} autorizados`}</span>
          {lastRefresh && (
            <>
              <span className="text-slate-300">·</span>
              <span>Última actualización {lastRefresh}</span>
            </>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setModal({ mode: 'create' })}
            disabled={deletingId !== null}
            className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:border-slate-400 hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
          >
            Agregar contacto
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300 disabled:text-white/80"
          >
            {refreshing ? 'Actualizando…' : 'Actualizar'}
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <SearchIcon className="h-5 w-5 shrink-0 text-slate-400" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar por nombre o teléfono…"
          className="w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
        />
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full min-w-160 text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3 font-medium">Nombre</th>
              <th className="px-4 py-3 font-medium">Teléfono WhatsApp</th>
              <th className="px-4 py-3 font-medium">Tipo</th>
              <th className="px-4 py-3 font-medium">En whitelist</th>
              <th className="px-4 py-3 text-right font-medium">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-500"
                >
                  Cargando contactos…
                </td>
              </tr>
            )}

            {filtered.map((contact) => (
              <tr
                key={contact.id}
                className="border-t border-slate-100 hover:bg-slate-50"
              >
                <td className="px-4 py-3 font-medium text-slate-900">{contact.name}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-600">
                  {formatPhone(contact.phoneWA)}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      TYPE_STYLES[contact.type] ?? 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {contact.type}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <Toggle
                    disabled={pendingId === contact.id}
                    checked={contact.inWhitelist}
                    onChange={(next) => toggleContact(contact.id, next)}
                    label={`Whitelist de ${contact.name}`}
                    activeClassName="bg-emerald-500"
                  />
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setModal({ mode: 'edit', contact })}
                      disabled={deletingId !== null}
                      className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-violet-600 transition enabled:hover:bg-violet-50 enabled:hover:text-violet-800 disabled:cursor-not-allowed disabled:text-violet-300"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(contact)}
                      disabled={deletingId !== null}
                      className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 enabled:hover:text-rose-800 disabled:cursor-not-allowed disabled:text-rose-300"
                    >
                      Eliminar
                    </button>
                  </div>
                </td>
              </tr>
            ))}

            {!loading && filtered.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-500"
                >
                  {contacts.length === 0
                    ? 'Todavía no hay contactos sincronizados. Usá “Actualizar” para traerlos de EspoCRM.'
                    : `No hay contactos que coincidan con “${query}”.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <ContactModal
          contact={modal.mode === 'edit' ? modal.contact : null}
          onClose={() => setModal(null)}
          onSave={saveContact}
        />
      )}

      {deleteTarget && (
        <ConfirmDialog
          danger
          title="Eliminar contacto"
          message={`¿Seguro que querés eliminar a “${deleteTarget.name}” de la whitelist? Esta acción no se puede deshacer.`}
          confirmLabel={deletingId === deleteTarget.id ? 'Eliminando…' : 'Sí, eliminar'}
          cancelLabel="Cancelar"
          disabled={deletingId !== null}
          onCancel={() => {
            if (deletingId === null) setDeleteTarget(null)
          }}
          onConfirm={() => removeContact(deleteTarget.id)}
        />
      )}
    </section>
  )
}

function ContactModal({ contact, onClose, onSave }) {
  const [form, setForm] = useState({
    id: contact?.id ?? null,
    name: contact?.name ?? '',
    phoneWA: contact?.phoneWA ?? '',
    type: isValidType(contact?.type) ? contact.type : 'CLIENTE',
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
      setError('Ingresá un nombre.')
      return
    }

    if (!isValidType(form.type)) {
      setError('Tipo inválido: solo se aceptan CLIENTE o PROVEEDOR.')
      return
    }

    const canonicalPhone = toCanonicalPhone(form.phoneWA)
    if (!canonicalPhone) {
      setError(
        'Teléfono inválido. Usá un móvil argentino (con o sin +54 9). Ej.: +54 9 11 5555-0101.',
      )
      return
    }

    setSaving(true)
    setError('')
    try {
      await onSave({
        ...form,
        name: form.name.trim(),
        phoneWA: canonicalPhone,
      })
      onClose()
    } catch (err) {
      setError(err.message || 'No se pudo guardar el contacto.')
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold text-slate-900">
            {contact ? 'Editar contacto' : 'Agregar contacto'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded p-1 text-slate-400 transition enabled:hover:bg-slate-100 enabled:hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Cerrar"
          >
            ✕
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="mt-4 space-y-4"
        >
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Nombre</span>
            <input
              required
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Teléfono WhatsApp</span>
            <input
              required
              value={form.phoneWA}
              onChange={(event) => update('phoneWA', event.target.value)}
              placeholder="+5491155550101"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
            <span className="mt-1 block text-xs text-slate-400">
              Acepta +54 9, 00 o formato local: se normaliza y guarda solo con dígitos. Ej.: +54
              9 11 5555-0101
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Tipo</span>
            <select
              value={form.type}
              onChange={(event) => update('type', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              {ALLOWED_TYPES.map((type) => (
                <option
                  key={type}
                  value={type}
                >
                  {type}
                </option>
              ))}
            </select>
          </label>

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
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function SearchIcon(props) {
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
        cx="11"
        cy="11"
        r="7"
      />
      <path d="m20 20-3.5-3.5" />
    </svg>
  )
}

export default WhitelistView
