import { useEffect, useRef, useState } from 'react'
import { mockContacts } from '../../data/mockData.js'
import { ALLOWED_TIPOS, formatPhone, isValidPhone, isValidTipo } from '../../lib/validation.js'
import ConfirmDialog from '../ConfirmDialog.jsx'
import Toggle from '../Toggle.jsx'

const TIPO_STYLES = {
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
  const [contacts, setContacts] = useState(() => mockContacts.map((contact) => ({ ...contact })))
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [lastRefresh, setLastRefresh] = useState(null)
  const refreshTimer = useRef(null)

  useEffect(() => () => clearTimeout(refreshTimer.current), [])

  const filtered = contacts.filter((contact) => {
    const q = normalizeText(query.trim())
    if (!q) return true

    const nameMatches = normalizeText(contact.nombre).includes(q)
    const digitsQuery = query.replace(/\D/g, '')
    const phoneMatches =
      digitsQuery.length > 0 && contact.telefono_wa.replace(/\D/g, '').includes(digitsQuery)

    return nameMatches || phoneMatches
  })

  const autorizados = contacts.filter((contact) => contact.en_whitelist).length

  function toggleContact(id, next) {
    setContacts((prev) =>
      prev.map((contact) => (contact.id === id ? { ...contact, en_whitelist: next } : contact)),
    )
  }

  function removeContact(id) {
    setContacts((prev) => prev.filter((contact) => contact.id !== id))
  }

  function saveContact(form) {
    if (!isValidTipo(form.tipo)) return

    setContacts((prev) => {
      if (form.id) {
        return prev.map((contact) => (contact.id === form.id ? { ...contact, ...form } : contact))
      }
      const nextId = Math.max(0, ...prev.map((contact) => contact.id)) + 1
      return [...prev, { ...form, id: nextId, en_whitelist: true }]
    })
    setModal(null)
  }

  function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    refreshTimer.current = setTimeout(() => {
      setRefreshing(false)
      setLastRefresh(new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }))
    }, 1200)
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
          <span>{contacts.length} contactos</span>
          <span className="text-slate-300">·</span>
          <span>{autorizados} autorizados</span>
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
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
          >
            Agregar contacto
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {refreshing ? 'Actualizando…' : 'Actualizar'}
          </button>
        </div>
      </div>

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
        <table className="w-full min-w-[640px] text-left text-sm">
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
            {filtered.map((contact) => (
              <tr
                key={contact.id}
                className="border-t border-slate-100 hover:bg-slate-50"
              >
                <td className="px-4 py-3 font-medium text-slate-900">{contact.nombre}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-600">
                  {formatPhone(contact.telefono_wa)}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      TIPO_STYLES[contact.tipo] ?? 'border-slate-200 bg-slate-100 text-slate-600'
                    }`}
                  >
                    {contact.tipo}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <Toggle
                    checked={contact.en_whitelist}
                    onChange={(next) => toggleContact(contact.id, next)}
                    label={`Whitelist de ${contact.nombre}`}
                    activeClassName="bg-emerald-500"
                  />
                </td>
                <td className="px-4 py-3">
                  <div className="flex justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setModal({ mode: 'edit', contact })}
                      className="text-xs font-medium text-violet-600 hover:text-violet-800"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(contact)}
                      className="text-xs font-medium text-rose-600 hover:text-rose-800"
                    >
                      Eliminar
                    </button>
                  </div>
                </td>
              </tr>
            ))}

            {filtered.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-10 text-center text-sm text-slate-500"
                >
                  No hay contactos que coincidan con “{query}”.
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
          message={`¿Seguro que querés eliminar a “${deleteTarget.nombre}” de la whitelist? Esta acción no se puede deshacer.`}
          confirmLabel="Sí, eliminar"
          cancelLabel="Cancelar"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            removeContact(deleteTarget.id)
            setDeleteTarget(null)
          }}
        />
      )}
    </section>
  )
}

function ContactModal({ contact, onClose, onSave }) {
  const [form, setForm] = useState({
    id: contact?.id ?? null,
    nombre: contact?.nombre ?? '',
    telefono_wa: contact?.telefono_wa ?? '',
    tipo: isValidTipo(contact?.tipo) ? contact.tipo : 'CLIENTE',
  })
  const [error, setError] = useState('')

  function update(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }))
    setError('')
  }

  function handleSubmit(event) {
    event.preventDefault()

    if (!form.nombre.trim()) {
      setError('Ingresá un nombre.')
      return
    }

    if (!isValidTipo(form.tipo)) {
      setError('Tipo inválido: solo se aceptan CLIENTE o PROVEEDOR.')
      return
    }

    if (!isValidPhone(form.telefono_wa)) {
      setError(
        'Teléfono inválido. Usá formato internacional con código de país. Ej.: +5491155550101.',
      )
      return
    }

    onSave({
      ...form,
      nombre: form.nombre.trim(),
      telefono_wa: form.telefono_wa.trim(),
    })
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
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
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
              value={form.nombre}
              onChange={(event) => update('nombre', event.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Teléfono WhatsApp</span>
            <input
              required
              value={form.telefono_wa}
              onChange={(event) => update('telefono_wa', event.target.value)}
              placeholder="+5491155550101"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            />
            <span className="mt-1 block text-xs text-slate-400">
              Formato internacional E.164 con código de país. Ej.: +5491155550101
            </span>
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Tipo</span>
            <select
              value={form.tipo}
              onChange={(event) => update('tipo', event.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
            >
              {ALLOWED_TIPOS.map((tipo) => (
                <option
                  key={tipo}
                  value={tipo}
                >
                  {tipo}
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
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700"
            >
              Guardar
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
