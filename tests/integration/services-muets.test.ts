import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { siLibre } from "@/lib/db/verrou";
import { runSchedulerSteps } from "@/lib/scheduler";
import type { SchedulerStep } from "@/lib/scheduler-commun";
import { runPublicDataSync } from "@/lib/services/steering/public-data";
import { runWeatherSync } from "@/lib/services/steering/weather";
import { publicSourcesCheck } from "@/lib/services/platform/public-sources";
import { makeTenant, resetTestDatabase } from "./helpers";

// Un service extérieur muet ne retient pas le planificateur, et finit par être signalé (C12-080 à C12-084). Données fictives.
const NOW = new Date("2026-12-25T10:00:00Z");
const ilYA = (h: number) => new Date(NOW.getTime() - h * 3600_000);
const journal = () => ({ error: vi.fn(), warn: vi.fn() });
const attendre = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** SIRET fictifs mais valides (clé de Luhn). */
function siretFictif(i: number) {
  const base = String(9000000000000 + i * 7);
  for (let k = 0; k < 10; k++) {
    const s = `${base}${k}`;
    const total = [...s].reverse().reduce((t, c, j) => {
      const v = Number(c) * (j % 2 ? 2 : 1);
      return t + (v > 9 ? v - 9 : v);
    }, 0);
    if (total % 10 === 0) return s;
  }
  throw new Error("clé introuvable");
}

beforeAll(async () => {
  await resetTestDatabase();
  const t = await makeTenant("Muet");
  const [co] = await db
    .insert(schema.companies)
    .values({ organizationId: t.org.id, legalName: "Muet SAS" })
    .returning();
  for (let i = 0; i < 12; i++) {
    const place = `48.8${i + 10},2.3${i + 10}`;
    const [lat, lng] = place.split(",") as [string, string];
    await db.insert(schema.weatherPlaces).values({ place, lat, lng });
    await db.insert(schema.establishments).values({
      organizationId: t.org.id,
      companyId: co!.id,
      name: `Muet ${i}`,
      siret: siretFictif(i),
      weatherPlace: place,
    });
  }
});
beforeEach(async () => {
  await db.delete(schema.contextSources);
  await db.update(schema.weatherPlaces).set({ lastAttemptAt: null, lastError: null, forecastExpiresAt: null });
});
afterAll(async () => {
  await pool.end();
});

describe("planificateur : une étape qui ne finit pas", () => {
  it("n'empêche pas les suivantes, n'est jamais lancée en double, et son résultat est repris", async () => {
    let finir!: () => void;
    let lancements = 0;
    const mails = vi.fn(async () => {});
    const steps: SchedulerStep[] = [
      {
        name: "service muet",
        run: () => {
          lancements++;
          return new Promise<void>((_ok, ko) => (finir = () => ko(new Error("panne fictive"))));
        },
      },
      { name: "file d'e-mails (essai)", run: mails },
    ];
    const opts = {
      limiteMs: 100,
      exclusif: (n: string, f: () => Promise<unknown>) => siLibre(`essai-planificateur:${n}`, f),
    };
    const un = await runSchedulerSteps(steps, journal(), opts);
    expect(mails).toHaveBeenCalledTimes(1);
    expect(un).toMatchObject({ failed: [], slow: ["service muet"] });

    // Passe suivante : toujours en cours, donc sautée et signalée ; les e-mails partent.
    const deux = await runSchedulerSteps(steps, journal(), opts);
    expect(lancements).toBe(1);
    expect(mails).toHaveBeenCalledTimes(2);
    expect(deux.failed).toEqual([
      { name: "service muet", error: expect.stringMatching(/toujours en cours/) as unknown as string },
    ]);

    // Finie en erreur entre deux passes : l'erreur est rapportée, une seule fois, et l'étape reprend.
    finir();
    await attendre(50);
    const reprise = vi.fn(async () => {});
    const trois = await runSchedulerSteps([{ name: "service muet", run: reprise }], journal(), opts);
    expect(reprise).toHaveBeenCalledTimes(1);
    expect(trois.failed).toEqual([{ name: "service muet", error: "panne fictive" }]);
    expect((await runSchedulerSteps([{ name: "service muet", run: reprise }], journal(), opts)).failed).toEqual([]);
  });

  it("n'est pas lancée si l'autre copie du serveur la fait encore", async () => {
    const run = vi.fn(async () => {});
    const r = await runSchedulerSteps([{ name: "prise ailleurs", run }], journal(), {
      exclusif: async () => ({ pris: false }),
    });
    expect(run).not.toHaveBeenCalled();
    expect(r.failed).toHaveLength(1);
  });

  it("une tâche du jour finie après coup compte comme faite", async () => {
    let finir!: (v: boolean) => void;
    const step: SchedulerStep = {
      name: "tâche du jour lente",
      quotidienne: true,
      run: () => new Promise<boolean>((ok) => (finir = ok)),
    };
    expect((await runSchedulerSteps([step], journal(), { limiteMs: 50 })).dailyDone).toEqual([]);
    finir(true);
    await attendre(20);
    const r = await runSchedulerSteps([{ ...step, run: async () => false }], journal(), { limiteMs: 50 });
    expect(r).toMatchObject({ failed: [], dailyDone: ["tâche du jour lente"] });
  });
});

