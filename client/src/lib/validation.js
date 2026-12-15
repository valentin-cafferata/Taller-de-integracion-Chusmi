import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile'

export const ALLOWED_TYPES = ['CLIENTE', 'PROVEEDOR']

export function isValidType(type) {
  return ALLOWED_TYPES.includes(type)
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
