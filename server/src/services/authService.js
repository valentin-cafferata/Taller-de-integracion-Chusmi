import { env } from "../config/env.js";
import { pool } from "../database/db.js";
import {
  AuthError,
  buildGoogleAuthUrl,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  isGoogleConfigured,
  normalizeEmail,
  normalizePreferences,
  normalizeUserName,
  validateEmail,
  validateGoogleProfile,
  validatePassword,
  verifyPassword,
} from "./authLogic.js";

const USER_COLUMNS = `
  id_usuario,
  nombre,
  email,
  password_hash,
  google_sub,
  foto_url,
  rol,
  preferencias,
  activo,
  ultimo_acceso,
  created_at,
  updated_at
`;

export async function hasUsers() {
  const [rows] = await pool.query("SELECT COUNT(*) AS total FROM Usuario");
  return Number(rows[0]?.total ?? 0) > 0;
}

export async function getUserById(id) {
  const [rows] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM Usuario WHERE id_usuario = ? LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

async function getUserByEmail(email) {
  const [rows] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM Usuario WHERE email = ? LIMIT 1`,
    [normalizeEmail(email)]
  );
  return rows[0] ?? null;
}

async function getUserByGoogleSub(googleSub) {
  const [rows] = await pool.execute(
    `SELECT ${USER_COLUMNS} FROM Usuario WHERE google_sub = ? LIMIT 1`,
    [googleSub]
  );
  return rows[0] ?? null;
}

export async function listUsers() {
  const [rows] = await pool.query(
    `SELECT ${USER_COLUMNS} FROM Usuario ORDER BY created_at ASC, id_usuario ASC`
  );
  return rows;
}

/**
 * Crea un usuario local con contraseña. Usado tanto para el primer
 * administrador (bootstrap) como por la gestión de usuarios.
 */
export async function createUser({ name, email, password, preferences } = {}) {
  const normalizedName = normalizeUserName(name);
  const normalizedEmail = validateEmail(email);
  const validPassword = validatePassword(password);
  const passwordHash = await hashPassword(validPassword);
  const normalizedPreferences =
    preferences !== undefined
      ? normalizePreferences(preferences, {})
      : normalizePreferences({ cashierName: normalizedName }, {});

  try {
    const [result] = await pool.execute(
      `INSERT INTO Usuario
         (nombre, email, password_hash, preferencias, rol, activo)
       VALUES (?, ?, ?, ?, 'ADMIN', TRUE)`,
      [
        normalizedName,
        normalizedEmail,
        passwordHash,
        Object.keys(normalizedPreferences).length
          ? JSON.stringify(normalizedPreferences)
          : null,
      ]
    );
    return getUserById(result.insertId);
  } catch (error) {
    if (error?.code === "ER_DUP_ENTRY") {
      throw new AuthError("Ya existe un usuario con ese email.", 409);
    }
    throw error;
  }
}

/**
 * Registro público abierto: cualquier persona con el enlace puede crear su
 * cuenta local con email y contraseña. Todos los usuarios tienen rol ADMIN.
 */
export async function registerAccount(payload = {}) {
  return createUser(payload);
}

export async function authenticateLocal({ email, password } = {}) {
  const normalizedEmail = normalizeEmail(email);
  const user = normalizedEmail ? await getUserByEmail(normalizedEmail) : null;
  const genericError = new AuthError("Email o contraseña incorrectos.", 401);

  if (!user || !user.password_hash) {
    throw genericError;
  }

  const valid = await verifyPassword(String(password ?? ""), user.password_hash);
  if (!valid) {
    throw genericError;
  }

  if (!user.activo) {
    throw new AuthError("Tu usuario está desactivado. Contactá a un administrador.", 403);
  }

  await pool.execute(
    "UPDATE Usuario SET ultimo_acceso = ? WHERE id_usuario = ?",
    [new Date(), user.id_usuario]
  );
  return getUserById(user.id_usuario);
}

/**
 * Crea una sesión opaca en `SesionUsuario`. En la BD solo se guarda el hash
 * SHA-256 del token; el token viaja únicamente en la cookie httpOnly.
 */
export async function createSession(userId) {
  const { token, tokenHash } = generateSessionToken();
  const ttlDays = Math.max(1, Number(env.auth.sessionTtlDays) || 7);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1000);

  await pool.execute("DELETE FROM SesionUsuario WHERE expira_en <= ?", [now]);
  await pool.execute(
    `INSERT INTO SesionUsuario (token_hash, id_usuario, expira_en)
     VALUES (?, ?, ?)`,
    [tokenHash, userId, expiresAt]
  );

  return { token, expiresAt, maxAgeMs: ttlDays * 24 * 60 * 60 * 1000 };
}

export async function getSessionUser(token) {
  if (!token) return null;
  const tokenHash = hashSessionToken(token);
  const [rows] = await pool.execute(
    `SELECT ${USER_COLUMNS.split(",")
      .map((column) => `u.${column.trim()}`)
      .join(", ")}
     FROM SesionUsuario s
     INNER JOIN Usuario u ON u.id_usuario = s.id_usuario
     WHERE s.token_hash = ?
       AND s.expira_en > ?
       AND u.activo = TRUE
     LIMIT 1`,
    [tokenHash, new Date()]
  );
  return rows[0] ?? null;
}

export async function deleteSession(token) {
  if (!token) return;
  await pool.execute("DELETE FROM SesionUsuario WHERE token_hash = ?", [
    hashSessionToken(token),
  ]);
}

export async function deleteUserSessions(userId, exceptToken = "") {
  if (exceptToken) {
    await pool.execute(
      "DELETE FROM SesionUsuario WHERE id_usuario = ? AND token_hash <> ?",
      [userId, hashSessionToken(exceptToken)]
    );
    return;
  }
  await pool.execute("DELETE FROM SesionUsuario WHERE id_usuario = ?", [userId]);
}

export async function updateProfile(userId, payload = {}) {
  const existing = await getUserById(userId);
  if (!existing) {
    throw new AuthError("Usuario no encontrado.", 404);
  }

  const updates = [];
  const params = [];

  if (payload.name !== undefined) {
    updates.push("nombre = ?");
    params.push(normalizeUserName(payload.name));
  }

  if (payload.preferences !== undefined) {
    const merged = normalizePreferences(payload.preferences, existing.preferencias);
    updates.push("preferencias = ?");
    params.push(Object.keys(merged).length ? JSON.stringify(merged) : null);
  }

  if (updates.length === 0) return existing;

  params.push(userId);
  await pool.execute(
    `UPDATE Usuario SET ${updates.join(", ")} WHERE id_usuario = ?`,
    params
  );
  return getUserById(userId);
}

export async function updateUser(userId, payload = {}, currentUserId = null) {
  const existing = await getUserById(userId);
  if (!existing) {
    throw new AuthError("Usuario no encontrado.", 404);
  }

  const updates = [];
  const params = [];
  let passwordChanged = false;

  if (payload.name !== undefined) {
    updates.push("nombre = ?");
    params.push(normalizeUserName(payload.name));
  }

  if (payload.active !== undefined) {
    if (typeof payload.active !== "boolean") {
      throw new AuthError("El estado activo debe ser verdadero o falso.", 400);
    }
    if (currentUserId !== null && userId === currentUserId && payload.active === false) {
      throw new AuthError("No podés desactivar tu propio usuario.", 409);
    }
    updates.push("activo = ?");
    params.push(payload.active);
  }

  if (payload.password !== undefined && String(payload.password) !== "") {
    const validPassword = validatePassword(payload.password);
    const passwordHash = await hashPassword(validPassword);
    updates.push("password_hash = ?");
    params.push(passwordHash);
    passwordChanged = true;
  }

  if (updates.length === 0) return existing;

  params.push(userId);
  await pool.execute(
    `UPDATE Usuario SET ${updates.join(", ")} WHERE id_usuario = ?`,
    params
  );

  if (passwordChanged && userId !== currentUserId) {
    await deleteUserSessions(userId);
  }

  return getUserById(userId);
}

/**
 * Obtiene (o crea) el usuario asociado a un perfil de Google. Si ya existe un
 * usuario local con el mismo email, vincula la cuenta de Google sin duplicarlo.
 */
export async function getOrCreateGoogleUser(profile) {
  const validated = validateGoogleProfile(profile);
  let user = await getUserByGoogleSub(validated.sub);

  if (!user) {
    const emailUser = await getUserByEmail(validated.email);
    if (emailUser) {
      if (emailUser.google_sub && emailUser.google_sub !== validated.sub) {
        throw new AuthError(
          "Ese email ya está vinculado a otra cuenta de Google.",
          409
        );
      }
      if (!emailUser.activo) {
        throw new AuthError(
          "Tu usuario está desactivado. Contactá a un administrador.",
          403
        );
      }
      await pool.execute(
        `UPDATE Usuario
         SET google_sub = ?,
             foto_url = COALESCE(?, foto_url),
             ultimo_acceso = ?
         WHERE id_usuario = ?`,
        [validated.sub, validated.picture || null, new Date(), emailUser.id_usuario]
      );
      user = await getUserById(emailUser.id_usuario);
    } else {
      const preferences = normalizePreferences(
        { cashierName: validated.name },
        {}
      );
      try {
        const [result] = await pool.execute(
          `INSERT INTO Usuario
             (nombre, email, google_sub, foto_url, preferencias, rol, activo, ultimo_acceso)
           VALUES (?, ?, ?, ?, ?, 'ADMIN', TRUE, ?)`,
          [
            validated.name,
            validated.email,
            validated.sub,
            validated.picture || null,
            JSON.stringify(preferences),
            new Date(),
          ]
        );
        user = await getUserById(result.insertId);
      } catch (error) {
        if (error?.code === "ER_DUP_ENTRY") {
          user = await getUserByGoogleSub(validated.sub);
        } else {
          throw error;
        }
      }
    }
  }

  if (!user) {
    throw new AuthError("No se pudo crear el usuario con Google.", 500);
  }
  if (!user.activo) {
    throw new AuthError(
      "Tu usuario está desactivado. Contactá a un administrador.",
      403
    );
  }

  await pool.execute(
    `UPDATE Usuario
     SET ultimo_acceso = ?,
         foto_url = COALESCE(?, foto_url)
     WHERE id_usuario = ?`,
    [new Date(), validated.picture || null, user.id_usuario]
  );
  return getUserById(user.id_usuario);
}

export function getGoogleAuthUrl(state) {
  if (!isGoogleConfigured(env.auth.google)) {
    throw new AuthError(
      "El inicio de sesión con Google no está configurado.",
      503
    );
  }
  return buildGoogleAuthUrl({
    clientId: env.auth.google.clientId,
    redirectUri: env.auth.google.redirectUri,
    state,
  });
}

/**
 * Intercambia el código OAuth por un token y consulta el perfil en Google.
 */
export async function fetchGoogleProfile(code) {
  if (!isGoogleConfigured(env.auth.google)) {
    throw new AuthError(
      "El inicio de sesión con Google no está configurado.",
      503
    );
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(code ?? ""),
      client_id: env.auth.google.clientId,
      client_secret: env.auth.google.clientSecret,
      redirect_uri: env.auth.google.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) {
    console.warn(
      `[Auth] Google rechazó el código OAuth (HTTP ${tokenResponse.status}).`
    );
    throw new AuthError("No se pudo validar la cuenta con Google.", 502);
  }

  const infoResponse = await fetch(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    }
  );
  const info = await infoResponse.json().catch(() => ({}));
  if (!infoResponse.ok) {
    console.warn(
      `[Auth] Google no devolvió el perfil (HTTP ${infoResponse.status}).`
    );
    throw new AuthError("No se pudo obtener el perfil de Google.", 502);
  }

  return validateGoogleProfile(info);
}
