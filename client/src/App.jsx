import { useState } from 'react'
import Sidebar, { MobileNav } from './components/Sidebar.jsx'
import PlaceholderView from './components/views/PlaceholderView.jsx'
import WhatsAppView from './components/views/WhatsAppView.jsx'
import WhitelistView from './components/views/WhitelistView.jsx'

const VIEWS = {
  whatsapp: {
    title: 'WhatsApp / Escuchador',
    subtitle: 'Conectá el número de la vinoteca y monitoreá el estado del escuchador.',
  },
  whitelist: {
    title: 'Whitelist',
    subtitle: 'Contactos autorizados para enviar pedidos por WhatsApp.',
  },
  conciliacion: {
    title: 'Bandeja de Conciliación',
    subtitle: 'Revisá los pedidos que el parser no pudo interpretar con certeza.',
  },
  pedidos: {
    title: 'Pedidos en Tránsito',
    subtitle: 'Seguimiento de la mercadería pendiente de recepción.',
  },
}

function App() {
  const [view, setView] = useState('whatsapp')
  const current = VIEWS[view] ?? VIEWS.whatsapp

  function renderView() {
    switch (view) {
      case 'whatsapp':
        return <WhatsAppView />
      case 'whitelist':
        return <WhitelistView />
      case 'conciliacion':
        return (
          <PlaceholderView
            title="Bandeja de Conciliación"
            description="Acá van a aparecer los pedidos con estado REVISIÓN MANUAL para aprobar o corregir."
            phase="Fase 3"
          />
        )
      case 'pedidos':
        return (
          <PlaceholderView
            title="Pedidos en Tránsito"
            description="Listado de pedidos PENDIENTES DE RECEPCIÓN con su detalle y confirmación de mercadería."
            phase="Fase 3"
          />
        )
      default:
        return null
    }
  }

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-800">
      <Sidebar
        activeView={view}
        onNavigate={setView}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav
          activeView={view}
          onNavigate={setView}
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
          {renderView()}
        </main>
      </div>
    </div>
  )
}

export default App
