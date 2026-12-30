import { useCallback, useMemo, useState } from 'react'
import { NotificationsContext } from './notificationsContext.js'

const MAX_NOTIFICATIONS = 50
let sequence = 0

function normalizeType(type) {
  if (type === 'error') return 'error'
  if (type === 'warning') return 'warning'
  if (type === 'info') return 'info'
  return 'success'
}

function normalizeSystemAlert(alert) {
  const type = alert?.level === 'error' ? 'error' : 'warning'
  return {
    id: String(alert?.id ?? 'alert'),
    type,
    level: type,
    title: alert?.title ? String(alert.title) : null,
    message: String(alert?.message ?? ''),
  }
}

function sameAlerts(left, right) {
  if (left.length !== right.length) return false
  return left.every((item, index) => {
    const other = right[index]
    return (
      item.id === other.id &&
      item.type === other.type &&
      item.title === other.title &&
      item.message === other.message
    )
  })
}

export default function NotificationsProvider({ children }) {
  const [notifications, setNotifications] = useState([])
  const [systemAlerts, setSystemAlerts] = useState([])
  const [seenAlertIds, setSeenAlertIds] = useState([])

  const notify = useCallback((input) => {
    const payload = typeof input === 'string' ? { message: input } : input
    if (!payload?.message) return

    sequence += 1
    const entry = {
      id: `${Date.now()}-${sequence}`,
      type: normalizeType(payload.type),
      title: payload.title ?? null,
      message: String(payload.message),
      details: Array.isArray(payload.details)
        ? payload.details.map((detail) => String(detail))
        : [],
      createdAt: new Date().toISOString(),
      read: false,
    }

    setNotifications((previous) => [entry, ...previous].slice(0, MAX_NOTIFICATIONS))
  }, [])

  const syncSystemAlerts = useCallback((alerts) => {
    const normalized = (Array.isArray(alerts) ? alerts : [])
      .filter((alert) => alert?.title || alert?.message)
      .map(normalizeSystemAlert)

    setSystemAlerts((previous) =>
      sameAlerts(previous, normalized) ? previous : normalized,
    )
    setSeenAlertIds((previous) => {
      const activeIds = new Set(normalized.map((alert) => alert.id))
      const filtered = previous.filter((id) => activeIds.has(id))
      return filtered.length === previous.length ? previous : filtered
    })
  }, [])

  const markAllRead = useCallback(() => {
    setNotifications((previous) =>
      previous.some((item) => !item.read)
        ? previous.map((item) => (item.read ? item : { ...item, read: true }))
        : previous,
    )
    setSeenAlertIds((previous) => {
      const missing = systemAlerts
        .map((alert) => alert.id)
        .filter((id) => !previous.includes(id))
      return missing.length === 0 ? previous : [...previous, ...missing]
    })
  }, [systemAlerts])

  const removeNotification = useCallback((id) => {
    setNotifications((previous) => previous.filter((item) => item.id !== id))
  }, [])

  const clearNotifications = useCallback(() => {
    setNotifications([])
  }, [])

  const unreadCount =
    notifications.filter((item) => !item.read).length +
    systemAlerts.filter((alert) => !seenAlertIds.includes(alert.id)).length

  const value = useMemo(
    () => ({
      notifications,
      systemAlerts,
      unreadCount,
      notify,
      syncSystemAlerts,
      markAllRead,
      removeNotification,
      clearNotifications,
    }),
    [
      notifications,
      systemAlerts,
      unreadCount,
      notify,
      syncSystemAlerts,
      markAllRead,
      removeNotification,
      clearNotifications,
    ],
  )

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  )
}
