import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile'

export const ALLOWED_TIPOS = ['CLIENTE', 'PROVEEDOR']

export function isValidTipo(tipo) {
  return ALLOWED_TIPOS.includes(tipo)
}

export function isValidPhone(value) {
  const phone = parsePhoneNumberFromString(value, 'AR')
  if (!phone || !phone.isValid()) return false
  return phone.getType() === 'MOBILE'
}

export function normalizePhone(value) {
  const phone = parsePhoneNumberFromString(value, 'AR')
  return phone?.isValid() ? phone.number : value
}

export function formatPhone(value) {
  const phone = parsePhoneNumberFromString(value, 'AR')
  if (!phone || !phone.isValid()) return value
  return phone.formatInternational().replace(/ (\d+)$/, (match, digits) => `-${digits}`)
}
