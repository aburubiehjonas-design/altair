import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { readContext, runContextSync } from "@/lib/services/steering/context-data";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
const CSV = [
  "NUM_POSTE;NOM_USUEL;AAAAMMJJ;RR;TN;TX",
  "75114001;PARIS-MONTSOURIS;20261110;3.4;6.2;11.8",
  "75114001;PARIS-MONTSOURIS;20251111;0.0;2.0;9.0",
].join("\n");
const XML = `<Obs TIME_PERIOD="2026-09" OBS_VALUE="84.1"/><Obs TIME_PERIOD="2026-10" OBS_VALUE="86.3"/>`;
const seen: string[] = [];
const fake = (fail = false) =>
  (async (input: string | URL | Request) => {
    const url = String(input);
    seen.push(url);
    if (fail) return new Response("err", { status: 503 });
    // Même réponse pour les trois séries (hôtels, SMIC, minimum garanti), rangées chacune sous son nom.
    if (url.startsWith("https://api.insee.fr/series/BDM/V1/data/SERIES_BDM/"))
      return new Response(XML, { status: 200 });
    if (url.includes("data.gouv.fr/api/1/datasets/"))
      return Response.json({
        resources: [
          {
            title: "QUOT_departement_75_periode_2025-2026_RR-T-Vent",
            url: "https://object.files.data.gouv.fr/meteo/q75.csv.gz",
          },
        ],
      });
    if (url === "https://object.files.data.gouv.fr/meteo/q75.csv.gz")
      return new Response(gzipSync(Buffer.from(CSV, "latin1")), { status: 200 });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Contexte");
});
afterAll(async () => {
  await pool.end();
});

describe("données publiques de contexte (météo, hôtels)", () => {
  it("lecture simulée : INSEE et Météo-France stockés une fois, relus par période", async () => {
    const now = new Date("2026-12-01T07:00:00Z");
    expect(await runContextSync(now, { fetchImpl: fake(), hour: 8 })).toEqual({ insee: 6, meteo: 2 });
    const c = await readContext(A.ctx, [
      { from: "2026-11-01", to: "2026-11-30" },
      { from: "2025-11-01", to: "2025-11-30" },
      { from: "2026-09-01", to: "2026-10-31" },
    ]);
    expect(c.weather.get("2026-11-10")).toEqual({ tMin: "6.2", tMax: "11.8", rainMm: "3.4" });
    expect(c.weather.get("2025-11-11")?.tMax).toBe("9.0");
    expect(c.hotels.get("2026-10")).toBe("86.300");
    // Pas de nouvelle lecture avant 20 heures.
    seen.length = 0;
    expect(await runContextSync(new Date("2026-12-01T12:00:00Z"), { fetchImpl: fake(), hour: 13 })).toEqual({
      insee: null,
      meteo: null,
    });
    expect(seen).toHaveLength(0);
  });

  it("le taux des hôtels n'est jamais remplacé par le SMIC ou le minimum garanti (C10-070)", async () => {
    const t = schema.contextObservations;
    await db.update(t).set({ value: "12.51" }).where(eq(t.series, "smic_horaire_brut"));
    await db.update(t).set({ value: "4.39" }).where(eq(t.series, "minimum_garanti"));
    const c = await readContext(A.ctx, [
      { from: "2026-10-05", to: "2026-10-20" },
      { from: "2026-09-10", to: "2026-09-10" },
      { from: "2026-12-31", to: "2026-12-01" },
    ]);
    expect([...c.hotels].sort()).toEqual([
      ["2026-09", "84.100"],
      ["2026-10", "86.300"],
    ]);
    expect(c.weather.size).toBe(0);
    expect((await readContext(A.ctx, [])).hotels.size).toBe(0);
  });

  it("source injoignable : erreur notée, données précédentes conservées, pas d'appel réel en test", async () => {
    const r = await runContextSync(new Date("2026-12-02T07:00:00Z"), { fetchImpl: fake(true), hour: 8 });
    expect(r.insee).toMatch(/HTTP 503/);
    const src = await db.select().from(schema.contextSources);
    expect(src.find((s) => s.source === "insee")!.lastError).toMatch(/503/);
    expect((await readContext(A.ctx, [{ from: "2026-11-01", to: "2026-11-30" }])).weather.size).toBe(1);
    expect(await runContextSync(new Date("2026-12-03T07:00:00Z"))).toEqual({ insee: null, meteo: null });
  });
});
