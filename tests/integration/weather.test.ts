import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gzipSync } from "node:zlib";
import { db, pool, schema } from "@/lib/db/pool";
import { runWeatherSync, weatherForEstablishment, WEATHER_UA } from "@/lib/services/steering/weather";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>> & { establishmentId: string };
let B: Awaited<ReturnType<typeof makeTenant>> & { establishmentId: string };
async function tenantWith(name: string, address: { addressLine: string; postalCode: string; city: string }) {
  const t = await makeTenant(name);
  const [co] = await db
    .insert(schema.companies)
    .values({ organizationId: t.org.id, legalName: `${name} SAS` })
    .returning();
  const [e] = await db
    .insert(schema.establishments)
    .values({ organizationId: t.org.id, companyId: co!.id, name, ...address })
    .returning();
  return { ...t, establishmentId: e!.id };
}
const CSV = [
  "NUM_POSTE;NOM_USUEL;LAT;LON;ALTI;AAAAMMJJ;RR;QRR;TN;QTN;TX;QTX",
  "75114001;PARIS-MONTSOURIS;48.821667;2.337833;75;20261212;4.2;1;5.1;1;10.4;1",
  "75114001;PARIS-MONTSOURIS;48.821667;2.337833;75;20261213;0.0;1;3.0;1;8.0;1",
].join("\n");
const forecast = () => {
  const ts: unknown[] = [];
  for (let h = 0; h < 24; h++)
    ts.push({
      time: `2026-12-13T${String(h).padStart(2, "0")}:00:00Z`,
      data: {
        instant: { details: { air_temperature: 4 } },
        next_1_hours: { summary: { symbol_code: "cloudy" }, details: { precipitation_amount: 0 } },
      },
    });
  for (let h = 0; h < 24; h++)
    ts.push({
      time: `2026-12-14T${String(h).padStart(2, "0")}:00:00Z`,
      data: {
        instant: { details: { air_temperature: 1 + h / 2 } },
        next_1_hours: { summary: { symbol_code: "clearsky_day" }, details: { precipitation_amount: 0 } },
      },
    });
  return { properties: { timeseries: ts } };
};
const calls: { url: string; headers: Record<string, string> }[] = [];
const fake = (opts: { metno?: number } = {}) =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.startsWith("https://api.met.no/")) {
      if (opts.metno) return new Response("err", { status: opts.metno });
      return Response.json(forecast(), {
        headers: { Expires: "Sun, 13 Dec 2026 08:30:00 GMT", "Last-Modified": "Sun, 13 Dec 2026 07:50:00 GMT" },
      });
    }
    if (url.includes("data.gouv.fr/api/1/datasets/"))
      return Response.json({
        resources: [
          {
            title: "QUOT_departement_75_periode_2025-2026_RR-T-Vent",
            url: "https://meteofrance.example/Q_75_latest-2025-2026_RR-T-Vent.csv.gz",
          },
        ],
      });
    if (url.endsWith("Q_75_latest-2025-2026_RR-T-Vent.csv.gz"))
      return new Response(gzipSync(Buffer.from(CSV, "latin1")));
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
const geocode = async (url: string) => ({
  ok: true,
  status: 200,
  json: async () =>
    url.includes("Paix")
      ? {
          features: [
            {
              geometry: { coordinates: [2.331712, 48.868745] },
              properties: { score: 0.95, context: "75, Paris, Île-de-France" },
            },
          ],
        }
      : { features: [] },
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await tenantWith("Meteo", { addressLine: "12 rue de la Paix", postalCode: "75002", city: "Paris" });
  B = await tenantWith("Autre", { addressLine: "Lieu introuvable", postalCode: "99999", city: "Nulle part" });
});
afterAll(async () => {
  await pool.end();
});

