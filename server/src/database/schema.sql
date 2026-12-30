-- ============================================================================
-- Base de datos local del middleware — Vinoteca Sakura (Taller Chusmi)
-- Motor: MariaDB 13.x (esquema separado de la BD `espocrm`)
-- ============================================================================

CREATE DATABASE IF NOT EXISTS sakura_middleware
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE sakura_middleware;

-- ----------------------------------------------------------------------------
-- 1. Caché local de entidades administradas en EspoCRM (vía API REST)
--    Permite lectura < 1s por EAN-13 en Caja y operación offline ante caídas.
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS ProductoCache (
  id_producto VARCHAR(36) NOT NULL,
  codigo_ean13 VARCHAR(100) NOT NULL,
  nombre VARCHAR(255) NOT NULL,
  precio_venta DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  stock_actual INT NOT NULL DEFAULT 0,
  stock_minimo INT NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  ultima_sincronizacion DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_producto),
  UNIQUE KEY uq_producto_ean13 (codigo_ean13),
  KEY idx_producto_nombre (nombre)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ContactoCache (
  id_contacto VARCHAR(36) NOT NULL,
  nombre VARCHAR(150) NOT NULL,
  telefono_wa VARCHAR(32) NOT NULL,
  tipo ENUM('PROVEEDOR', 'CLIENTE') NOT NULL,
  en_whitelist BOOLEAN NOT NULL DEFAULT FALSE,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  ultima_sincronizacion DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_contacto),
  UNIQUE KEY uq_contacto_telefono_wa (telefono_wa),
  KEY idx_contacto_whitelist (en_whitelist, tipo)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 2. Módulo Escuchador (Baileys + Parser informal + Pedidos)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS AliasProducto (
  id_alias INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_producto VARCHAR(36) NOT NULL,
  texto_alias VARCHAR(120) NOT NULL,
  umbral_certeza DECIMAL(5, 2) NOT NULL DEFAULT 0.80,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_alias),
  UNIQUE KEY uq_alias_producto_texto (id_producto, texto_alias),
  KEY idx_alias_texto (texto_alias),
  CONSTRAINT chk_alias_umbral CHECK (umbral_certeza >= 0.00 AND umbral_certeza <= 1.00),
  CONSTRAINT fk_alias_producto
    FOREIGN KEY (id_producto) REFERENCES ProductoCache (id_producto)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS Pedido (
  id_pedido INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_contacto VARCHAR(36) NOT NULL,
  tipo_orden ENUM('COMPRA_PROVEEDOR', 'VENTA_MAYORISTA') NOT NULL,
  estado ENUM(
    'REVISION_MANUAL',
    'PENDIENTE_RECEPCION',
    'RECIBIDO',
    'CONFIRMADO',
    'CANCELADO'
  ) NOT NULL DEFAULT 'REVISION_MANUAL',
  monto_total DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  observaciones VARCHAR(500) NULL,
  sincronizado_crm BOOLEAN NOT NULL DEFAULT FALSE,
  id_crm VARCHAR(36) NULL,
  fecha_creacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_recepcion DATETIME NULL,
  fecha_actualizacion DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_pedido),
  KEY idx_pedido_estado (estado, fecha_creacion),
  KEY idx_pedido_contacto (id_contacto),
  KEY idx_pedido_sync (sincronizado_crm),
  CONSTRAINT fk_pedido_contacto
    FOREIGN KEY (id_contacto) REFERENCES ContactoCache (id_contacto)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS DetallePedido (
  id_detalle INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_pedido INT UNSIGNED NOT NULL,
  id_producto VARCHAR(36) NULL,
  texto_detectado VARCHAR(255) NULL,
  cantidad INT NOT NULL DEFAULT 1,
  precio_unitario DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id_detalle),
  KEY idx_detalle_pedido (id_pedido),
  KEY idx_detalle_pedido_producto (id_producto),
  CONSTRAINT chk_detalle_pedido_cantidad CHECK (cantidad > 0),
  CONSTRAINT fk_detalle_pedido
    FOREIGN KEY (id_pedido) REFERENCES Pedido (id_pedido)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_detalle_pedido_producto
    FOREIGN KEY (id_producto) REFERENCES ProductoCache (id_producto)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS LogMensaje (
  id_log BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_contacto VARCHAR(36) NULL,
  id_pedido INT UNSIGNED NULL,
  wa_message_id VARCHAR(128) NULL,
  telefono_remitente VARCHAR(32) NOT NULL,
  texto_raw TEXT NOT NULL,
  estado ENUM('PROCESADO', 'REVISION_MANUAL', 'IGNORADO', 'ERROR') NOT NULL,
  detalle_error VARCHAR(255) NULL,
  fecha_hora DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id_log),
  KEY idx_log_estado_fecha (estado, fecha_hora),
  KEY idx_log_contacto (id_contacto),
  KEY idx_log_pedido (id_pedido),
  KEY idx_log_wa_msg (wa_message_id),
  CONSTRAINT fk_log_contacto
    FOREIGN KEY (id_contacto) REFERENCES ContactoCache (id_contacto)
    ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT fk_log_pedido
    FOREIGN KEY (id_pedido) REFERENCES Pedido (id_pedido)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 3. Módulo de Caja (POS)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS TurnoCaja (
  id_turno INT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_cajero VARCHAR(120) NOT NULL,
  fecha_apertura DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  fecha_cierre DATETIME NULL,
  monto_inicial DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  monto_final_teorico DECIMAL(12, 2) NULL,
  monto_final_real DECIMAL(12, 2) NULL,
  estado ENUM('ABIERTO', 'CERRADO') NOT NULL DEFAULT 'ABIERTO',
  PRIMARY KEY (id_turno),
  KEY idx_turno_estado (estado, fecha_apertura)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS VentaPOS (
  id_venta INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_turno INT UNSIGNED NOT NULL,
  fecha_hora DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  medio_pago ENUM(
    'EFECTIVO',
    'TARJETA_DEBITO',
    'TARJETA_CREDITO',
    'TRANSFERENCIA',
    'QR',
    'COMBINADO'
  ) NOT NULL,
  detalle_pago JSON NULL,
  monto_total DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  estado ENUM('COMPLETADA', 'ANULADA') NOT NULL DEFAULT 'COMPLETADA',
  sincronizado_crm BOOLEAN NOT NULL DEFAULT FALSE,
  id_crm VARCHAR(36) NULL,
  PRIMARY KEY (id_venta),
  KEY idx_venta_turno (id_turno, fecha_hora),
  KEY idx_venta_sync (sincronizado_crm),
  CONSTRAINT fk_venta_turno
    FOREIGN KEY (id_turno) REFERENCES TurnoCaja (id_turno)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS DetalleVenta (
  id_detalle_venta INT UNSIGNED NOT NULL AUTO_INCREMENT,
  id_venta INT UNSIGNED NOT NULL,
  id_producto VARCHAR(36) NOT NULL,
  cantidad INT NOT NULL,
  precio_unitario DECIMAL(12, 2) NOT NULL,
  bonificacion DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id_detalle_venta),
  KEY idx_detalle_venta (id_venta),
  KEY idx_detalle_venta_producto (id_producto),
  CONSTRAINT chk_detalle_venta_cantidad CHECK (cantidad > 0),
  CONSTRAINT fk_detalle_venta
    FOREIGN KEY (id_venta) REFERENCES VentaPOS (id_venta)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_detalle_venta_producto
    FOREIGN KEY (id_producto) REFERENCES ProductoCache (id_producto)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ----------------------------------------------------------------------------
-- 4. Cola de resiliencia y auditoría de sincronización con EspoCRM
-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- 5. Autenticación: usuarios, preferencias y sesiones
-- ----------------------------------------------------------------------------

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ColaSincronizacion (
  id_cola BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  entidad ENUM('PRODUCTO', 'PEDIDO', 'VENTA_POS') NOT NULL,
  id_referencia VARCHAR(36) NOT NULL,
  operacion ENUM('CREAR', 'ACTUALIZAR_STOCK', 'ACTUALIZAR_PRODUCTO', 'ANULAR') NOT NULL,
  payload JSON NOT NULL,
  estado ENUM('PENDIENTE', 'PROCESADO', 'ERROR') NOT NULL DEFAULT 'PENDIENTE',
  intentos TINYINT UNSIGNED NOT NULL DEFAULT 0,
  ultimo_error VARCHAR(500) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id_cola),
  KEY idx_cola_estado (estado, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
