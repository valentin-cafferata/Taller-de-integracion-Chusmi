import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import Sidebar, { MobileNav } from './components/Sidebar.jsx'
import ConciliationView from './components/views/ConciliationView.jsx'
import HistoryView from './components/views/HistoryView.jsx'
import CashRegisterView from './components/views/CashRegisterView.jsx'
import HelpView from './components/views/HelpView.jsx'
import ReportsView from './components/views/ReportsView.jsx'
import SettingsView from './components/views/SettingsView.jsx'
import StockView from './components/views/StockView.jsx'
import TransitOrdersView from './components/views/TransitOrdersView.jsx'
import WhatsAppView from './components/views/WhatsAppView.jsx'
import WhitelistView from './components/views/WhitelistView.jsx'
import SystemAlerts from './components/SystemAlerts.jsx'
import LoginView from './components/LoginView.jsx'
import { useAuth } from './lib/authContext.js'

const VIEWS = {
  whatsapp: {
    path: '/whatsapp/',
    title: 'WhatsApp / Escuchador',
    subtitle: 'Conectá el número de la vinoteca y monitoreá el estado del escuchador.',
    phase: 'Fase 2 · Escuchador y pedidos',
  },
  whitelist: {
    path: '/whitelist/',
    title: 'Whitelist',
    subtitle: 'Contactos autorizados para enviar pedidos por WhatsApp.',
    phase: 'Fase 2 · Escuchador y pedidos',
  },
  conciliacion: {
    path: '/conciliacion/',
    title: 'Bandeja de Conciliación',
    subtitle: 'Revisá los pedidos que el parser no pudo interpretar con certeza.',
    phase: 'Fase 2 · Escuchador y pedidos',
  },
  pedidos: {
    path: '/pedidos/',
    title: 'Pedidos en Tránsito',
    subtitle: 'Seguimiento de la mercadería pendiente de recepción.',
    phase: 'Fase 2 · Escuchador y pedidos',
  },
  historial: {
    path: '/historial/',
    title: 'Historial de Pedidos',
    subtitle: 'Consultá pedidos cerrados o cancelados, ajustá ítems y revertí stock.',
    phase: 'Fase 2 · Escuchador y pedidos',
  },
  caja: {
    path: '/caja/',
    title: 'Caja POS',
    subtitle: 'Abrí el turno, cargá productos por EAN o búsqueda manual y cobrá en el mostrador.',
    phase: 'Fase 3 · Caja POS',
  },
  stock: {
    path: '/stock/',
    title: 'Stock',
    subtitle:
      'Consultá el inventario actualizado de la vinoteca y sincronizalo con EspoCRM.',
    phase: 'Inventario · Acceso desde cualquier lugar',
  },
  reportes: {
    path: '/reportes/',
    title: 'Reportes y Estadísticas',
    subtitle:
      'Auditoría de mensajes, sincronización, errores, proveedores e historial con exportación.',
    phase: 'Fase 4 · Resiliencia y reportes',
  },
  ayuda: {
    path: '/ayuda/',
    title: 'Ayuda y Documentación',
    subtitle:
      'Guía de conexión por QR, estado del escuchador, mensajes interceptados y alertas de sincronización.',
    phase: 'Fase 4 · Ayuda y documentación',
  },
  configuracion: {
    path: '/configuracion/',
    title: 'Configuración',
    subtitle:
      'Backups manuales de la base de datos, la configuración y la sesión de WhatsApp.',
    phase: 'Fase 4 · Administración',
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

function homePathFor(user) {
  const preferred = user?.preferences?.defaultView
  return VIEWS[preferred]?.path ?? VIEWS[DEFAULT_VIEW].path
}

function AuthLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
      Verificando sesión...
    </div>
  )
}

function App() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, loading, logout } = useAuth()

  const view = viewFromPath(location.pathname)
  const current = VIEWS[view]

  function handleNavigate(nextView) {
    const next = VIEWS[nextView]
    if (next) navigate(next.path)
  }

  if (loading) {
    return <AuthLoading />
  }

  if (!user) {
    return <LoginView />
  }

  const homePath = homePathFor(user)

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-800">
      <Sidebar
        activeView={view}
        onNavigate={handleNavigate}
        user={user}
        onLogout={logout}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav
          activeView={view}
          onNavigate={handleNavigate}
          user={user}
          onLogout={logout}
        />
        <main className="flex-1 p-4 md:p-8">
          <SystemAlerts />
          <header className="mb-6 print:hidden">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">
              {current.phase ?? 'Fase 2 · Escuchador y pedidos'}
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
                  to={homePath}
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
              element={<ConciliationView />}
            />
            <Route
              path="/pedidos"
              element={<TransitOrdersView />}
            />
            <Route
              path="/historial"
              element={<HistoryView />}
            />
            <Route
              path="/caja"
              element={<CashRegisterView />}
            />
            <Route
              path="/stock"
              element={<StockView />}
            />
            <Route
              path="/reportes"
              element={<ReportsView />}
            />
            <Route
              path="/ayuda"
              element={<HelpView />}
            />
            <Route
              path="/configuracion"
              element={<SettingsView />}
            />
            <Route
              path="*"
              element={
                <Navigate
                  to={homePath}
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
