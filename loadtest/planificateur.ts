/** Test de charge LOCAL : durée et nombre de requêtes de chaque étape du planificateur (une passe complète), selon le
 * nombre de restaurants de la base. Aucun appel extérieur : `fetch` est coupé, les e-mails vont au journal.
 * SANS="étape" saute une étape trop longue pour la mesure.
 * Usage : DATABASE_URL=… npx tsx loadtest/planificateur.ts [HH:MM heure de Paris] [passes] */
import "../scripts/env";
import pg from "pg";

if (process.env.ALTAIR_ENV === "production" || !/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? ""))
  throw new Error("Refusé : base locale seulement.");
process.env.ALTAIR_MAIL_TRANSPORT = "log";
process.env.ALTAIR_PENNYLANE_TRANSPORT = "mock";
globalThis.fetch = () => Promise.reject(new Error("réseau coupé (test de charge)"));

let queries = 0;
const original = pg.Client.prototype.query;
pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
  queries++;
  return (original as (...a: unknown[]) => unknown).apply(this, args);
} as typeof original;

async function main() {
  const { schedulerSteps, activeSchedulerSteps } = await import("@/lib/scheduler");
  const { pool } = await import("@/lib/db/pool");
  const hhmm = process.argv[2] ?? "10:05";
  const day =
    process.env.JOUR ??
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  for (let pass = 1; pass <= Number(process.argv[3] ?? 2); pass++) {
    // Heure d'hiver (+01:00) : suffisant pour une mesure de durée.
    const now = new Date(new Date(`${day}T${hhmm}:00+01:00`).getTime() + (pass - 1) * 15 * 60_000);
    const out: { etape: string; ms: number; requetes: number; erreur: string }[] = [];
    const t0 = Date.now();
    for (const step of activeSchedulerSteps(schedulerSteps(now)).run) {
      if (step.name === process.env.SANS) continue;
      const t = Date.now(),
        q = queries;
      let erreur = "";
      await step.run().catch((e) => (erreur = String(e?.message ?? e).slice(0, 80)));
      out.push({ etape: step.name, ms: Date.now() - t, requetes: queries - q, erreur });
    }
    console.log(`\nPasse ${pass} : ${Date.now() - t0} ms, ${out.reduce((s, o) => s + o.requetes, 0)} requêtes`);
    console.table(out.sort((a, b) => b.ms - a.ms).slice(0, 18));
  }
  await pool.end();
}
void main();
