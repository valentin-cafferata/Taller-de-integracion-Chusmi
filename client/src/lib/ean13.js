/**
 * Validación y normalización de códigos EAN-13 en el cliente (misma regla que
 * el servidor). La Caja la usa para detectar lecturas de escáner y para el
 * ingreso manual de códigos.
 */

export function normalizeEan13Code(rawCode) {
  if (rawCode === null || rawCode === undefined) return ''
  return String(rawCode).replace(/\s+/g, '')
}

export function isValidEan13(rawCode) {
  const code = normalizeEan13Code(rawCode)
  if (!/^\d{13}$/.test(code)) return false

  let sum = 0
  for (let index = 0; index < 12; index += 1) {
    sum += Number(code[index]) * (index % 2 === 0 ? 1 : 3)
  }

  const checkDigit = (10 - (sum % 10)) % 10
  return checkDigit === Number(code[12])
}
