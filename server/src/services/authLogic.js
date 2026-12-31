import crypto from "node:crypto";

/**
 * Error de negocio del módulo de autenticación. Lleva el código HTTP para que
 * los controladores respondan `{ ok: false, error }` sin exponer detalles internos.
 */
export class AuthError extends Error {
  constructor(message, httpStatus = 400) {
    super(message);
    this.name = "AuthError";
    this.httpStatus = httpStatus;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DEFAULT_VIEWS = [
  "whatsapp",
  "whitelist",
  "pedidos",
  "historial",
  "caja",
  "stock",
  "reportes",
  "ayuda",
  "configuracion",
];
const LEGACY_DEFAULT_VIEWS = {
  conciliacion: "pedidos",
};

function scryptAsync(password, salt, keyLength, options) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keyLength, options, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function validateEmail(value) {
  const email = normalizeEmail(value);
  if (!email) {
    throw new AuthError("El email es obligatorio.", 400);
  }
  if (email.length > 190 || !EMAIL_PATTERN.test(email)) {
    throw new AuthError("Ingresá un email válido.", 400);
  }
  return email;
}

export function normalizeUserName(value) {
  const name = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!name) {
    throw new AuthError("El nombre es obligatorio.", 400);
  }
  if (name.length > 120) {
    throw new AuthError("El nombre no puede superar los 120 caracteres.", 400);
  }
  return name;
}

export function validatePassword(value) {
  if (typeof value !== "string") {
    throw new AuthError("La contraseña es obligatoria.", 400);
  }
  if (value.length < 8) {
    throw new AuthError("La contraseña debe tener al menos 8 caracteres.", 400);
  }
  if (value.length > 128) {
    throw new AuthError("La contraseña no puede superar los 128 caracteres.", 400);
  }
  return value;
}

/**
 * Genera un hash `scrypt` con sal aleatoria. El formato guardado incluye los
 * parámetros para poder verificar sin depender de valores globales.
 */
export async function hashPassword(password) {
  const validPassword = validatePassword(password);
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(
    validPassword,
    salt,
    SCRYPT_KEY_LENGTH,
    SCRYPT_PARAMS
  );
  return [
    "scrypt",
    SCRYPT_PARAMS.N,
    SCRYPT_PARAMS.r,
    SCRYPT_PARAMS.p,
    salt.toString("base64url"),
    derived.toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") {
    return false;
  }

  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (
    !Number.isInteger(N) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    N <= 1 ||
    N > 1 << 20 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 16
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length === 0 || expected.length === 0) return false;

    const derived = await scryptAsync(password, salt, expected.length, {
      N,
      r,
      p,
      maxmem: SCRYPT_PARAMS.maxmem,
    });
    return (
      derived.length === expected.length &&
      crypto.timingSafeEqual(derived, expected)
    );
  } catch {
    return false;
  }
}

export function hashSessionToken(token) {
  return crypto.createHash("sha256").update(String(token ?? "")).digest("hex");
}

export function generateSessionToken() {
  const token = crypto.randomBytes(32).toString("base64url");
  return { token, tokenHash: hashSessionToken(token) };
}

export function generateOAuthState() {
  return crypto.randomBytes(24).toString("base64url");
}

export function parseCookieHeader(header) {
  const cookies = {};
  if (!header) return cookies;

  for (const part of String(header).split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const key = part.slice(0, index).trim();
    if (!key) continue;
    const rawValue = part.slice(index + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch {
      cookies[key] = rawValue;
    }
  }

  return cookies;
}

export function parsePreferences(raw) {
  if (!raw) return {};
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : {};
    } catch {
      return {};
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

/**
 * Normaliza las preferencias editables del usuario. Mantiene las claves
 * conocidas y descarta valores inválidos o vacíos.
 */
export function normalizePreferences(raw, base = {}) {
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const next = { ...parsePreferences(base) };

  if (Object.prototype.hasOwnProperty.call(source, "cashierName")) {
    const cashierName = String(source.cashierName ?? "").trim().slice(0, 120);
    if (cashierName) next.cashierName = cashierName;
    else delete next.cashierName;
  }

  if (Object.prototype.hasOwnProperty.call(source, "defaultView")) {
    const defaultView = String(source.defaultView ?? "").trim();
    const normalizedView = LEGACY_DEFAULT_VIEWS[defaultView] ?? defaultView;
    if (DEFAULT_VIEWS.includes(normalizedView)) next.defaultView = normalizedView;
    else delete next.defaultView;
  }

  return next;
}

export function isGoogleConfigured(googleConfig = {}) {
  return Boolean(
    String(googleConfig.clientId ?? "").trim() &&
      String(googleConfig.clientSecret ?? "").trim() &&
      String(googleConfig.redirectUri ?? "").trim()
  );
}

export function buildGoogleAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: String(clientId ?? ""),
    redirect_uri: String(redirectUri ?? ""),
    response_type: "code",
    scope: "openid email profile",
    state: String(state ?? ""),
    access_type: "online",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

export function validateGoogleProfile(profile) {
  if (!profile || typeof profile !== "object") {
    throw new AuthError("Google no devolvió un perfil válido.", 400);
  }

  const sub = String(profile.sub ?? "").trim();
  if (!sub) {
    throw new AuthError("Google no devolvió el identificador de la cuenta.", 400);
  }

  if (profile.email_verified === false || profile.email_verified === "false") {
    throw new AuthError("El email de la cuenta de Google no está verificado.", 400);
  }

  let email;
  try {
    email = validateEmail(profile.email);
  } catch {
    throw new AuthError("Google no devolvió un email válido.", 400);
  }

  const rawName = String(profile.name ?? "").trim().replace(/\s+/g, " ");
  const name = (rawName || email.split("@")[0]).slice(0, 120);
  const picture = String(profile.picture ?? "").trim().slice(0, 500);

  return { sub, email, name, picture };
}
