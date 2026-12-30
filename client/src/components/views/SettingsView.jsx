import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createBackup,
  getBackupDownloadUrl,
  inspectBackupFile,
  listBackups,
  restoreBackupFile,
} from '../../lib/api.js'
import ProfileSettings from '../settings/ProfileSettings.jsx'
import UsersSettings from '../settings/UsersSettings.jsx'

const SECTIONS = [
  { id: 'perfil', label: 'Mi perfil' },
  { id: 'usuarios', label: 'Usuarios' },
  { id: 'backups', label: 'Backups' },
]

const BACKUP_CONTENTS = [
  {
    title: 'Bases de datos',
    description:
      'Dump lógico completo de sakura_middleware y de la base de EspoCRM (esquema y datos).',
  },
  {
    title: 'Configuración',
    description:
      'docker-compose.yml, espocrm/config-override.php y server/.env del entorno actual.',
  },
  {
    title: 'Sesión de WhatsApp',
    description:
      'Credenciales de Baileys (server/auth/) si el número ya está vinculado.',
  },
  {
    title: 'Manifiesto',
    description:
      'manifest.json con fecha de generación, tablas y filas por base, tamaño y SHA-256 de cada archivo.',
  },
]

function formatSize(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return '—'
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(2)} MB`
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

function SettingsView() {
  const [activeSection, setActiveSection] = useState('perfil')
  const [backups, setBackups] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [creating, setCreating] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [inspecting, setInspecting] = useState(false)
  const [pendingRestore, setPendingRestore] = useState(null)
  const [restoring, setRestoring] = useState(false)
  const [restoreFeedback, setRestoreFeedback] = useState(null)
  const fileInputRef = useRef(null)

  const loadBackups = useCallback(async () => {
    setLoading(true)
    try {
      const items = await listBackups()
      setBackups(items)
      setLoadError('')
    } catch (err) {
      setLoadError(err?.message || 'No se pudieron cargar los backups.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadBackups()
  }, [loadBackups])

  async function handleGenerate() {
    setCreating(true)
    setFeedback(null)
    try {
      const created = await createBackup()
      await loadBackups()
      setFeedback({
        type: 'success',
        message: `Backup generado: ${created.filename} (${formatSize(created.sizeBytes)}).`,
      })
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err?.message || 'No se pudo generar el backup.',
      })
    } finally {
      setCreating(false)
    }
  }

  async function handleFileSelected(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setRestoreFeedback(null)
    if (!/\.zip$/i.test(file.name)) {
      setRestoreFeedback({
        type: 'error',
        message: 'Seleccioná un archivo .zip generado por Configuración → Backups.',
      })
      return
    }

    setInspecting(true)
    try {
      const preview = await inspectBackupFile(file)
      setPendingRestore({ file, preview })
    } catch (err) {
      setRestoreFeedback({
        type: 'error',
        message: err?.message || 'No se pudo validar el archivo de backup.',
      })
    } finally {
      setInspecting(false)
    }
  }

  async function handleConfirmRestore() {
    if (!pendingRestore) return
    setRestoring(true)
    setRestoreFeedback(null)
    try {
      const result = await restoreBackupFile(pendingRestore.file)
      setPendingRestore(null)
      setRestoreFeedback({
        type: 'success',
        message: `Backup restaurado correctamente. Se generó el backup de seguridad ${
          result.safetyBackup?.filename ?? 'automático'
        }.`,
        notes: Array.isArray(result.notes) ? result.notes : [],
      })
    } catch (err) {
      setPendingRestore(null)
      setRestoreFeedback({
        type: 'error',
        message: err?.message || 'No se pudo restaurar el backup.',
      })
    } finally {
      await loadBackups()
      setRestoring(false)
    }
  }

  const latest = backups[0] ?? null
  const busy = creating || inspecting || restoring

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {SECTIONS.map((section) => {
          const active = section.id === activeSection
          return (
            <button
              key={section.id}
              type="button"
              onClick={() => setActiveSection(section.id)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                active
                  ? 'bg-violet-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {section.label}
            </button>
          )
        })}
        <span className="ml-auto text-xs text-slate-400">
          Próximamente: Notificaciones e Integraciones
        </span>
      </div>

      {activeSection === 'perfil' && <ProfileSettings />}

      {activeSection === 'usuarios' && <UsersSettings />}

      {activeSection === 'backups' && (
        <>
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Backup completo del sistema
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Genera un archivo ZIP con fecha y hora que podés guardar fuera del
              servidor para restaurar la operación si algo falla.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadBackups}
              disabled={loading || creating}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Actualizar lista
            </button>
            <button
              type="button"
              onClick={handleGenerate}
              disabled={creating}
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {creating ? 'Generando backup...' : 'Generar backup'}
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {BACKUP_CONTENTS.map((item) => (
            <div
              key={item.title}
              className="flex gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3"
            >
              <CheckIcon className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <p className="text-sm font-medium text-slate-800">{item.title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                  {item.description}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
          <WarningIcon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="text-xs leading-relaxed">
            <span className="font-semibold">Contiene credenciales sensibles:</span>{' '}
            incluye <code className="font-mono">server/.env</code> y la sesión de
            WhatsApp. Guardá el ZIP en un lugar seguro y no lo compartas. Cuando se
            incorpore SSO Google, esta sección quedará restringida a administradores.
          </p>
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
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Restaurar backup
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">
              Cargá un archivo ZIP generado desde esta sección para volver a un
              estado anterior. Antes de restaurar se valida el manifiesto y se
              crea un backup de seguridad automático del estado actual.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={handleFileSelected}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <UploadIcon className="h-4 w-4" />
              {inspecting ? 'Validando backup...' : 'Restaurar backup'}
            </button>
          </div>
        </div>

        <div className="mt-4 flex gap-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900">
          <WarningIcon className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p className="text-xs leading-relaxed">
            <span className="font-semibold">Acción destructiva:</span> reemplaza
            las bases de datos <code className="font-mono">sakura_middleware</code>{' '}
            y <code className="font-mono">espocrm</code>, la configuración y la
            sesión de WhatsApp incluidas en el backup. Se genera un backup de
            seguridad antes de tocar nada para poder volver atrás.
          </p>
        </div>

        {restoreFeedback && (
          <div
            className={`mt-4 rounded-lg border px-3 py-2 text-sm ${
              restoreFeedback.type === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <p>{restoreFeedback.message}</p>
            {restoreFeedback.notes?.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                {restoreFeedback.notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Backups disponibles
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Descargá cualquier copia generada desde este equipo.
            </p>
          </div>
          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-500">
            {backups.length} {backups.length === 1 ? 'backup' : 'backups'}
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Total
            </p>
            <p className="mt-1 text-lg font-semibold text-slate-900">
              {backups.length}
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Último backup
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {latest ? formatDateTime(latest.createdAt) : '—'}
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Tamaño del último
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {latest ? formatSize(latest.sizeBytes) : '—'}
            </p>
          </div>
        </div>

        <div className="mt-4">
          {loading && backups.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">
              Cargando backups...
            </p>
          ) : loadError ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={loadBackups}
                className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100"
              >
                Reintentar
              </button>
            </div>
          ) : backups.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
              <p className="text-sm font-medium text-slate-700">
                Todavía no hay backups generados.
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Usá “Generar backup” para crear la primera copia completa del sistema.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-3 py-2">Archivo</th>
                    <th className="px-3 py-2">Fecha</th>
                    <th className="px-3 py-2">Tamaño</th>
                    <th className="px-3 py-2 text-right">Descargar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {backups.map((backup, index) => (
                    <tr
                      key={backup.id}
                      className="hover:bg-slate-50"
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-slate-800">
                            {backup.filename}
                          </span>
                          {index === 0 && (
                            <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-700">
                              Más reciente
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                        {formatDateTime(backup.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                        {formatSize(backup.sizeBytes)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        <a
                          href={getBackupDownloadUrl(backup.id)}
                          download={backup.filename}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-semibold text-violet-700 transition hover:bg-violet-100"
                        >
                          <DownloadIcon className="h-3.5 w-3.5" />
                          Descargar
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                <WarningIcon className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Confirmar restauración
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  Revisá el contenido del backup antes de reemplazar los datos
                  actuales.
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p>
                <span className="font-medium text-slate-700">Archivo:</span>{' '}
                <span className="font-mono text-xs text-slate-800">
                  {pendingRestore.file.name}
                </span>
              </p>
              <p>
                <span className="font-medium text-slate-700">Generado:</span>{' '}
                {formatDateTime(pendingRestore.preview.generatedAt)}
              </p>
              <div>
                <p className="font-medium text-slate-700">Bases de datos</p>
                <ul className="mt-1 space-y-1 text-xs text-slate-600">
                  {pendingRestore.preview.databases.map((database) => (
                    <li key={database.name}>
                      <code className="font-mono text-slate-800">
                        {database.name}
                      </code>{' '}
                      · {database.tables} tablas ·{' '}
                      {Number(database.rows).toLocaleString('es-AR')} filas
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-medium text-slate-700">
                  Configuración incluida
                </p>
                {pendingRestore.preview.configFiles?.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-slate-600">
                    {pendingRestore.preview.configFiles.map((file) => (
                      <li key={file}>{file}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-slate-500">
                    Ninguna (se conserva la configuración actual).
                  </p>
                )}
              </div>
              <p>
                <span className="font-medium text-slate-700">
                  Sesión de WhatsApp:
                </span>{' '}
                {pendingRestore.preview.authFiles > 0
                  ? `${pendingRestore.preview.authFiles} archivo(s)`
                  : 'no incluida (se conserva la actual)'}
              </p>
              {pendingRestore.preview.warnings?.length > 0 && (
                <div>
                  <p className="font-medium text-amber-800">
                    Advertencias del backup
                  </p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-amber-800">
                    {pendingRestore.preview.warnings.map((warning) => (
                      <li key={warning}>{warning}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              Al confirmar se reemplazan las bases <code>sakura_middleware</code>{' '}
              y <code>espocrm</code>. Antes se genera automáticamente un backup
              de seguridad del estado actual para poder volver atrás.
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                disabled={restoring}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={restoring}
                className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {restoring ? 'Restaurando backup...' : 'Restaurar backup'}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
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
      <circle
        cx="12"
        cy="12"
        r="9"
      />
      <path d="m8.5 12.2 2.4 2.4 4.6-5" />
    </svg>
  )
}

function WarningIcon(props) {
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
      <path d="M12 3 2.8 19a1.2 1.2 0 0 0 1.04 1.8h16.32A1.2 1.2 0 0 0 21.2 19L12 3Z" />
      <path d="M12 9v5M12 17h.01" />
    </svg>
  )
}

function DownloadIcon(props) {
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
      <path d="M12 3v12M7.5 10.5 12 15l4.5-4.5M4 20h16" />
    </svg>
  )
}

function UploadIcon(props) {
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
      <path d="M12 16V4M7.5 8.5 12 4l4.5 4.5M4 20h16" />
    </svg>
  )
}

export default SettingsView