describe("service public en panne", () => {
  it("n'est pas interrogé une fois par restaurant dans la même passe", async () => {
    const appels = { alim: 0, meteo: 0 };
    const panne = (async (input: string | URL | Request) => {
      const host = new URL(String(input)).hostname;
      if (host === "dgal.opendatasoft.com") appels.alim++;
      if (host === "api.met.no") appels.meteo++;
      return new Response("panne", { status: 503 });
    }) as typeof fetch;
    await runPublicDataSync(NOW, { fetchImpl: panne, hour: 10 });
    await runWeatherSync(NOW, { fetchImpl: panne, hour: 7 });
    expect(appels).toEqual({ alim: 3, meteo: 3 });
    // Les autres restaurants passent à la passe suivante : personne n'est oublié.
    await runPublicDataSync(new Date(NOW.getTime() + 900_000), { fetchImpl: panne, hour: 10 });
    expect(appels.alim).toBe(6);
  });

  it("est signalé quand aucune lecture n'a réussi depuis plusieurs jours, pas après une nuit", async () => {
    const t = schema.contextSources;
    await db.insert(t).values([
      { source: "rappelconso", lastAttemptAt: ilYA(1), lastSuccessAt: ilYA(30), lastError: "HTTP 503" },
      // Un seul restaurant en erreur, les autres lus : la source répond.
      { source: "alimconfiance:1", lastAttemptAt: ilYA(1), lastSuccessAt: null, lastError: "HTTP 500" },
      { source: "alimconfiance:2", lastAttemptAt: ilYA(2), lastSuccessAt: ilYA(2), lastError: null },
      // Établissement parti depuis longtemps : plus essayé, plus compté.
      { source: "que_faire_a_paris:x", lastAttemptAt: ilYA(500), lastSuccessAt: null, lastError: "HTTP 500" },
    ]);
    expect(await publicSourcesCheck(db, NOW)).toMatchObject({ status: "ok" });
    await db.update(t).set({ lastSuccessAt: ilYA(24 * 4) });
    const c = await publicSourcesCheck(db, NOW);
    expect(c).toMatchObject({ code: "sources_publiques", status: "attention" });
    expect(c.detail).toContain("RappelConso (rappels de produits), dernière lecture le 21 décembre");
    expect(c.detail).not.toContain("Alim");
    expect(c.parts?.length).toBeGreaterThan(0);
    for (const p of c.parts!) expect(c.detail).toContain(p); // un défaut de plus se reconnaît à son nom (C14-138)
  });

  it("C14-126 : un seul restaurant toujours en échec ne rend pas la source muette quand les autres sont lus chaque semaine", async () => {
    const t = schema.contextSources;
    await db.delete(t);
    await db.insert(t).values([
      { source: "alimconfiance:1", lastAttemptAt: ilYA(1), lastSuccessAt: null, lastError: "HTTP 500" },
      { source: "alimconfiance:2", lastAttemptAt: ilYA(24 * 4), lastSuccessAt: ilYA(24 * 4), lastError: null },
    ]);
    expect(await publicSourcesCheck(db, NOW)).toMatchObject({ status: "ok" });
    // Plus aucune réussite depuis dix jours : signalée, avec la vraie date de dernière lecture.
    await db.update(t).set({ lastSuccessAt: ilYA(24 * 10) });
    expect((await publicSourcesCheck(db, NOW)).detail).toContain("dernière lecture le 15 décembre");
    await db.delete(t);
  });

  it("prévisions météo : signalées quand aucun lieu n'a été relu depuis plusieurs jours", async () => {
    const wp = schema.weatherPlaces;
    await db.update(wp).set({ lastAttemptAt: ilYA(1), lastError: "HTTP 503", forecastExpiresAt: ilYA(24 * 5) });
    expect((await publicSourcesCheck(db, NOW)).detail).toContain("Prévisions météo");
    await db.update(wp).set({ lastError: null });
    expect(await publicSourcesCheck(db, NOW)).toMatchObject({ status: "ok" });
  });
});

describe("base redémarrée", () => {
  it("une connexion coupée, prise ou au repos, n'arrête pas le serveur", async () => {
    const inattendues: unknown[] = [];
    const ecoute = (e: unknown) => inattendues.push(e);
    process.on("uncaughtException", ecoute);
    const avertir = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const prise = await pool.connect();
      const repos = await pool.connect();
      const pid = async (c: typeof prise) => (await c.query<{ p: number }>("SELECT pg_backend_pid() AS p")).rows[0]!.p;
      const pids = [await pid(prise), await pid(repos)];
      repos.release();
      const tueur = await pool.connect();
      const cibles = pids.filter((p) => p !== undefined);
      const moi = await pid(tueur);
      await tueur.query("SELECT pg_terminate_backend(p) FROM unnest($1::int[]) p WHERE p <> $2", [cibles, moi]);
      await attendre(300);
      tueur.release();
      prise.release();
      expect(inattendues).toEqual([]);
      expect(avertir).toHaveBeenCalled();
      expect((await pool.query("SELECT 1 AS un")).rows).toEqual([{ un: 1 }]);
    } finally {
      process.off("uncaughtException", ecoute);
      avertir.mockRestore();
    }
  });
});
