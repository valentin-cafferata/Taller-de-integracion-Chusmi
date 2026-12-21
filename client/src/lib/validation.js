import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile'

export const ALLOWED_TYPES = ['CLIENTE', 'PROVEEDOR']

export function isValidType(type) {
  return ALLOWED_TYPES.includes(type)
}

/**
 * Convierte un móvil argentino válido a la forma canónica de WhatsApp:
 * E.164 sin `+` (solo dígitos, 8–15). Acepta variantes locales/nacionales
 * (ej. "93434298668", "0343 15 4298668") y con `+`/`00`.
 * Devuelve '' si no es un móvil argentino válido.
 */
export function toCanonicalPhone(value) {
  const phone = parsePhoneNumberFromString(String(value ?? '').trim(), 'AR')
  if (!phone || !phone.isValid() || phone.getType() !== 'MOBILE') return ''
  return phone.number.replace(/\D/g, '')
}

export function isValidPhone(value) {
  return toCanonicalPhone(value) !== ''
}

export function formatPhone(value) {
  const phone = parsePhoneNumberFromString(value, 'AR')
  if (!phone || !phone.isValid()) return value
  return phone.formatInternational().replace(/ (\d+)$/, (match, digits) => `-${digits}`)
}
