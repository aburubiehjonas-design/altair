/**
 * Lancement de l'application sur plusieurs processus (test de charge 18 restaurants, 2026-12-13) : un seul processus
 * Node n'utilise qu'un cœur, saturé en rush. ALTAIR_APP_WORKERS copies du serveur Next partagent le port 3000.
 * - Planificateur : chaque copie le démarre, le verrou PostgreSQL (TEC-010) n'en laisse passer qu'une à la fois ;
 *   l'état de la dernière passe est relayé à toutes les copies (console de supervision juste, quelle que soit la copie).
 * - Une copie qui s'arrête est relancée (délai croissant) ; SIGTERM arrête proprement toutes les copies.
 * ALTAIR_APP_WORKERS=1 : comportement d'avant (server.js seul, sans processus parent).
 */
const cluster = require("node:cluster");
const path = require("node:path");

const n = Math.max(1, Math.min(8, Number.parseInt(process.env.ALTAIR_APP_WORKERS ?? "2", 10) || 1));
const heapMb = Number.parseInt(process.env.ALTAIR_APP_WORKER_HEAP_MB ?? "", 10);

if (n === 1 || !cluster.isPrimary) {
  require(path.join(__dirname, "server.js"));
} else {
  if (heapMb > 0) cluster.setupPrimary({ execArgv: [...process.execArgv, `--max-old-space-size=${heapMb}`] });
  let stopping = false;
  const restarts = new Map();
  const start = (slot) => {
    const w = cluster.fork({ ALTAIR_WORKER_SLOT: String(slot) });
    w.on("message", (m) => {
      if (m && typeof m === "object" && "altairSchedulerTick" in m) {
        for (const other of Object.values(cluster.workers ?? {})) if (other && other.id !== w.id) other.send(m);
      }
    });
    w.on("exit", (code, signal) => {
      if (stopping) return;
      const k = (restarts.get(slot) ?? 0) + 1;
      restarts.set(slot, k);
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(k - 1, 5));
      console.error(`[cluster] copie ${slot} arrêtée (${signal ?? code}), relance dans ${wait / 1000} s`);
      setTimeout(() => start(slot), wait).unref();
      setTimeout(() => restarts.set(slot, 0), 10 * 60_000).unref();
    });
  };
  for (let i = 1; i <= n; i++) start(i);
  console.info(`[cluster] ${n} copies de l'application démarrées`);
  const stop = (sig) => {
    stopping = true;
    for (const w of Object.values(cluster.workers ?? {})) w?.process.kill(sig);
    setTimeout(() => process.exit(0), 10_000).unref();
    let left = Object.keys(cluster.workers ?? {}).length;
    if (!left) process.exit(0);
    cluster.on("exit", () => {
      if (--left <= 0) process.exit(0);
    });
  };
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
}
