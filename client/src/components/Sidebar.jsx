const ESPOCRM_URL = import.meta.env.VITE_ESPOCRM_URL ?? 'http://localhost:8080'

const NAV_ITEMS = [
  { id: 'whatsapp', label: 'WhatsApp / Escuchador', Icon: ChatIcon },
  { id: 'whitelist', label: 'Whitelist', Icon: UsersIcon },
  { id: 'conciliacion', label: 'Conciliación', Icon: ScaleIcon },
  { id: 'pedidos', label: 'Pedidos en Tránsito', Icon: TruckIcon },
  { id: 'historial', label: 'Historial', Icon: HistoryIcon },
  { id: 'caja', label: 'Caja POS', Icon: CardIcon },
  { id: 'reportes', label: 'Reportes', Icon: ChartIcon },
  { id: 'ayuda', label: 'Ayuda', Icon: HelpIcon },
]

const CONFIG_ITEM = { id: 'configuracion', label: 'Configuración', Icon: GearIcon }

const EXTERNAL_ITEMS = [
  { id: 'espocrm', label: 'EspoCRM', href: ESPOCRM_URL, Icon: CloudIcon },
]

function Brand() {
  return (
    <>
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-sm font-bold text-white">
        VS
      </div>
      <div className="leading-tight">
        <p className="text-sm font-semibold text-slate-900">Vinoteca Sakura</p>
        <p className="text-xs text-slate-500">Panel operativo</p>
      </div>
    </>
  )
}

export function MobileNav({ activeView, onNavigate }) {
  return (
    <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur md:hidden print:hidden">
      <div className="flex items-center gap-2 px-4 pt-3">
        <Brand />
      </div>
      <div className="flex gap-1 overflow-x-auto px-2 py-2">
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeView
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                active
                  ? 'bg-violet-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {item.label}
            </button>
          )
        })}

        <button
          key={CONFIG_ITEM.id}
          type="button"
          onClick={() => onNavigate(CONFIG_ITEM.id)}
          className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition ${
            activeView === CONFIG_ITEM.id
              ? 'bg-violet-600 text-white'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
        >
          <CONFIG_ITEM.Icon className="h-3.5 w-3.5" />
          {CONFIG_ITEM.label}
        </button>

        {EXTERNAL_ITEMS.map((item) => (
          <a
            key={item.id}
            href={item.href}
            target="_blank"
            rel="noreferrer"
            className="whitespace-nowrap rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-200"
          >
            {item.label} ↗
          </a>
        ))}
      </div>
    </div>
  )
}

export default function Sidebar({ activeView, onNavigate }) {
  return (
    <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200 bg-white md:flex print:hidden">
      <div className="flex h-16 items-center gap-3 border-b border-slate-200 px-5">
        <Brand />
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-3">
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeView
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                active
                  ? 'bg-violet-50 text-violet-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <item.Icon className="h-5 w-5 shrink-0" />
              <span>{item.label}</span>
            </button>
          )
        })}

        <div className="my-3 border-t border-slate-200" />

        {EXTERNAL_ITEMS.map((item) => (
          <a
            key={item.id}
            href={item.href}
            target="_blank"
            rel="noreferrer"
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
          >
            <item.Icon className="h-5 w-5 shrink-0" />
            <span className="flex-1">{item.label}</span>
            <ExternalIcon className="h-3.5 w-3.5 text-slate-400" />
          </a>
        ))}
      </nav>

      <div className="border-t border-slate-200 p-3">
        <button
          type="button"
          onClick={() => onNavigate(CONFIG_ITEM.id)}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
            activeView === CONFIG_ITEM.id
              ? 'bg-violet-50 text-violet-700'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <CONFIG_ITEM.Icon className="h-5 w-5 shrink-0" />
          <span>{CONFIG_ITEM.label}</span>
        </button>
        <div className="mt-2 border-t border-slate-200 px-2 pt-3">
          <p className="text-xs font-medium text-slate-500">Fases 1–4 · Operación y reportes</p>
          <p className="mt-1 text-xs text-slate-400">Conectado a MariaDB y EspoCRM</p>
        </div>
      </div>
    </aside>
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

function UsersIcon(props) {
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
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle
        cx="9"
        cy="7"
        r="4"
      />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  )
}

function ScaleIcon(props) {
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
      <path d="M12 3v18M7 21h10M5 7h14" />
      <path d="M5 7 2.5 13a3 3 0 0 0 5 0L5 7Z" />
      <path d="M19 7l-2.5 6a3 3 0 0 0 5 0L19 7Z" />
    </svg>
  )
}

function TruckIcon(props) {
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
      <path d="M3 7h11v8H3z" />
      <path d="M14 10h4l3 3v2h-7z" />
      <circle
        cx="7"
        cy="19"
        r="2"
      />
      <circle
        cx="17"
        cy="19"
        r="2"
      />
    </svg>
  )
}

function HistoryIcon(props) {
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
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function ChartIcon(props) {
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
      <path d="M4 20V4M4 20h16" />
      <path d="M8 16v-4M12 16V8M16 16v-6M20 16v-8" />
    </svg>
  )
}

function CardIcon(props) {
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
        x="2"
        y="5"
        width="20"
        height="14"
        rx="2"
      />
      <path d="M2 10h20" />
    </svg>
  )
}

function HelpIcon(props) {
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
      <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Z" />
      <path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20" />
      <path d="M8.5 7h7M8.5 10.5h5" />
    </svg>
  )
}

function GearIcon(props) {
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
        r="3"
      />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.9 19.3a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.7 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.7 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.7a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.7a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.3 9c.14.35.4.65.73.87.3.2.66.3 1.03.3H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </svg>
  )
}

function CloudIcon(props) {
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
      <path d="M17.5 19a4.5 4.5 0 0 0 .6-8.96A6 6 0 0 0 6.2 9.5 4 4 0 0 0 7 19h10.5Z" />
    </svg>
  )
}

function ExternalIcon(props) {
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
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  )
}
