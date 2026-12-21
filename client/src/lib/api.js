const BASE = import.meta.env.VITE_API_URL ?? '/api'

async function request(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })

  // fetch NO lanza en 4xx/5xx: hay que revisar response.ok a mano
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.ok === false) {
    throw new Error(body.error || `Error ${response.status}`)
  }
  return body
}

export async function listContacts() {
  const { items } = await request('/contacts')
  return items
}

export function updateWhitelist(id, inWhitelist) {
  return request(`/contacts/${encodeURIComponent(id)}/whitelist`, {
    method: 'PATCH',
    body: JSON.stringify({ inWhitelist }),
  })
}

export function createContact(contact) {
  return request('/contacts', {
    method: 'POST',
    body: JSON.stringify(contact),
  })
}

export function updateContact(id, contact) {
  return request(`/contacts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(contact),
  })
}

export function deleteContact(id) {
  return request(`/contacts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export function syncContacts() {
  return request('/contacts/sync', { method: 'POST' })
}

export function getWhatsAppStatus() {
  return request('/whatsapp/status')
}

export function getWhatsAppQr() {
  return request('/whatsapp/qr')
}

export function startWhatsApp() {
  return request('/whatsapp/start', { method: 'POST' })
}

export function stopWhatsApp() {
  return request('/whatsapp/stop', { method: 'POST' })
}
