import test from "node:test";
import assert from "node:assert/strict";

import { isValidEan13, normalizeEan13Code } from "../src/services/ean13.js";

test("acepta EAN-13 válidos del catálogo de prueba", () => {
  assert.equal(isValidEan13("7790895000010"), true);
  assert.equal(isValidEan13("7790895000102"), true);
});

test("normaliza espacios antes de validar", () => {
  assert.equal(normalizeEan13Code(" 7790895000010\n"), "7790895000010");
  assert.equal(isValidEan13("779 0895 000010"), true);
});

test("rechaza códigos con longitud incorrecta o no numéricos", () => {
  assert.equal(isValidEan13("779089500001"), false);
  assert.equal(isValidEan13("77908950000100"), false);
  assert.equal(isValidEan13("77908950000AB"), false);
  assert.equal(isValidEan13(""), false);
  assert.equal(isValidEan13(null), false);
});

test("rechaza EAN-13 con dígito verificador incorrecto", () => {
  assert.equal(isValidEan13("7790895000011"), false);
  assert.equal(isValidEan13("7790895000019"), false);
});
