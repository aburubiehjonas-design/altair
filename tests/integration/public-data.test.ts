import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { publishedSchoolHolidays } from "@/lib/forecast/calendar";
import {
  ensureSchoolCalendar,
  hygieneInspectionsFor,
  legalRatesCheck,
  nearbyEventsFor,
  runPublicDataSync,
} from "@/lib/services/steering/public-data";
import { searchCiqual, setProductCiqual } from "@/lib/services/purchasing/recipe-nutrition";
import { makeTenant, resetTestDatabase } from "./helpers";

const PLACE = "48.8687,2.3317";
const SIRET = "94142505000023";
let A: Awaited<ReturnType<typeof makeTenant>> & { establishmentId: string };
let B: Awaited<ReturnType<typeof makeTenant>> & { establishmentId: string };

async function tenantWith(name: string, extra: { siret?: string; weatherPlace?: string; postalCode?: string }) {
  const t = await makeTenant(name);
  const [co] = await db
    .insert(schema.companies)
    .values({ organizationId: t.org.id, legalName: `${name} SAS` })
    .returning();
  const [e] = await db
    .insert(schema.establishments)
    .values({ organizationId: t.org.id, companyId: co!.id, name, city: "Paris", ...extra })
    .returning();
  return { ...t, establishmentId: e!.id };
}

