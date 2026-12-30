import { env } from "../config/env.js";
import { parseCookieHeader } from "../services/authLogic.js";
import { getSessionUser } from "../services/authService.js";

export function getSessionToken(req) {
  const cookies = parseCookieHeader(req.headers?.cookie);
  return cookies[env.auth.cookieName] ?? "";
}

/**
 * Protege los endpoints privados: valida la cookie de sesión contra
 * `SesionUsuario` y adjunta la fila del usuario en `req.user`.
 */
export async function requireAuth(req, res, next) {
  try {
    const token = getSessionToken(req);
    if (!token) {
      return res.status(401).json({ ok: false, error: "No autenticado." });
    }

    const user = await getSessionUser(token);
    if (!user) {
      return res
        .status(401)
        .json({ ok: false, error: "Sesión inválida o vencida." });
    }

    req.user = user;
    req.sessionToken = token;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireAdmin(req, res, next) {
  if (!req.user || req.user.rol !== "ADMIN") {
    return res
      .status(403)
      .json({ ok: false, error: "No tenés permisos para esta acción." });
  }
  return next();
}
