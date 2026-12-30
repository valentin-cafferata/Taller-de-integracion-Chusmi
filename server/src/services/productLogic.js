/**
 * Validación pura de edición de productos (`CProduct` / `ProductoCache`).
 *
 * No toca base de datos ni EspoCRM: normaliza el cuerpo de la petición al
 * vocabulario camelCase del contrato y devuelve solo los campos editables.
 */

import { isValidEan13, normalizeEan13Code } from "./ean13.js";

export const MAX_PRODUCT_PRICE = 999_999_999.99;
export const MAX_PRODUCT_STOCK = 999_999_999;

export class ProductError extends Error {
  constructor(message, httpStatus = 400) {
    super(message);
    this.name = "ProductError";
    this.httpStatus = httpStatus;
  }
}

function hasField(input, key) {
  return Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined;
}

function parsePrice(value) {
  if (
    value === null ||
    value === "" ||
    typeof value === "boolean" ||
    (typeof value === "string" && value.trim() === "")
  ) {
    throw new ProductError("El precio de venta debe ser un número mayor o igual a 0.");
  }

  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new ProductError("El precio de venta debe ser un número mayor o igual a 0.");
  }

  const rounded = Math.round((number + Number.EPSILON) * 100) / 100;
  if (rounded > MAX_PRODUCT_PRICE) {
    throw new ProductError(
      `El precio de venta no puede superar ${MAX_PRODUCT_PRICE.toLocaleString("es-AR")}.`
    );
  }
  return rounded;
}

function parseStock(value, label) {
  if (
    value === null ||
    value === "" ||
    typeof value === "boolean" ||
    (typeof value === "string" && value.trim() === "")
  ) {
    throw new ProductError(`${label} debe ser un número entero mayor o igual a 0.`);
  }

  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    throw new ProductError(`${label} debe ser un número entero mayor o igual a 0.`);
  }
  if (number > MAX_PRODUCT_STOCK) {
    throw new ProductError(`${label} no puede superar ${MAX_PRODUCT_STOCK}.`);
  }
  return number;
}

/**
 * Valida y normaliza los campos editables de un producto.
 * Acepta actualización parcial: `name`, `ean13Code`, `salePrice`,
 * `currentStock` y `minStock`. Devuelve solo los campos recibidos.
 */
export function normalizeProductChanges(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ProductError("El cuerpo de la petición debe ser un objeto.");
  }

  const changes = {};

  if (hasField(input, "name")) {
    if (typeof input.name !== "string") {
      throw new ProductError("El nombre del producto es obligatorio (máx. 255 caracteres).");
    }
    const name = input.name.trim();
    if (name === "" || name.length > 255) {
      throw new ProductError("El nombre del producto es obligatorio (máx. 255 caracteres).");
    }
    changes.name = name;
  }

  if (hasField(input, "ean13Code")) {
    if (typeof input.ean13Code !== "string" && typeof input.ean13Code !== "number") {
      throw new ProductError(
        "Código EAN-13 inválido: debe tener 13 dígitos con dígito verificador correcto."
      );
    }
    const code = normalizeEan13Code(input.ean13Code);
    if (!isValidEan13(code)) {
      throw new ProductError(
        "Código EAN-13 inválido: debe tener 13 dígitos con dígito verificador correcto."
      );
    }
    changes.ean13Code = code;
  }

  if (hasField(input, "salePrice")) {
    changes.salePrice = parsePrice(input.salePrice);
  }

  if (hasField(input, "currentStock")) {
    changes.currentStock = parseStock(input.currentStock, "El stock actual");
  }

  if (hasField(input, "minStock")) {
    changes.minStock = parseStock(input.minStock, "El stock mínimo");
  }

  if (Object.keys(changes).length === 0) {
    throw new ProductError(
      "No se enviaron campos para actualizar (name, ean13Code, salePrice, currentStock, minStock)."
    );
  }

  return changes;
}

const REQUIRED_NEW_PRODUCT_FIELDS = [
  "name",
  "ean13Code",
  "salePrice",
  "currentStock",
  "minStock",
];

/**
 * Valida los datos de un producto nuevo: exige nombre, EAN-13, precio y
 * ambos stocks (los valores 0 son válidos). Devuelve el estado completo listo
 * para crear `CProduct` en EspoCRM y guardar en `ProductoCache`.
 */
export function normalizeNewProduct(input = {}) {
  const changes = normalizeProductChanges(input);
  const missing = REQUIRED_NEW_PRODUCT_FIELDS.filter(
    (field) => changes[field] === undefined
  );
  if (missing.length > 0) {
    throw new ProductError(
      `Faltan campos obligatorios para crear el producto: ${missing.join(", ")}.`
    );
  }
  return changes;
}
