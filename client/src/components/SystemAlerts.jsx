import { useEffect } from 'react'
import { getHelpOverview } from '../lib/api.js'
import { useNotifications } from '../lib/notificationsContext.js'

const POLL_INTERVAL_MS = 15000

function SystemAlerts() {
  const { syncSystemAlerts } = useNotifications()

  useEffect(() => {
    let active = true

    const load = async () => {
      try {
        const overview = await getHelpOverview()
        if (!active) return
        const next = Array.isArray(overview?.alerts) ? overview.alerts : []
        syncSystemAlerts(next)
      } catch {
        if (!active) return
        syncSystemAlerts([
          {
            id: 'api-unreachable',
            level: 'error',
            title: 'Sin conexión con el servidor',
            message:
              'No se pudo consultar el estado del sistema. Verificá que el middleware esté activo.',
          },
        ])
      }
    }

    load()
    const timer = setInterval(load, POLL_INTERVAL_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [syncSystemAlerts])

  return null
}

export default SystemAlerts