describe("météo du planning", () => {
  it("position trouvée, prévisions puis observations, lues pour la semaine du planning", async () => {
    const now = new Date("2026-12-13T07:55:00Z");
    const r = await runWeatherSync(now, { fetchImpl: fake(), geocode, hour: 8 });
    expect(r.errors).toEqual([]);
    expect(r.located).toBe(2);
    const metno = calls.find((c) => c.url.startsWith("https://api.met.no/"))!;
    expect(metno.url).toContain("lat=48.8687&lon=2.3317");
    expect(metno.headers["User-Agent"]).toBe(WEATHER_UA);
    const w = await weatherForEstablishment(A.ctx, A.establishmentId, "2026-12-07", "2026-12-14");
    // Passé : observation (station la plus proche) ; à venir : prévision.
    expect(w.days.get("2026-12-12")).toEqual({
      kind: "observe",
      tMin: "5.1",
      tMax: "10.4",
      rainMm: "4.2",
      icon: "pluie",
    });
    expect(w.days.get("2026-12-14")).toMatchObject({ kind: "prevision", tMin: "1.0", icon: "soleil" });
    expect(w.station).toBe("PARIS-MONTSOURIS");
    // Adresse introuvable : rien d'inventé.
    expect((await weatherForEstablishment(B.ctx, B.establishmentId, "2026-12-07", "2026-12-14")).days.size).toBe(0);
    // Un autre restaurant ne lit pas la météo de cet établissement.
    await expect(weatherForEstablishment(B.ctx, A.establishmentId, "2026-12-07", "2026-12-14")).rejects.toThrow();
  });

  it("respecte Expires, garde les données si le service ne répond pas", async () => {
    calls.length = 0;
    await runWeatherSync(new Date("2026-12-13T08:10:00Z"), { fetchImpl: fake(), geocode, hour: 9 });
    expect(calls.filter((c) => c.url.startsWith("https://api.met.no/"))).toHaveLength(0);
    expect(calls.filter((c) => c.url.includes("data.gouv.fr"))).toHaveLength(0); // une fois par jour
    const r = await runWeatherSync(new Date("2026-12-13T09:00:00Z"), {
      fetchImpl: fake({ metno: 503 }),
      geocode,
      hour: 10,
    });
    expect(r.errors[0]).toMatch(/503/);
    const w = await weatherForEstablishment(A.ctx, A.establishmentId, "2026-12-14", "2026-12-14");
    expect(w.days.get("2026-12-14")?.kind).toBe("prevision");
  });

  it("le lendemain : la journée observée remplace la prévision et n'est plus jamais écrasée", async () => {
    await runWeatherSync(new Date("2026-12-14T08:30:00Z"), { fetchImpl: fake(), geocode, hour: 9 });
    const obs = await weatherForEstablishment(A.ctx, A.establishmentId, "2026-12-13", "2026-12-13");
    // Températures observées, pictogramme de la prévision gardé.
    expect(obs.days.get("2026-12-13")).toEqual({
      kind: "observe",
      tMin: "3.0",
      tMax: "8.0",
      rainMm: "0.0",
      icon: "nuages",
    });
    const [place] = await db.select().from(schema.weatherPlaces);
    await db
      .insert(schema.weatherDays)
      .values({ place: place!.place, day: "2026-12-14", kind: "observe", tMin: "-3.0", tMax: "2.0" })
      .onConflictDoUpdate({
        target: [schema.weatherDays.place, schema.weatherDays.day],
        set: { kind: "observe", tMin: "-3.0", tMax: "2.0" },
      });
    await runWeatherSync(new Date("2026-12-14T15:00:00Z"), { fetchImpl: fake(), geocode, hour: 16 });
    const d = (await weatherForEstablishment(A.ctx, A.establishmentId, "2026-12-14", "2026-12-14")).days.get(
      "2026-12-14",
    );
    expect(d).toMatchObject({ kind: "observe", tMax: "2.0" });
  });

  it("aucun appel réseau réel en test", async () => {
    expect(await runWeatherSync(new Date())).toEqual({ located: 0, forecasts: 0, observed: 0, errors: [] });
  });
});
