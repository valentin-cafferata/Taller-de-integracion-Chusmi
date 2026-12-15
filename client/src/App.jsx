import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Sidebar, { MobileNav } from './components/Sidebar.jsx'
import PlaceholderView from './components/views/PlaceholderView.jsx'
import WhatsAppView from './components/views/WhatsAppView.jsx'
import WhitelistView from './components/views/WhitelistView.jsx'

const VIEWS = {
  whatsapp: {
    path: '/whatsapp/',
    title: 'WhatsApp / Escuchador',
    subtitle: 'Conectá el número de la vinoteca y monitoreá el estado del escuchador.',
  },
  whitelist: {
    path: '/whitelist/',
    title: 'Whitelist',
    subtitle: 'Contactos autorizados para enviar pedidos por WhatsApp.',
  },
  conciliacion: {
    path: '/conciliacion/',
    title: 'Bandeja de Conciliación',
    subtitle: 'Revisá los pedidos que el parser no pudo interpretar con certeza.',
  },
  pedidos: {
    path: '/pedidos/',
    title: 'Pedidos en Tránsito',
    subtitle: 'Seguimiento de la mercadería pendiente de recepción.',
  },
}

const DEFAULT_VIEW = 'whatsapp'

function normalizePath(pathname) {
  if (!pathname || pathname === '/') return '/'
  return pathname.endsWith('/') ? pathname : `${pathname}/`
}

function viewFromPath(pathname) {
  const path = normalizePath(pathname)
  const match = Object.entries(VIEWS).find(([, config]) => config.path === path)
  return match ? match[0] : DEFAULT_VIEW
}

function App() {
  const location = useLocation()
  const navigate = useNavigate()

  const view = viewFromPath(location.pathname)
  const current = VIEWS[view]

  function handleNavigate(nextView) {
    const next = VIEWS[nextView]
    if (next) navigate(next.path)
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-800">
      <Sidebar
        activeView={view}
        onNavigate={handleNavigate}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav
          activeView={view}
          onNavigate={handleNavigate}
        />
        <main className="flex-1 p-4 md:p-8">
          <header className="mb-6">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">
              Fase 2 · Datos mock
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900 md:text-3xl">
              {current.title}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-slate-500">{current.subtitle}</p>
          </header>

          <Routes>
            <Route
              path="/"
              element={
                <Navigate
                  to={VIEWS.whatsapp.path}
                  replace
                />
              }
            />
            <Route
              path="/whatsapp"
              element={<WhatsAppView />}
            />
            <Route
              path="/whitelist"
              element={<WhitelistView />}
            />
            <Route
              path="/conciliacion"
              element={
                <PlaceholderView
                  title="Bandeja de Conciliación"
                  description="Acá van a aparecer los pedidos con estado REVISIÓN MANUAL para aprobar o corregir."
                  phase="Fase 3"
                />
              }
            />
            <Route
              path="/pedidos"
              element={
                <PlaceholderView
                  title="Pedidos en Tránsito"
                  description="Listado de pedidos PENDIENTES DE RECEPCIÓN con su detalle y confirmación de mercadería."
                  phase="Fase 3"
                />
              }
            />
            <Route
              path="*"
              element={
                <Navigate
                  to={VIEWS.whatsapp.path}
                  replace
                />
              }
            />
          </Routes>
        </main>
      </div>
    </div>
  )
}

export default App
