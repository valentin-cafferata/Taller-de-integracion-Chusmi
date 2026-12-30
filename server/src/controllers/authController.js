import { env } from "../config/env.js";
import { toUserDto } from "../mappers/apiMappers.js";
import {
  AuthError,
  generateOAuthState,
  isGoogleConfigured,
  parseCookieHeader,
} from "../services/authLogic.js";
import {
  authenticateLocal,
  createSession,
  deleteSession,
  fetchGoogleProfile,
  getGoogleAuthUrl,
  getOrCreateGoogleUser,
  hasUsers,
  registerAccount,
  updateProfile as updateProfileService,
} from "../services/authService.js";

const OAUTH_STATE_COOKIE = "sakura_oauth_state";
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function respondAuthError(res, error, fallback = "Error interno de autenticación.") {
  if (error instanceof AuthError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Auth]", error);
  return res.status(500).json({
    ok: false,
    error: fallback,
  });
}

function cookieOptions(extra = {}) {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.auth.cookieSecure,
    path: "/",
    ...extra,
  };
}

function setSessionCookie(res, session) {
  res.cookie(
    env.auth.cookieName,
    session.token,
    cookieOptions({ maxAge: session.maxAgeMs })
  );
}

function clearSessionCookie(res) {
  res.clearCookie(env.auth.cookieName, cookieOptions());
}

function redirectToClient(res, params = {}) {
  const base = `${String(env.auth.clientUrl).replace(/\/+$/, "")}/`;
  const url = new URL(base);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  }
  return res.redirect(url.toString());
}

/**
 * GET /api/auth/status
 * Estado público para que el login sepa si mostrar registro inicial y Google.
 */
async function getStatus(req, res) {
  try {
    const usersExist = await hasUsers();
    return res.json({
      ok: true,
      hasUsers: usersExist,
      registrationOpen: true,
      googleEnabled: isGoogleConfigured(env.auth.google),
    });
  } catch (error) {
    return respondAuthError(
      res,
      error,
      "No se pudo consultar el estado de autenticación."
    );
  }
}

/**
 * POST /api/auth/register
 * Registro público abierto: crea una cuenta local y abre la sesión.
 */
async function register(req, res) {
  try {
    const user = await registerAccount(req.body ?? {});
    const session = await createSession(user.id_usuario);
    setSessionCookie(res, session);
    return res.status(201).json({ ok: true, user: toUserDto(user) });
  } catch (error) {
    return respondAuthError(res, error, "No se pudo crear la cuenta.");
  }
}

/**
 * POST /api/auth/login
 * Inicio de sesión con email y contraseña.
 */
async function login(req, res) {
  try {
    const user = await authenticateLocal(req.body ?? {});
    const session = await createSession(user.id_usuario);
    setSessionCookie(res, session);
    return res.json({ ok: true, user: toUserDto(user) });
  } catch (error) {
    return respondAuthError(res, error, "No se pudo iniciar sesión.");
  }
}

/**
 * POST /api/auth/logout
 * Revoca la sesión actual y limpia la cookie.
 */
async function logout(req, res) {
  try {
    const cookies = parseCookieHeader(req.headers?.cookie);
    const token = cookies[env.auth.cookieName] ?? "";
    if (token) {
      await deleteSession(token);
    }
    clearSessionCookie(res);
    return res.json({ ok: true });
  } catch (error) {
    clearSessionCookie(res);
    return respondAuthError(res, error, "No se pudo cerrar la sesión.");
  }
}

/**
 * GET /api/auth/me
 * Usuario autenticado actual (requiere sesión).
 */
async function me(req, res) {
  return res.json({ ok: true, user: toUserDto(req.user) });
}

/**
 * PUT /api/auth/profile
 * Edita el nombre y las preferencias del usuario autenticado.
 */
async function updateProfile(req, res) {
  try {
    const user = await updateProfileService(
      req.user.id_usuario,
      req.body ?? {}
    );
    return res.json({ ok: true, user: toUserDto(user) });
  } catch (error) {
    return respondAuthError(res, error, "No se pudo actualizar el perfil.");
  }
}

/**
 * GET /api/auth/google
 * Inicia el flujo OAuth 2.0 / OpenID Connect con Google.
 */
function startGoogleAuth(req, res) {
  if (!isGoogleConfigured(env.auth.google)) {
    return redirectToClient(res, { authError: "google_no_configurado" });
  }

  try {
    const state = generateOAuthState();
    res.cookie(
      OAUTH_STATE_COOKIE,
      state,
      cookieOptions({ path: "/api/auth", maxAge: OAUTH_STATE_TTL_MS })
    );
    return res.redirect(getGoogleAuthUrl(state));
  } catch (error) {
    console.error("[Auth] No se pudo iniciar Google OAuth:", error?.message ?? error);
    return redirectToClient(res, { authError: "google_no_configurado" });
  }
}

/**
 * GET /api/auth/google/callback
 * Valida el state, canjea el código, obtiene el perfil y abre la sesión.
 */
async function googleCallback(req, res) {
  const cookies = parseCookieHeader(req.headers?.cookie);
  const storedState = cookies[OAUTH_STATE_COOKIE] ?? "";
  res.clearCookie(
    OAUTH_STATE_COOKIE,
    cookieOptions({ path: "/api/auth" })
  );

  if (req.query?.error) {
    return redirectToClient(res, { authError: "google_cancelado" });
  }

  const code = String(req.query?.code ?? "").trim();
  const state = String(req.query?.state ?? "").trim();
  if (!code) {
    return redirectToClient(res, { authError: "google_sin_codigo" });
  }
  if (!state || !storedState || state !== storedState) {
    return redirectToClient(res, { authError: "google_estado_invalido" });
  }

  try {
    const profile = await fetchGoogleProfile(code);
    const user = await getOrCreateGoogleUser(profile);
    const session = await createSession(user.id_usuario);
    setSessionCookie(res, session);
    return redirectToClient(res);
  } catch (error) {
    console.error("[Auth] Error en callback de Google:", error?.message ?? error);
    if (error instanceof AuthError && error.httpStatus === 403) {
      return redirectToClient(res, { authError: "google_usuario_desactivado" });
    }
    if (error instanceof AuthError && error.httpStatus === 409) {
      return redirectToClient(res, { authError: "google_cuenta_vinculada" });
    }
    return redirectToClient(res, { authError: "google_auth" });
  }
}

export {
  getStatus,
  googleCallback,
  login,
  logout,
  me,
  register,
  startGoogleAuth,
  updateProfile,
};
