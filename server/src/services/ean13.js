/**
 * Validación y normalización de códigos EAN-13.
 *
 * Módulo puro: no toca base de datos ni EspoCRM. Se usa en la búsqueda rápida
 * de la Caja y también para validar los códigos del catálogo de prueba.
 */

/**
 * Quita espacios (los lectores a veces agregan espacios o saltos de línea) y
 * devuelve el texto. No valida dígitos ni longitud.
 */
export function normalizeEan13Code(rawCode) {
  if (rawCode === null || rawCode === undefined) return "";
  return String(rawCode).replace(/\s+/g, "");
}

/**
 * Verifica que el código sea un EAN-13 válido: 13 dígitos y dígito verificador
 * correcto (módulo 10, pesos 1 y 3 alternados).
 */
export function isValidEan13(rawCode) {
  const code = normalizeEan13Code(rawCode);
  if (!/^\d{13}$/.test(code)) return false;

  let sum = 0;
  for (let index = 0; index < 12; index += 1) {
    sum += Number(code[index]) * (index % 2 === 0 ? 1 : 3);
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return checkDigit === Number(code[12]);
}
