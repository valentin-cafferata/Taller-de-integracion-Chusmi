const BASE = import.meta.env.VITE_API_URL ?? '/api'

function notifyUnauthorized(path, status) {
  if (status !== 401 || String(path).startsWith('/auth/')) return
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sakura:unauthorized'))
  }
}

async function request(path, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })

  // fetch NO lanza en 4xx/5xx: hay que revisar response.ok a mano
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.ok === false) {
    notifyUnauthorized(path, response.status)
    throw new Error(body.error || `Error ${response.status}`)
  }
  return body
}

// ----------------------------------------------------------------------------
// Autenticación y usuarios
// ----------------------------------------------------------------------------

export async function getAuthStatus() {
  return request('/auth/status')
}

export function getGoogleLoginUrl() {
  return `${BASE}/auth/google`
}

export async function getCurrentUser() {
  const { user } = await request('/auth/me')
  return user
}

export async function login({ email, password }) {
  const { user } = await request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
  return user
}

export async function register({ name, email, password }) {
  const { user } = await request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  })
  return user
}

export function logout() {
  return request('/auth/logout', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function updateProfile(payload) {
  const { user } = await request('/auth/profile', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  return user
}

export async function listUsers() {
  const { items } = await request('/users')
  return items
}

export async function createUser(payload) {
  const { item } = await request('/users', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return item
}

export async function updateUser(id, payload) {
  const { item } = await request(`/users/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  return item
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

export async function listProducts(params = {}) {
  const { items } = await request(`/products${buildQuery(params)}`)
  return items
}

export function syncProducts() {
  return request('/products/sync', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export async function updateProduct(id, payload) {
  const { item, queued } = await request(`/products/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  return { item, queued: Boolean(queued) }
}

export async function createProduct(payload) {
  const { item } = await request('/products', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return item
}

export async function deleteProduct(id) {
  await request(`/products/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
}

export async function getProductByEan(code) {
  const { item } = await request(`/products/ean/${encodeURIComponent(code)}`)
  return item
}

// ----------------------------------------------------------------------------
// Caja POS
// ----------------------------------------------------------------------------

export async function getCurrentCashShift() {
  const { item } = await request('/cash/shifts/current')
  return item
}

export async function listCashShifts() {
  const { items } = await request('/cash/shifts')
  return items
}

export async function getCashShift(id) {
  const { item } = await request(`/cash/shifts/${encodeURIComponent(id)}`)
  return item
}

export async function openCashShift({ cashierName, initialAmount }) {
  const { item } = await request('/cash/shifts', {
    method: 'POST',
    body: JSON.stringify({ cashierName, initialAmount }),
  })
  return item
}

export async function closeCashShift(id, finalRealAmount) {
  const { item } = await request(`/cash/shifts/${encodeURIComponent(id)}/close`, {
    method: 'POST',
    body: JSON.stringify({ finalRealAmount }),
  })
  return item
}

export async function createCashSale(payload) {
  const { item } = await request('/cash/sales', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return item
}

export async function getCashSale(id) {
  const { item } = await request(`/cash/sales/${encodeURIComponent(id)}`)
  return item
}

export async function updateCashSale(id, payload) {
  const { item } = await request(`/cash/sales/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  return item
}

export async function voidCashSale(id) {
  const { item } = await request(`/cash/sales/${encodeURIComponent(id)}/void`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  return item
}

export async function reactivateCashSale(id) {
  const { item } = await request(`/cash/sales/${encodeURIComponent(id)}/reactivate`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
  return item
}

export async function listOrders(status) {
  const query = status ? `?status=${encodeURIComponent(status)}` : ''
  const { items } = await request(`/orders${query}`)
  return items
}

export async function getOrder(id) {
  const { item } = await request(`/orders/${encodeURIComponent(id)}`)
  return item
}

export function updateOrderItems(id, items, notes) {
  const body = { items }
  if (notes !== undefined) body.notes = notes
  return request(`/orders/${encodeURIComponent(id)}/items`, {
    method: 'PUT',
    body: JSON.stringify(body),
  })
}

export function approveOrder(id, items) {
  const body = items === undefined ? {} : { items }
  return request(`/orders/${encodeURIComponent(id)}/approve`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function cancelOrder(id, reason) {
  const body = reason === undefined ? {} : { reason }
  return request(`/orders/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

export function receiveOrder(id) {
  return request(`/orders/${encodeURIComponent(id)}/receive`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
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

function buildQuery(params = {}) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, value)
    }
  }
  const queryString = search.toString()
  return queryString ? `?${queryString}` : ''
}

export async function listReports() {
  const { items, categories } = await request('/reports')
  return { items, categories: categories ?? [] }
}

export async function getReport(reportKey, filters = {}) {
  const { report } = await request(
    `/reports/${encodeURIComponent(reportKey)}${buildQuery(filters)}`,
  )
  return report
}

export function getReportExportUrl(reportKey, format, filters = {}) {
  return `${BASE}/reports/${encodeURIComponent(reportKey)}/export${buildQuery({
    ...filters,
    format,
  })}`
}

// ----------------------------------------------------------------------------
// Ayuda y documentación
// ----------------------------------------------------------------------------

export async function getHelpOverview() {
  const { overview } = await request('/help/overview')
  return overview
}

export async function listHelpMessages(filters = {}) {
  return request(`/help/messages${buildQuery(filters)}`)
}

export async function getHelpMessage(id) {
  const { item } = await request(`/help/messages/${encodeURIComponent(id)}`)
  return item
}

// ----------------------------------------------------------------------------
// Configuración · Backups
// ----------------------------------------------------------------------------

export async function listBackups() {
  const { items } = await request('/backups')
  return items
}

export async function createBackup() {
  const { item } = await request('/backups', {
    method: 'POST',
    body: JSON.stringify({}),
  })
  return item
}

export function getBackupDownloadUrl(id) {
  return `${BASE}/backups/${encodeURIComponent(id)}/download`
}

async function uploadBackupZip(path, file) {
  const response = await fetch(`${BASE}${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok || body.ok === false) {
    notifyUnauthorized(path, response.status)
    throw new Error(body.error || `Error ${response.status}`)
  }
  return body
}

export async function inspectBackupFile(file) {
  const { preview } = await uploadBackupZip('/backups/inspect', file)
  return preview
}

export async function restoreBackupFile(file) {
  const { result } = await uploadBackupZip('/backups/restore', file)
  return result
}
