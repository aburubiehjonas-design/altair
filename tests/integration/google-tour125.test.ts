import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getGoogleFiche, googleNotes } from "@/lib/services/marketing/google-fiche";
import { marketingToday } from "@/lib/services/marketing/today";
import { repondre } from "@/lib/services/steering/ialtair";
import { PACKS, viewOf } from "@/lib/modules/packs";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Tour 125 : tant qu'ALTAIR n'a pas lu tous les avis, chaque écran donne la note de Google, pas celle des avis déjà lus (C21-290, 291). */
const NOW = new Date("2026-12-10T11:00:00Z"),
  TODAY = "2026-12-10";
let A: Awaited<ReturnType<typeof makeTenant>>, soleil: string, lune: string, vide: string;

const avis = (establishmentId: string, source: string, rating: number, reviewedOn: string, texte = "Un repas.") =>
  db.insert(schema.reviews).values({
    organizationId: A.org.id,
    establishmentId,
    source,
    rating,
    reviewedOn,
    text: texte,
    fingerprint: randomUUID(),
    createdBy: A.userId,
  });
const fiche = (establishmentId: string, average: number, total: number) =>
  db.insert(schema.integrationConnections).values({
    organizationId: A.org.id,
    establishmentId,
    provider: "google_business",
    status: "connected",
    publicConfig: {
      accountName: "accounts/1",
      locationName: `accounts/1/locations/${total}`,
      rating: { average, total, at: NOW.toISOString() },
    },
  });
const dire = async (question: string, e?: string) => {
  const ctx = { ...A.ctx, establishmentIds: e ? [e] : null };
  const vue = { view: viewOf({ modulePacks: PACKS.map((p) => p.code) }), isDemo: false };
  const bloc = (await repondre(ctx, question, vue, null, NOW)).blocs[0]!;
  return { ...bloc, texte: bloc.texte.replace(/[\u202f\u00a0]/g, " ") };
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupe fictif", "owner", ["marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupe SAS" });
  const place = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name, city: "Lyon" })).id;
  soleil = await place("Le Soleil");
  lune = await place("La Lune");
  vide = await place("Le Désert");
  await fiche(soleil, 4.4, 1200);
  await fiche(lune, 3.9, 2);
  // Import en cours : 2 avis lus sur 1 200, tous deux à 5 étoiles ; et un avis Tripadvisor à 1 étoile.
  await avis(soleil, "google", 5, "2026-12-08");
  await avis(soleil, "google", 5, "2026-12-01");
  await avis(soleil, "tripadvisor", 1, "2026-12-09", "Décevant.");
  // Tout est lu : la moyenne exacte, 4,5.
  await avis(lune, "google", 5, "2026-12-08");
  await avis(lune, "google", 4, "2026-12-01");
}, 60_000);
afterAll(() => pool.end());

describe("une seule note Google", () => {
  it("Aujourd'hui, la fiche et la réponse d'IA.LTAIR disent la même", async () => {
    expect(await googleNotes(A.ctx, [soleil, lune, vide])).toEqual([
      { id: soleil, average: "4.4", total: 1200, read: 2 },
      { id: lune, average: "4.5", total: 2, read: 2 },
    ]);
    expect((await marketingToday(A.ctx, soleil, TODAY, NOW)).rating).toEqual({ average: "4.4", count: 1200, read: 2 });
    expect((await marketingToday(A.ctx, vide, TODAY, NOW)).rating).toBeNull();
    expect((await getGoogleFiche(A.ctx, soleil, TODAY, db, NOW)).rating).toMatchObject({ average: 4.4, total: 1200 });
    expect((await dire("ma note google", soleil)).texte).toMatch(/^4,4 sur 5 sur Google, pour 1 200 avis\. /);
  });
  it("plusieurs restaurants : une note chacun", async () => {
    expect((await dire("ma note google")).texte).toMatch(
      /^La Lune : 4,5 sur 5 sur Google, pour 2 avis ; Le Soleil : 4,4 sur 5 sur Google, pour 1 200 avis\. /,
    );
  });
  it("un site nommé ne compte que ses avis", async () => {
    expect((await dire("combien d'avis google cette semaine", soleil)).texte).toMatch(/^1 avis reçu \(cette semaine\)/);
    expect((await dire("ma note tripadvisor", soleil)).texte).toMatch(
      /^1,0 sur 5 en moyenne sur 1 avis Tripadvisor\. /,
    );
    expect((await dire("mon dernier avis google", soleil)).texte).toMatch(
      /^Le dernier avis : 5 sur 5, le 08\/12\/2026/,
    );
    expect((await dire("quelle est ma note moyenne", soleil)).texte).toMatch(/^3,7 sur 5 en moyenne sur 3 avis\. /);
  });
  it("aucun avis", async () => {
    expect((await dire("ma note google", vide)).texte).toBe("Aucun avis Google n'est encore dans ALTAIR.");
  });
});