const school = JSON.parse(readFileSync("tests/fixtures/calendrier-scolaire-api-2026-12-21.json", "utf8"));
const calls: string[] = [];
const fake = (opts: { alim?: number } = {}) =>
  (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const host = new URL(url).hostname;
    if (host === "data.education.gouv.fr") return Response.json(school);
    if (host === "dgal.opendatasoft.com") {
      if (opts.alim) return new Response("err", { status: opts.alim });
      return Response.json({
        results: [
          {
            numero_inspection: "26-000001-1",
            siret: SIRET,
            date_inspection: "2026-03-10T00:00:00+00:00",
            app_code_synthese_eval_sanit: 3,
            synthese_eval_sanit: "A améliorer",
            libelle_etablissement: "MON RESTO",
            adresse_activite: "12 RUE DE LA PAIX",
            code_postal: "75002",
            libelle_commune: "Paris",
          },
        ],
      });
    }
    if (host === "opendata.paris.fr")
      return Response.json({
        results: [
          {
            id: 77,
            title: "Concert du soir",
            date_start: "2026-12-23T20:00:00+00:00",
            date_end: "2026-12-23T22:00:00+00:00",
            lat_lon: { lat: 48.869, lon: 2.332 },
            address_name: "Salle voisine",
            url: "https://www.paris.fr/evenements/concert",
            qfap_tags: "Concert",
            price_type: "gratuit",
          },
        ],
      });
    if (host === "ciqual.anses.fr") return new Response("indisponible", { status: 503 });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;

beforeAll(async () => {
  await resetTestDatabase();
  await db.insert(schema.weatherPlaces).values({ place: PLACE, lat: "48.8687", lng: "2.3317", department: "75" });
  A = await tenantWith("Resto", { siret: "941 425 050 00023", weatherPlace: PLACE, postalCode: "75002" });
  B = await tenantWith("Autre", { postalCode: "69001" });
  // Table Ciqual réduite (le vrai fichier est refusé en dessous de 1 000 aliments).
  await db.insert(schema.ciqualFoods).values([
    { code: 16400, name: "Beurre doux", kcal: "745", fat: "82.2", version: "Ciqual (test)" },
    { code: 16401, name: "Beurre léger", kcal: "380", fat: "41", version: "Ciqual (test)" },
    { code: 22000, name: "Œuf, cru", kcal: "140", protein: "12.7", version: "Ciqual (test)" },
  ]);
  await db.insert(schema.purchaseItems).values([
    { organizationId: A.org.id, name: "Beurre doux 250g", unit: "kg", category: "Crèmerie" },
    { organizationId: A.org.id, name: "Produit inconnu XYZ", unit: "kg", category: "Divers" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

describe("API publiques gratuites", () => {
  it("aucun appel réseau réel en test, rien avant 6 h", async () => {
    expect((await runPublicDataSync(new Date())).errors).toEqual([]);
    expect(calls).toHaveLength(0);
    await runPublicDataSync(new Date("2026-12-21T04:00:00Z"), { fetchImpl: fake(), hour: 5 });
    expect(calls).toHaveLength(0);
  });

  it("une passe : vacances, contrôles officiels, événements, rapprochement Ciqual ; une source en panne n'arrête pas les autres", async () => {
    const now = new Date("2026-12-21T08:00:00Z");
    const r = await runPublicDataSync(now, { fetchImpl: fake(), hour: 9 });
    expect(r.school).toBeGreaterThan(20);
    expect(r.sirets).toBe(1);
    expect(r.inspections).toBe(1);
    expect(r.events).toBe(1);
    expect(r.errors).toEqual([expect.stringMatching(/^ciqual : .*503/)]);
    expect(r.matched).toBe(2);

    const items = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.organizationId, A.org.id));
    const butter = items.find((i) => i.name.startsWith("Beurre"))!;
    expect(butter).toMatchObject({ ciqualCode: 16400, ciqualSource: "auto" });
    expect(items.find((i) => i.name.startsWith("Produit"))).toMatchObject({ ciqualCode: null, ciqualSource: "aucun" });

    // Vacances publiées lues par le calendrier de prévision.
    await ensureSchoolCalendar(db, Date.now());
    expect(publishedSchoolHolidays().length).toBeGreaterThan(20);
  });

  it("le rythme de chaque source est respecté", async () => {
    calls.length = 0;
    await runPublicDataSync(new Date("2026-12-21T10:00:00Z"), { fetchImpl: fake(), hour: 11 });
    // Calendrier et Alim'confiance : une fois par semaine ; événements : toutes les 12 h ; source en erreur : nouvel essai après 3 h.
    expect(calls).toEqual([]);
    await runPublicDataSync(new Date("2026-12-21T21:00:00Z"), { fetchImpl: fake(), hour: 22 });
    expect(calls.map((u) => new URL(u).hostname)).toEqual(["ciqual.anses.fr", "opendata.paris.fr"]);
  });

  it("contrôles officiels lus par l'établissement seulement", async () => {
    const h = await hygieneInspectionsFor(A.ctx, A.establishmentId);
    expect(h.siret).toBe(SIRET);
    expect(h.inspections).toHaveLength(1);
    expect(h.inspections[0]).toMatchObject({ level: 3, levelLabel: "À améliorer", inspectedOn: "2026-03-10" });
    expect(h.checkedAt).not.toBeNull();
    // Sans SIRET : rien d'inventé.
    expect(await hygieneInspectionsFor(B.ctx, B.establishmentId)).toMatchObject({ siret: null, inspections: [] });
    await expect(hygieneInspectionsFor(B.ctx, A.establishmentId)).rejects.toThrow();
  });

  it("événements à proximité par jour (Paris seulement)", async () => {
    const ev = await nearbyEventsFor(A.ctx, A.establishmentId, "2026-12-21", "2026-12-27");
    expect(ev.covered).toBe(true);
    expect(ev.byDay.get("2026-12-23")).toMatchObject({ count: 1, items: [{ title: "Concert du soir" }] });
    expect((await nearbyEventsFor(B.ctx, B.establishmentId, "2026-12-21", "2026-12-27")).covered).toBe(false);
    await expect(nearbyEventsFor(B.ctx, A.establishmentId, "2026-12-21", "2026-12-27")).rejects.toThrow();
  });

  it("le choix d'un aliment par le restaurant n'est jamais écrasé ; un autre restaurant ne peut pas le changer", async () => {
    const [unknown] = await db
      .select()
      .from(schema.purchaseItems)
      .where(eq(schema.purchaseItems.name, "Produit inconnu XYZ"));
    expect((await searchCiqual(A.ctx, "oeuf")).map((f) => f.code)).toEqual([22000]);
    // Produit archivé encore dans une fiche : son aliment se choisit aussi (CMD-354).
    await db
      .update(schema.purchaseItems)
      .set({ archivedAt: new Date() })
      .where(eq(schema.purchaseItems.id, unknown!.id));
    await setProductCiqual(A.ctx, unknown!.id, 22000);
    await db.update(schema.purchaseItems).set({ archivedAt: null }).where(eq(schema.purchaseItems.id, unknown!.id));
    await expect(setProductCiqual(B.ctx, unknown!.id, 16400)).rejects.toThrow();
    await db
      .update(schema.purchaseItems)
      .set({ name: "Produit inconnu XYZ bis" })
      .where(eq(schema.purchaseItems.id, unknown!.id));
    await runPublicDataSync(new Date("2026-12-22T09:00:00Z"), { fetchImpl: fake(), hour: 10 });
    const [after] = await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, unknown!.id));
    expect(after).toMatchObject({ ciqualCode: 22000, ciqualSource: "choisi" });
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "purchase_item.ciqual"));
    expect(audit).toHaveLength(1);
  });

  it("Alim'confiance en panne : contrôles gardés, erreur signalée", async () => {
    const r = await runPublicDataSync(new Date("2026-12-29T09:00:00Z"), { fetchImpl: fake({ alim: 500 }), hour: 10 });
    expect(r.errors.some((e) => e.startsWith(`alimconfiance:${SIRET}`))).toBe(true);
    const h = await hygieneInspectionsFor(A.ctx, A.establishmentId);
    expect(h.inspections).toHaveLength(1);
    expect(h.lastError).toMatch(/500/);
  });

  it("taux légaux : rien à comparer tant que l'INSEE n'a pas été lu", async () => {
    const c = await legalRatesCheck();
    expect(c.checkedAt).toBeNull();
    expect(c.smic.mismatches).toEqual([]);
  });
});
