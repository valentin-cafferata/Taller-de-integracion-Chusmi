import { useState } from 'react'
import ConfirmDialog from '../ConfirmDialog.jsx'
import StatusBadge from '../StatusBadge.jsx'
import Toggle from '../Toggle.jsx'

const QR_PATTERN = [
  '11111110101',
  '10000010101',
  '10111010101',
  '10111010001',
  '10111010111',
  '10000010000',
  '11111110101',
  '00000000100',
  '10111110101',
  '10000000101',
  '11111110101',
]

const QR_CELLS = QR_PATTERN.flatMap((row, y) =>
  row.split('').flatMap((cell, x) => (cell === '1' ? [{ x, y }] : [])),
)

function QrPreview() {
  return (
    <div className="flex h-56 w-56 items-center justify-center rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
      <svg
        viewBox="0 0 11 11"
        className="h-full w-full text-slate-900"
        shapeRendering="crispEdges"
        aria-label="QR de demostración"
      >
        {QR_CELLS.map(({ x, y }) => (
          <rect
            key={`${x}-${y}`}
            x={x}
            y={y}
            width="1"
            height="1"
            fill="currentColor"
          />
        ))}
      </svg>
    </div>
  )
}

function WhatsAppView() {
  const [activo, setActivo] = useState(false)
  const [estado, setEstado] = useState('DESCONECTADO')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)

  function applyToggle(next) {
    setActivo(next)
    setEstado(next ? 'ESPERANDO_QR' : 'DESCONECTADO')
  }

  function handleToggle(next) {
    if (!next && estado === 'CONECTADO') {
      setConfirmDisconnect(true)
      return
    }
    applyToggle(next)
  }

  function handleConfirmDisconnect() {
    setConfirmDisconnect(false)
    applyToggle(false)
  }

  function handleSimulateScan() {
    setEstado('CONECTADO')
  }

  return (
    <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`flex h-12 w-12 items-center justify-center rounded-full ${
                activo ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-500'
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
            <p className="text-xs text-slate-500">{activo ? 'Activo' : 'Inactivo'}</p>
          </div>
          <Toggle
            checked={activo}
            onChange={handleToggle}
            label="Activar escuchador"
            activeClassName="bg-emerald-500"
          />
        </div>

        <div className="mt-6 grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
          <div className="flex items-start justify-center md:justify-start">
            {estado === 'DESCONECTADO' && (
              <div className="flex h-56 w-56 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 text-center">
                <QrIcon className="h-10 w-10 text-slate-300" />
                <p className="text-sm font-medium text-slate-500">QR no disponible</p>
                <p className="text-xs text-slate-400">
                  Activá el escuchador para generar el código.
                </p>
              </div>
            )}

            {estado === 'ESPERANDO_QR' && <QrPreview />}

            {estado === 'CONECTADO' && (
              <div className="flex h-56 w-56 flex-col items-center justify-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-6 text-center">
                <CheckIcon className="h-10 w-10 text-emerald-500" />
                <p className="text-sm font-semibold text-emerald-700">Dispositivo vinculado</p>
                <p className="text-xs text-emerald-600">Sesión activa y escuchando mensajes.</p>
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

            {estado === 'ESPERANDO_QR' && (
              <button
                type="button"
                onClick={handleSimulateScan}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                Simular escaneo
              </button>
            )}

            <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
              Datos de demostración. Cuando el backend esté disponible, el QR real llegará desde el
              middleware por WebSocket/API.
            </p>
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
                  ? 'Pendiente'
                  : 'Sin sesión'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Número</dt>
            <dd className="font-mono text-xs text-slate-600">+54 9 11 5555-0000</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Mensajes hoy</dt>
            <dd className="font-medium text-slate-900">{estado === 'CONECTADO' ? '12' : '0'}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-slate-500">Origen de datos</dt>
            <dd className="font-medium text-amber-600">Mock</dd>
          </div>
        </dl>
      </aside>

      {confirmDisconnect && (
        <ConfirmDialog
          danger
          title="Desvincular WhatsApp"
          message="El número está actualmente vinculado. Si continuás, se cerrará la sesión y el escuchador dejará de recibir mensajes."
          confirmLabel="Sí, desvincular"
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
