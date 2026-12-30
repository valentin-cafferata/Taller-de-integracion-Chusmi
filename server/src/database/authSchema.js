import { pool } from "./db.js";

const CREATE_USUARIO = `
CREATE TABLE IF NOT EXISTS Usuario (
  id_usuario INT UNSIGNED NOT NULL AUTO_INCREMENT,
  nombre VARCHAR(120) NOT NULL,
  email VARCHAR(190) NOT NULL,
  password_hash VARCHAR(255) NULL,
  google_sub VARCHAR(255) NULL,
  foto_url VARCHAR(500) NULL,
  rol ENUM('ADMIN') NOT NULL DEFAULT 'ADMIN',
  preferencias JSON NULL,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  ultimo_acceso DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_usuario),
  UNIQUE KEY uq_usuario_email (email),
  UNIQUE KEY uq_usuario_google_sub (google_sub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

const CREATE_SESION = `
CREATE TABLE IF NOT EXISTS SesionUsuario (
  token_hash CHAR(64) NOT NULL,
  id_usuario INT UNSIGNED NOT NULL,
  expira_en DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (token_hash),
  KEY idx_sesion_usuario (id_usuario),
  KEY idx_sesion_expira (expira_en),
  CONSTRAINT fk_sesion_usuario
    FOREIGN KEY (id_usuario) REFERENCES Usuario (id_usuario)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
`;

/**
 * Garantiza las tablas de usuarios y sesiones en instalaciones existentes.
 * Es idempotente y solo crea tablas nuevas en `sakura_middleware`.
 */
export async function ensureAuthSchema() {
  await pool.query(CREATE_USUARIO);
  await pool.query(CREATE_SESION);
}
