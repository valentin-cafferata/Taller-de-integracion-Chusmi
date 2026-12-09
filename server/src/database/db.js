const path = require("path");
const mysql = require("mysql2/promise");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const pool = mysql.createPool({
  host: process.env.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || "espocrm",
  password: process.env.DB_PASSWORD || "espocrmpassword",
  database: process.env.DB_NAME || "sakura_middleware",
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: "Z",
});

/**
 * Ejecuta una consulta preparada sobre el pool de `sakura_middleware`.
 */
async function query(sql, params = []) {
  const [rows] = await pool.execute(sql, params);
  return rows;
}

/**
 * Verifica la conectividad contra MariaDB al iniciar el servidor.
 */
async function testConnection() {
  await pool.query("SELECT 1");
}

module.exports = {
  pool,
  query,
  testConnection,
};
