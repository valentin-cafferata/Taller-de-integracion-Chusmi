import { useSearchParams } from 'react-router-dom'
import ConciliationView from './ConciliationView.jsx'
import TransitOrdersView from './TransitOrdersView.jsx'

const TABS = [
  { id: 'conciliacion', label: 'Conciliación' },
  { id: 'transito', label: 'En tránsito' },
]

const DEFAULT_TAB = 'conciliacion'

function OrdersView() {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const activeTab = TABS.some((tab) => tab.id === requestedTab)
    ? requestedTab
    : DEFAULT_TAB

  function selectTab(tabId) {
    const next = new URLSearchParams(searchParams)
    next.set('tab', tabId)
    setSearchParams(next)
  }

  return (
    <section className="space-y-4">
      <div
        role="tablist"
        aria-label="Secciones de pedidos"
        className="flex gap-1 border-b border-slate-200"
      >
        {TABS.map((tab) => {
          const active = tab.id === activeTab
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`orders-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`orders-panel-${tab.id}`}
              onClick={() => selectTab(tab.id)}
              className={`-mb-px cursor-pointer rounded-t-lg border-b-2 px-4 py-2.5 text-sm font-medium transition ${
                active
                  ? 'border-violet-600 text-violet-700'
                  : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      <div
        role="tabpanel"
        id={`orders-panel-${activeTab}`}
        aria-labelledby={`orders-tab-${activeTab}`}
      >
        {activeTab === 'conciliacion' ? <ConciliationView /> : <TransitOrdersView />}
      </div>
    </section>
  )
}

export default OrdersView
