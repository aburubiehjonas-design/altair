// Test de charge LOCAL : relève toutes les 30 s la mémoire du serveur et les connexions à la base, jusqu'à SIGTERM, puis
// compare le deuxième quart de l'essai (serveur chaud) au dernier : une fuite se voit à une moyenne qui monte.
// Usage : DATABASE_URL=… node loadtest/surveiller.mjs <pid du serveur>      (lancé par capacite.sh)
import pg from "pg";
import { readFileSync } from "node:fs";

const racine = Number(process.argv[2]);
const PAS = Number(process.env.PAS_S ?? 30) * 1000;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const enfants = (pid) => {
  try {
    return readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim().split(" ").filter(Boolean).map(Number);
  } catch {
    return [];
  }
};
const famille = (pid) => [pid, ...enfants(pid).flatMap(famille)];
const memoire = (pid) => {
  try {
    return Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1] ?? 0) / 1024;
  } catch {
    return 0;
  }
};

const releves = [];
const copies = new Set();
async function relever() {
  const pids = famille(racine);
  for (const pid of pids.slice(1)) copies.add(pid);
  const { rows } = await db.query(
    `SELECT count(*)::int connexions, count(*) FILTER (WHERE state = 'idle in transaction')::int ouvertes
     FROM pg_stat_activity WHERE datname = current_database() AND usename = 'altair_app'`,
  );
  releves.push({ mo: Math.round(pids.reduce((s, p) => s + memoire(p), 0)), ...rows[0] });
}
await relever();
const horloge = setInterval(() => void relever().catch((e) => console.error("relevé manqué :", e.message)), PAS);

process.on("SIGTERM", () => {
  clearInterval(horloge);
  void bilan();
});
async function bilan() {
  await db.end();
  const quart = Math.max(1, Math.floor(releves.length / 4));
  const moyenne = (l, cle) => Math.round(l.reduce((s, r) => s + r[cle], 0) / l.length);
  const chaud = releves.slice(quart, 2 * quart);
  const fin = releves.slice(-quart);
  const max = (cle) => Math.max(...releves.map((r) => r[cle]));
  console.log(`\nMémoire et connexions (${releves.length} relevés)`);
  console.table({
    "mémoire (Mo)": { "serveur chaud": moyenne(chaud, "mo"), fin: moyenne(fin, "mo"), maximum: max("mo") },
    "connexions à la base": {
      "serveur chaud": moyenne(chaud, "connexions"),
      fin: moyenne(fin, "connexions"),
      maximum: max("connexions"),
    },
    "transactions oubliées ouvertes": {
      "serveur chaud": moyenne(chaud, "ouvertes"),
      fin: moyenne(fin, "ouvertes"),
      maximum: max("ouvertes"),
    },
  });
  const attendues = enfants(racine).length;
  console.log(
    copies.size > attendues
      ? `Copies du serveur relancées : ${copies.size - attendues}`
      : "Aucune copie du serveur relancée.",
  );
}
