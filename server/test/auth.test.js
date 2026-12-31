import test from "node:test";
import assert from "node:assert/strict";

import {
  AuthError,
  buildGoogleAuthUrl,
  generateOAuthState,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isGoogleConfigured,
  normalizeEmail,
  normalizePreferences,
  normalizeUserName,
  parseCookieHeader,
  parsePreferences,
  validateEmail,
  validateGoogleProfile,
  validatePassword,
  verifyPassword,
} from "../src/services/authLogic.js";
import { toUserDto } from "../src/mappers/apiMappers.js";

test("normaliza y valida email y nombre", () => {
  assert.equal(normalizeEmail("  Lucas@Sakura.COM "), "lucas@sakura.com");
  assert.equal(validateEmail("lucas@sakura.com"), "lucas@sakura.com");
  assert.throws(() => validateEmail("sin-arroba"), AuthError);
  assert.throws(() => validateEmail(""), AuthError);
  assert.equal(normalizeUserName("  Lucas   Pérez "), "Lucas Pérez");
  assert.throws(() => normalizeUserName("   "), AuthError);
});

test("hash de contraseña scrypt es verificable y no reversible", async () => {
  const hash = await hashPassword("secreto123");
  assert.match(hash, /^scrypt\$\d+\$\d+\$\d+\$/);
  assert.equal(await verifyPassword("secreto123", hash), true);
  assert.equal(await verifyPassword("otra-clave", hash), false);
  assert.equal(await verifyPassword("secreto123", "hash-invalido"), false);
  assert.throws(() => validatePassword("corta"), AuthError);
});

test("token de sesión se guarda hasheado y viaja opaco", () => {
  const { token, tokenHash } = generateSessionToken();
  assert.ok(token.length >= 32);
  assert.equal(tokenHash, hashSessionToken(token));
  assert.notEqual(tokenHash, token);
  assert.equal(hashSessionToken(token).length, 64);
  assert.ok(generateOAuthState().length >= 20);
});

test("parsea cookies y preferencias de forma defensiva", () => {
  assert.deepEqual(parseCookieHeader("a=1; sakura_session=abc%2Ddef; vacia="), {
    a: "1",
    sakura_session: "abc-def",
    vacia: "",
  });
  assert.deepEqual(parseCookieHeader(""), {});
  assert.deepEqual(parsePreferences('{"cashierName":"Lucas"}'), {
    cashierName: "Lucas",
  });
  assert.deepEqual(parsePreferences("no-json"), {});
  assert.deepEqual(parsePreferences("[1,2]"), {});
});

test("normaliza preferencias conocidas y descarta inválidas", () => {
  const base = { cashierName: "Lucas", defaultView: "caja" };
  assert.deepEqual(
    normalizePreferences({ cashierName: "  Ana  ", defaultView: "reportes" }, base),
    { cashierName: "Ana", defaultView: "reportes" }
  );
  assert.deepEqual(normalizePreferences({ defaultView: "inexistente" }, base), {
    cashierName: "Lucas",
  });
  assert.deepEqual(normalizePreferences({ cashierName: "   " }, base), {
    defaultView: "caja",
  });
  assert.deepEqual(normalizePreferences({ defaultView: "conciliacion" }, base), {
    cashierName: "Lucas",
    defaultView: "pedidos",
  });
});

test("configuración y URL de Google OAuth", () => {
  assert.equal(isGoogleConfigured({}), false);
  assert.equal(
    isGoogleConfigured({ clientId: "x", clientSecret: "y", redirectUri: "z" }),
    true
  );

  const url = buildGoogleAuthUrl({
    clientId: "client-123",
    redirectUri: "http://localhost:3001/api/auth/google/callback",
    state: "estado",
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://accounts.google.com");
  assert.equal(parsed.searchParams.get("client_id"), "client-123");
  assert.equal(parsed.searchParams.get("response_type"), "code");
  assert.equal(parsed.searchParams.get("state"), "estado");
  assert.match(parsed.searchParams.get("scope"), /openid/);
});

test("valida el perfil de Google y exige email verificado", () => {
  const profile = validateGoogleProfile({
    sub: "123",
    email: "Ana@Sakura.com",
    email_verified: true,
    name: "Ana Gómez",
    picture: "https://foto",
  });
  assert.deepEqual(profile, {
    sub: "123",
    email: "ana@sakura.com",
    name: "Ana Gómez",
    picture: "https://foto",
  });

  assert.throws(
    () => validateGoogleProfile({ sub: "1", email: "a@b.com", email_verified: false }),
    AuthError
  );
  assert.throws(() => validateGoogleProfile({ email: "a@b.com" }), AuthError);
  assert.throws(
    () => validateGoogleProfile({ sub: "1", email: "invalido" }),
    AuthError
  );
});

test("toUserDto expone datos públicos sin hashes", () => {
  const dto = toUserDto({
    id_usuario: 7,
    nombre: "Lucas",
    email: "lucas@sakura.com",
    password_hash: "scrypt$...",
    google_sub: null,
    foto_url: null,
    rol: "ADMIN",
    preferencias: { cashierName: "Lucas" },
    activo: 1,
    ultimo_acceso: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  });
  assert.equal(dto.id, 7);
  assert.equal(dto.name, "Lucas");
  assert.equal(dto.email, "lucas@sakura.com");
  assert.equal(dto.role, "ADMIN");
  assert.equal(dto.active, true);
  assert.equal(dto.hasPassword, true);
  assert.equal(dto.hasGoogle, false);
  assert.deepEqual(dto.preferences, { cashierName: "Lucas" });
  assert.equal("passwordHash" in dto, false);
  assert.equal("password_hash" in dto, false);
  assert.equal(JSON.stringify(dto).includes("scrypt$"), false);
});
