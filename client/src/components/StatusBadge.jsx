const STYLES = {
  DESCONECTADO: {
    label: 'Desconectado',
    container: 'border-slate-200 bg-slate-100 text-slate-600',
    dot: 'bg-slate-400',
    pulse: false,
  },
  CONECTANDO: {
    label: 'Conectando',
    container: 'border-sky-200 bg-sky-50 text-sky-700',
    dot: 'bg-sky-500',
    pulse: true,
  },
  ESPERANDO_QR: {
    label: 'Esperando QR',
    container: 'border-amber-200 bg-amber-50 text-amber-700',
    dot: 'bg-amber-500',
    pulse: true,
  },
  CONECTADO: {
    label: 'Conectado',
    container: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500',
    pulse: false,
  },
}

function StatusBadge({ estado }) {
  const style = STYLES[estado] ?? STYLES.DESCONECTADO

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium ${style.container}`}
    >
      <span className={`h-2 w-2 rounded-full ${style.dot} ${style.pulse ? 'animate-pulse' : ''}`} />
      {style.label}
    </span>
  )
}

export default StatusBadge
