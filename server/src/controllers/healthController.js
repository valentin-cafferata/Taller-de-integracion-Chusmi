import { env } from "../config/env.js";
import { testConnection } from "../database/db.js";

const ESPOCRM_CHECK_TIMEOUT_MS = 5000;

async function checkDatabase() {
  try {
    await testConnection();
    return { status: "up" };
  } catch (error) {
    return { status: "down", error: error.message };
  }
}

async function checkEspoCRM() {
  const baseUrl = env.espocrm.baseUrl;
  const apiKey = env.espocrm.apiKey;

  if (!baseUrl || !apiKey) {
    return { status: "unconfigured" };
  }

  try {
    const normalizedBase = baseUrl.replace(/\/+$/, "");
    const res = await fetch(`${normalizedBase}/CProduct?maxSize=1`, {
      headers: { "X-Api-Key": apiKey },
      signal: AbortSignal.timeout(ESPOCRM_CHECK_TIMEOUT_MS),
    });

    if (!res.ok) {
      return { status: "down", httpStatus: res.status };
    }

    return { status: "up" };
  } catch (error) {
    return { status: "down", error: error.message };
  }
}

/**
 * GET /api/health
 * Informa el estado del middleware, la base local MariaDB y la conectividad con EspoCRM.
 */
async function getHealth(req, res) {
  const [database, espocrm] = await Promise.all([checkDatabase(), checkEspoCRM()]);

  const dbUp = database.status === "up";
  const crmUp = espocrm.status === "up";

  let status = "ok";
  if (!dbUp) {
    status = "error";
  } else if (!crmUp) {
    status = "degraded";
  }

  const httpStatus = dbUp ? 200 : 503;

  return res.status(httpStatus).json({
    ok: dbUp,
    status,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    services: {
      database,
      espocrm,
    },
  });
}

export {
  getHealth,
};
