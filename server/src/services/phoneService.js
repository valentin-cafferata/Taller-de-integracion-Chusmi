import { parsePhoneNumberFromString } from "libphonenumber-js/mobile";

/**
 * Normaliza un teléfono a la forma canónica de WhatsApp: solo dígitos, sin `+`
 * ni `00` inicial, entre 8 y 15. Devuelve "" si no es válido.
 *
 * Usa el mismo parser que el cliente (`libphonenumber-js/mobile`): si el valor
 * es un móvil válido (incluidas variantes argentinas sin `54` o con `15`),
 * devuelve su E.164 sin `+`, de modo que "93434298668" y "5493434298668"
 * colapsan en el mismo número. Si no lo es, aplica la regla canónica genérica
 * (no exige móvil argentino para contactos de otros países).
 */
export function normalizeCanonicalPhone(rawPhone) {
  if (rawPhone === null || rawPhone === undefined) return "";
  const raw = String(rawPhone).trim();
  if (raw === "") return "";

  const parsed = parsePhoneNumberFromString(raw, "AR");
  if (parsed?.isValid() && parsed.getType() === "MOBILE") {
    return parsed.number.replace(/\D+/g, "");
  }

  let digits = raw.replace(/\D+/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length < 8 || digits.length > 15) return "";
  if (digits.startsWith("0")) return "";
  return digits;
}
