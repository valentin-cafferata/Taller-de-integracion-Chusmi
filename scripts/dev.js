#!/usr/bin/env node
/**
 * Levanta backend (nodemon) y frontend (Vite) en una sola terminal.
 * Uso desde la raíz del repo: `npm run dev`.
 * No requiere dependencias extra en la raíz: usa `npm run dev` de cada carpeta.
 */

const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const rootDir = path.resolve(__dirname, "..");
const isWindows = process.platform === "win32";

const COLORS = {
  server: "\x1b[36m",
  client: "\x1b[35m",
  reset: "\x1b[0m",
};

const SERVICES = [
  { name: "server", cwd: path.join(rootDir, "server"), url: "http://localhost:3001" },
  { name: "client", cwd: path.join(rootDir, "client"), url: "http://localhost:5173" },
];

for (const service of SERVICES) {
  if (!fs.existsSync(path.join(service.cwd, "node_modules"))) {
    console.error(
      `No se encontró ${path.relative(rootDir, service.cwd)}/node_modules.`
    );
    console.error("Instalá las dependencias primero con: npm run setup");
    process.exit(1);
  }
}

console.log("Iniciando Vinoteca Sakura (backend + frontend)...");
for (const service of SERVICES) {
  console.log(`  ${service.name.padEnd(6)} -> ${service.url}`);
}
console.log("Presioná Ctrl+C para detener ambos procesos.\n");

const children = new Map();
let shuttingDown = false;
let exitCode = 0;
let forceExitTimer = null;

function prefixStream(stream, name, isError) {
  const color = COLORS[name] ?? "";
  const rl = readline.createInterface({ input: stream });
  rl.on("line", (line) => {
    const tag = `${color}[${name}]${COLORS.reset}`;
    (isError ? process.stderr : process.stdout).write(`${tag} ${line}\n`);
  });
}

function killChild(child) {
  if (!child || child.killed || child.exitCode !== null) return;
  if (isWindows) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // El proceso ya terminó.
    }
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  exitCode = code;
  if (forceExitTimer) clearTimeout(forceExitTimer);
  for (const child of children.values()) killChild(child);
  forceExitTimer = setTimeout(() => process.exit(exitCode), 1500);
  forceExitTimer.unref?.();
}

for (const service of SERVICES) {
  const childEnv = { ...process.env, FORCE_COLOR: "1" };
  delete childEnv.NO_COLOR;
  const child = spawn("npm run dev", {
    cwd: service.cwd,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
    detached: !isWindows,
  });
  children.set(service.name, child);
  prefixStream(child.stdout, service.name, false);
  prefixStream(child.stderr, service.name, true);

  child.on("error", (error) => {
    if (shuttingDown) return;
    console.error(`[${service.name}] No se pudo iniciar: ${error.message}`);
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    children.delete(service.name);
    if (shuttingDown) {
      if (children.size === 0) {
        if (forceExitTimer) clearTimeout(forceExitTimer);
        process.exit(exitCode);
      }
      return;
    }

    const detail = signal ? `señal ${signal}` : `código ${code ?? 0}`;
    console.error(
      `\n[${service.name}] El proceso terminó (${detail}). Deteniendo el resto...`
    );
    exitCode = code && code !== 0 ? code : 1;
    shutdown(exitCode);
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
