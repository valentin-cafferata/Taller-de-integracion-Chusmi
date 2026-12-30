import { toUserDto } from "../mappers/apiMappers.js";
import { AuthError } from "../services/authLogic.js";
import {
  createUser,
  listUsers as listUsersService,
  updateUser as updateUserService,
} from "../services/authService.js";

function parseUserId(rawId) {
  const text = String(rawId ?? "").trim();
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isInteger(id) && id > 0 && id <= 4294967295 ? id : null;
}

function respondUserError(res, error, fallback = "Error interno al gestionar usuarios.") {
  if (error instanceof AuthError) {
    return res.status(error.httpStatus).json({ ok: false, error: error.message });
  }

  console.error("[Users]", error);
  return res.status(500).json({
    ok: false,
    error: fallback,
  });
}

/**
 * GET /api/users
 * Lista todos los usuarios (sin hashes de contraseña).
 */
async function listUsers(req, res) {
  try {
    const users = await listUsersService();
    return res.json({
      ok: true,
      total: users.length,
      items: users.map(toUserDto),
    });
  } catch (error) {
    return respondUserError(res, error, "No se pudieron listar los usuarios.");
  }
}

/**
 * POST /api/users
 * Crea un usuario local con contraseña desde Configuración > Usuarios.
 */
async function create(req, res) {
  try {
    const user = await createUser(req.body ?? {});
    return res.status(201).json({ ok: true, item: toUserDto(user) });
  } catch (error) {
    return respondUserError(res, error, "No se pudo crear el usuario.");
  }
}

/**
 * PUT /api/users/:id
 * Edita nombre, estado activo y/o contraseña de un usuario.
 */
async function update(req, res) {
  try {
    const id = parseUserId(req.params?.id);
    if (id === null) {
      return res.status(400).json({ ok: false, error: "ID de usuario inválido." });
    }
    const user = await updateUserService(id, req.body ?? {}, req.user?.id_usuario);
    return res.json({ ok: true, item: toUserDto(user) });
  } catch (error) {
    return respondUserError(res, error, "No se pudo actualizar el usuario.");
  }
}

export { create, listUsers, update };
